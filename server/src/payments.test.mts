import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { Pool, PoolClient } from "pg";
import { ConfigurationError } from "./config.mts";
import { createServer } from "./index.mts";
import { registerPaymentRoutes } from "./payments.mts";
import { PaystackError, type PaystackClient, type PaystackInitializeInput, type PaystackVerification } from "./paystack.mts";

const orderId = "6d4d2fc9-eab5-42ba-a785-585572345c9a";
const checkoutUrl = "https://checkout.paystack.com/offline-fixture";
const paidAt = "2026-01-01T10:00:00Z";
const paymentResult = (reference: string): PaystackVerification => ({
  reference, amountCents: 23960, currency: "ZAR", domain: "test", status: "success", transactionId: "123", paidAt,
});

type OrderRow = { id: string; amountCents: number; currency: string; paymentStatus: string; email: string; role: string };
type PaymentRow = { orderId: string; reference: string; amountCents: number; currency: string; status: string;
  authorizationUrl: string | null; transactionId?: string; paidAt?: string };
type FixtureOptions = {
  role?: string; amountCents?: number; currency?: string; enabled?: boolean; failOrderUpdate?: boolean;
  initialize?: PaystackClient["initialize"]; verify?: PaystackClient["verify"];
};

function setup(options: FixtureOptions = {}) {
  let state: { order: OrderRow; payment: PaymentRow | null } = { order: { id: orderId, amountCents: options.amountCents ?? 23960,
    currency: options.currency ?? "ZAR", paymentStatus: "unpaid", email: "customer@example.test", role: options.role ?? "customer" }, payment: null };
  const calls: { sql: string; params: unknown[] }[] = [];
  const initializeCalls: PaystackInitializeInput[] = [];
  const verifyCalls: string[] = [];
  let lockQueue = Promise.resolve();

  // Model the transaction-scoped advisory lock and commit/rollback using only in-memory state.
  const pool = { async connect() {
    let customerId: unknown;
    let draft: typeof state | undefined;
    let unlock: (() => void) | undefined;
    function releaseLock() { unlock?.(); unlock = undefined; }
    return {
      async query(sql: string, params: unknown[] = []) {
        calls.push({ sql, params });
        if (sql.includes("set_config")) customerId = params[0];
        if (sql.includes("pg_advisory_xact_lock")) {
          const previous = lockQueue;
          lockQueue = new Promise<void>((resolve) => { unlock = resolve; });
          await previous;
          draft = structuredClone(state);
        }
        if (sql === "COMMIT" || sql === "ROLLBACK") {
          if (sql === "COMMIT" && draft) state = draft;
          draft = undefined; releaseLock();
        }
        const current = draft ?? state;
        if (sql.includes('FROM public.orders o JOIN public."user"')) {
          return { rows: params[0] === orderId && params[1] === "owner" && customerId === "owner" ? [current.order] : [] };
        }
        if (sql.includes("FROM public.order_payments WHERE")) return { rows: current.payment ? [current.payment] : [] };
        if (sql.includes("INSERT INTO public.order_payments")) {
          assert.ok(draft && !draft.payment);
          draft.payment = { orderId: String(params[0]), reference: String(params[1]), amountCents: Number(params[2]),
            currency: String(params[3]), status: "initializing", authorizationUrl: null };
          return { rows: [draft.payment], rowCount: 1 };
        }
        if (sql.includes("UPDATE public.order_payments")) {
          assert.ok(draft?.payment);
          if (sql.includes("status = 'pending'")) {
            draft.payment.status = "pending";
            draft.payment.authorizationUrl = String(params[0]);
          } else if (sql.includes("status = 'verified'")) {
            draft.payment.status = "verified";
            draft.payment.transactionId = String(params[0]);
            draft.payment.paidAt = String(params[1]);
            draft.payment.authorizationUrl = null;
          } else draft.payment.status = String(params[0]);
          return { rows: [draft.payment], rowCount: 1 };
        }
        if (sql.includes("UPDATE public.orders SET payment_status")) {
          assert.ok(draft);
          if (options.failOrderUpdate) return { rows: [], rowCount: 0 };
          assert.equal(draft.order.paymentStatus, "unpaid");
          draft.order.paymentStatus = "paid";
          return { rows: [], rowCount: 1 };
        }
        return { rows: [] };
      },
      release() { releaseLock(); },
    } as unknown as PoolClient;
  } } as Pick<Pool, "connect">;

  const provider: PaystackClient = {
    async initialize(input) {
      initializeCalls.push(input);
      assert.equal(state.payment?.status, "initializing", "reservation must be committed before contacting provider");
      return options.initialize ? options.initialize(input) : { reference: input.reference, authorizationUrl: checkoutUrl };
    },
    async verify(reference) {
      verifyCalls.push(reference);
      return options.verify ? options.verify(reference) : paymentResult(reference);
    },
  };
  const app = Fastify();
  registerPaymentRoutes(app, pool, async (headers) => headers.get("x-test-user") || null,
    options.enabled === false ? undefined : provider, ["https://frontend.example.test"]);
  const post = (action: "initialize" | "verify", user = "owner", payload: unknown = {}, origin?: string) => app.inject({
    method: "POST", url: `/api/orders/${orderId}/payment/${action}`, payload: JSON.stringify(payload),
    headers: { "content-type": "application/json", "x-test-user": user, ...(origin ? { origin } : {}) },
  });
  return { app, post, calls, initializeCalls, verifyCalls, state: () => state };
}

