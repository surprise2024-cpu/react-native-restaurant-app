import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "../../schemas/order.schema" && context.parentURL?.endsWith("/orders/checkout-model.ts")) {
      return nextResolve(specifier + ".ts", context);
    }
    if (specifier === "../menu/menu-model" && context.parentURL?.endsWith("/cart/cart.slice.ts")) {
      return nextResolve(specifier + ".ts", context);
    }
    return nextResolve(specifier, context);
  },
});
const { createPaymentRecovery, paymentOutcome, runPaymentHandoff } =
  await import("../src/features/orders/checkout-model.ts");

const orderId = "00000000-0000-4000-8000-000000000001";
const payment = (status: string, paymentStatus = "unpaid", authorizationUrl: string | null = null) => ({
  orderId, reference: "RA-PAY-test", status, paymentStatus, authorizationUrl,
});

test("hosted checkout is followed by backend verification before reporting paid", async () => {
  const calls: string[] = [];
  const result = await runPaymentHandoff(orderId, {
    initialize: async (id) => { calls.push(`initialize:${id}`); return payment("pending", "unpaid", "https://checkout.paystack.com/test"); },
    openCheckout: async (url) => { calls.push(`open:${url}`); return false; },
    verify: async (id) => { calls.push(`verify:${id}`); return payment("verified", "paid"); },
  });
  assert.equal(result, "paid");
  assert.equal(calls.filter((call) => call.startsWith("initialize:")).length, 1);
  assert.equal(calls.filter((call) => call.startsWith("verify:")).length, 1);
});

test("a closed hosted checkout still asks the backend and distinguishes cancellation", async () => {
  let verifications = 0;
  const result = await runPaymentHandoff(orderId, {
    initialize: async () => payment("pending", "unpaid", "https://checkout.paystack.com/test"),
    openCheckout: async () => true,
    verify: async () => { verifications += 1; return payment("pending"); },
  });
  assert.equal(verifications, 1);
  assert.equal(result, "cancelled");
});

test("backend declined and abandoned results remain failed or cancelled", () => {
  assert.equal(paymentOutcome(payment("failed")), "failed");
  assert.equal(paymentOutcome(payment("abandoned")), "cancelled");
  assert.equal(paymentOutcome(payment("pending")), "pending");
  assert.equal(paymentOutcome(payment("verified", "unpaid")), "pending");
});

test("a frontend browser return alone cannot report a successful payment", async () => {
  let verifies = 0;
  const result = await runPaymentHandoff(orderId, {
    initialize: async () => payment("pending", "unpaid", "https://checkout.paystack.com/test"),
    openCheckout: async () => false,
    verify: async () => { verifies += 1; return payment("pending"); },
  });
  assert.equal(verifies, 1);
  assert.equal(result, "pending");
});

test("uncertain initialization and verification are not retried automatically", async () => {
  let initializations = 0;
  let verifications = 0;
  const initFailure = await runPaymentHandoff(orderId, {
    initialize: async () => { initializations += 1; throw new Error("offline"); },
    openCheckout: async () => false,
    verify: async () => { verifications += 1; return payment("pending"); },
  });
  assert.equal(initFailure, "unknown");
  assert.equal(initializations, 1);
  assert.equal(verifications, 0);

  const verifyFailure = await runPaymentHandoff(orderId, {
    initialize: async () => { initializations += 1; return payment("pending", "unpaid", "https://checkout.paystack.com/test"); },
    openCheckout: async () => false,
    verify: async () => { verifications += 1; throw new Error("offline"); },
  });
  assert.equal(verifyFailure, "unknown");
  assert.equal(initializations, 2);
  assert.equal(verifications, 1);
});

test("payment recovery stores only the existing order ID and is account scoped", async () => {
  const records = new Map<string, string>();
  const recovery = createPaymentRecovery({
    getItem: async (key) => records.get(key) ?? null,
    setItem: async (key, value) => { records.set(key, value); },
    removeItem: async (key) => { records.delete(key); },
  }, "test-api");
  await recovery.save("customer-a", orderId);
  assert.equal(await recovery.load("customer-a"), orderId);
  assert.equal(await recovery.load("customer-b"), null);
  await recovery.clear("customer-a");
  assert.equal(await recovery.load("customer-a"), null);
  assert.throws(() => recovery.save("customer-a", "not-an-order-id"),
    /The order could not be saved for payment recovery\./);
});