test("initializes an owned order using backend values, verifies it once and returns paid idempotently", async (t) => {
  const f = setup(); t.after(() => f.app.close());
  const created = await f.post("initialize");
  assert.equal(created.statusCode, 201);
  const reference = created.json().reference;
  assert.match(reference, /^RA-PAY-[0-9a-f-]{36}$/);
  assert.deepEqual(f.initializeCalls, [{ email: "customer@example.test", amountCents: 23960, currency: "ZAR", reference }]);
  assert.equal(created.json().authorizationUrl, checkoutUrl);
  assert.equal(f.state().order.paymentStatus, "unpaid");
  assert.deepEqual((await f.post("initialize")).json(), created.json());
  const verified = await f.post("verify");
  assert.equal(verified.statusCode, 200);
  assert.deepEqual(verified.json(), { orderId, reference, status: "verified", paymentStatus: "paid", authorizationUrl: null });
  assert.equal(f.state().payment?.transactionId, "123");
  assert.equal(f.state().payment?.paidAt, paidAt);
  assert.equal(f.state().order.paymentStatus, "paid");
  assert.deepEqual((await f.post("verify")).json(), verified.json());
  assert.deepEqual((await f.post("initialize")).json(), verified.json());
  assert.equal(f.initializeCalls.length, 1);
  assert.equal(f.verifyCalls.length, 1);
  assert.equal(f.calls.filter(c => c.sql.includes("UPDATE public.orders SET payment_status")).length, 1);
});

test("concurrent initialization reserves one reference and does not repeat the provider POST", async (t) => {
  let ready!: () => void; const entered = new Promise<void>(resolve => { ready = resolve; });
  let resume!: () => void; const waiting = new Promise<void>(resolve => { resume = resolve; });
  const f = setup({ initialize: async (input) => { ready(); await waiting; return { reference: input.reference, authorizationUrl: checkoutUrl }; } });
  t.after(() => f.app.close());
  const first = f.post("initialize");
  try {
    await entered;
    const second = await f.post("initialize");
    assert.equal(second.statusCode, 202);
    assert.equal(second.json().reference, f.state().payment?.reference);
    assert.equal(f.initializeCalls.length, 1);
  } finally { resume(); }
  assert.equal((await first).statusCode, 201);
  assert.equal(f.calls.filter(c => c.sql.includes("INSERT INTO public.order_payments")).length, 1);
});

test("concurrent verification records one successful payment", async (t) => {
  let resume!: () => void, signalEntered!: () => void;
  const pause = new Promise<void>((resolve) => { resume = resolve; });
  const entered = new Promise<void>((resolve) => { signalEntered = resolve; });
  const f = setup({
    verify: async (reference) => {
      signalEntered();
      await pause;
      return paymentResult(reference);
    },
  });
  t.after(() => f.app.close());
  await f.post("initialize");
  const first = f.post("verify");
  let second: typeof first | undefined;
  const deadline = Date.now() + 5_000;
  try {
    await Promise.race([entered, new Promise<never>((_, reject) => {
      AbortSignal.timeout(5_000).addEventListener("abort", () => reject(new Error("First provider verification did not start")));
    })]);
    const callOffset = f.calls.length;
    second = f.post("verify");
    while (!f.calls.slice(callOffset).some(({ sql }) => sql.includes("pg_advisory_xact_lock"))) {
      assert.equal(f.verifyCalls.length, 1, "Second request called Paystack before reaching the advisory lock");
      assert.ok(Date.now() < deadline, "Second request did not reach the advisory lock");
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  } finally {
    resume();
    await Promise.allSettled(second ? [first, second] : [first]);
  }
  const results = await Promise.all([first, second!]);
  assert.deepEqual(results.map(r => r.statusCode), [200, 200]);
  assert.deepEqual(results[0].json(), results[1].json());
  assert.equal(f.verifyCalls.length, 1);
  assert.equal(f.calls.filter(c => c.sql.includes("UPDATE public.orders SET payment_status")).length, 1);
});

test("declined payment remains unpaid, preserves its reference and cannot automatically initialize again", async (t) => {
  const f = setup({ verify: async (reference) => ({ ...paymentResult(reference), status: "failed", paidAt: null }) });
  t.after(() => f.app.close());
  const initialized = await f.post("initialize");
  const declined = await f.post("verify");
  assert.equal(declined.statusCode, 200);
  assert.equal(declined.json().status, "failed");
  assert.equal(declined.json().paymentStatus, "unpaid");
  assert.equal(f.state().order.paymentStatus, "unpaid");
  assert.equal((await f.post("initialize")).json().reference, initialized.json().reference);
  assert.equal(f.initializeCalls.length, 1);
  assert.equal(f.calls.some(c => c.sql.includes("UPDATE public.orders")), false);
});

for (const [label, override] of Object.entries({ amount: { amountCents: 1 }, currency: { currency: "USD" },
  reference: { reference: "unrelated" }, domain: { domain: "live" }, missingPaidAt: { paidAt: null } })) {
  test(`verification rejects incorrect ${label} without marking the order paid`, async (t) => {
    const f = setup({ verify: async (reference) => ({ ...paymentResult(reference), ...override }) });
    t.after(() => f.app.close());
    await f.post("initialize");
    const result = await f.post("verify");
    assert.equal(result.statusCode, 502);
    assert.equal(result.json().error, "payment_verification_mismatch");
    assert.equal(f.state().order.paymentStatus, "unpaid");
    assert.equal(f.state().payment?.status, "pending");
    assert.equal(f.calls.some(c => c.sql.includes("UPDATE public.orders")), false);
  });
}

test("requires a customer session, checks ownership and rejects supplied payment fields or untrusted origins", async (t) => {
  const f = setup(); t.after(() => f.app.close());
  assert.equal((await f.post("initialize", "")).statusCode, 401);
  assert.equal((await f.post("verify", "")).statusCode, 401);
  assert.equal((await f.post("initialize", "owner", { amount: 1, currency: "USD", reference: "frontend" })).statusCode, 400);
  assert.equal((await f.post("verify", "owner", { reference: "other" })).statusCode, 400);
  assert.equal((await f.post("initialize", "owner", {}, "https://untrusted.example.test")).statusCode, 403);
  assert.equal(f.calls.length, 0);
  assert.equal((await f.post("initialize", "other")).statusCode, 404);
  assert.equal((await f.post("verify", "other")).statusCode, 404);
  assert.equal((await f.post("verify")).statusCode, 404);
  assert.equal(f.initializeCalls.length, 0); assert.equal(f.verifyCalls.length, 0);
  const admin = setup({ role: "admin" }); t.after(() => admin.app.close());
  assert.equal((await admin.post("initialize")).statusCode, 403);
  assert.equal((await admin.post("verify")).statusCode, 403);
});

test("rejects a database total or currency that Paystack Test Mode cannot accept", async (t) => {
  for (const options of [{ amountCents: 99 }, { currency: "USD" }]) {
    const f = setup(options); t.after(() => f.app.close());
    assert.equal((await f.post("initialize")).statusCode, 409);
    assert.equal(f.initializeCalls.length, 0);
    assert.equal(f.state().payment, null);
  }
});

test("uncertain initialization retains the reference, and verification can reconcile it without another initialization", async (t) => {
  const f = setup({ initialize: async () => { throw new PaystackError(); } }); t.after(() => f.app.close());
  assert.equal((await f.post("initialize")).statusCode, 503);
  const reference = f.state().payment?.reference;
  assert.equal(f.state().payment?.status, "initializing");
  const duplicate = await f.post("initialize");
  assert.equal(duplicate.statusCode, 202);
  assert.equal(duplicate.json().reference, reference);
  assert.equal(f.initializeCalls.length, 1);
  const verified = await f.post("verify");
  assert.equal(verified.json().paymentStatus, "paid");
  assert.deepEqual(f.verifyCalls, [reference]);
});

test("verification transport failure leaves the order and its existing reference unpaid", async (t) => {
  const f = setup({ verify: async () => { throw new PaystackError(); } }); t.after(() => f.app.close());
  await f.post("initialize");
  const reference = f.state().payment?.reference;
  assert.equal((await f.post("verify")).statusCode, 503);
  assert.equal(f.state().order.paymentStatus, "unpaid");
  assert.equal(f.state().payment?.reference, reference);
  assert.equal(f.state().payment?.status, "pending");
});

test("rolls back successful provider verification if the order update cannot commit", async (t) => {
  const f = setup({ failOrderUpdate: true }); t.after(() => f.app.close());
  await f.post("initialize");
  assert.equal((await f.post("verify")).statusCode, 409);
  assert.equal(f.state().order.paymentStatus, "unpaid");
  assert.equal(f.state().payment?.status, "pending");
  assert.equal(f.calls.at(-1)?.sql, "ROLLBACK");
});

test("missing payment configuration and untrusted callback cannot access the payment database", async (t) => {
  const f = setup({ enabled: false }); t.after(() => f.app.close());
  assert.equal((await f.post("initialize")).statusCode, 503);
  assert.equal((await f.post("verify")).statusCode, 503);
  const callback = await f.app.inject({ url: "/api/payments/paystack/return?reference=untrusted&status=success" });
  assert.equal(callback.statusCode, 200);
  assert.match(callback.body, /check your payment status/);
  assert.equal(f.calls.length, 0);
  assert.equal(f.state().payment, null);
});

test("normal server registration includes payment routes and refuses a privileged payment connection", async (t) => {
  const config = { databaseUrl: "postgresql://neondb_owner:fixture@localhost/neondb", authSecret: "offline-fixture-secret-for-tests-only",
    authUrl: "http://localhost:3000", trustedOrigins: [], initialAdminSetupToken: undefined, host: "127.0.0.1", port: 3000 };
  const database = Object.assign(memoryAdapter({ user: [], session: [], account: [], verification: [] }), { end: async () => {} });
  const app = createServer(() => database as unknown as Pool, config);
  t.after(() => app.close());
  assert.equal((await app.inject({ method: "POST", url: `/api/orders/${orderId}/payment/initialize` })).statusCode, 401);
  assert.equal((await app.inject({ method: "POST", url: `/api/orders/${orderId}/payment/verify` })).statusCode, 401);
  assert.throws(() => createServer(() => { throw new Error("Pool must not be created"); }, {
    ...config, paystack: { secretKey: "sk_test_offlinefixture", callbackUrl: "https://restaurant.example.test/return" },
  }), ConfigurationError);
});
