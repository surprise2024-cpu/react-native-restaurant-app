import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";

import { registerAdminRoutes } from "./admin.mts";

type QueryResult<Row> = { rows: Row[]; rowCount: number | null };

class FakePool {
  roles = new Map([["customer-id", "customer"]]);
  setupCompleted = false;
  connectError?: Error;
  failAt: string[] = [];
  releases: boolean[] = [];
  statements: string[] = [];
  private transactionQueue: Promise<void> = Promise.resolve();

  async query<Row>(sql: string, values: unknown[] = []): Promise<QueryResult<Row>> {
    if (sql.includes('SELECT "role"')) {
      const role = this.roles.get(String(values[0]));
      return { rows: role ? [{ role } as Row] : [], rowCount: role ? 1 : 0 };
    }
    throw new Error("Unexpected pool query in offline test.");
  }

  async connect() {
    if (this.connectError) throw this.connectError;
    const previousTransaction = this.transactionQueue;
    let releaseTransaction = () => {};
    this.transactionQueue = new Promise<void>((resolve) => {
      releaseTransaction = resolve;
    });
    let roles = new Map(this.roles);
    let completed = this.setupCompleted;
    let transaction = false;
    const client = {
      query: async <Row,>(sql: string, values: unknown[] = []): Promise<QueryResult<Row>> => {
        this.statements.push(sql);
        if (this.failAt.some((prefix) => sql.startsWith(prefix))) {
          throw Object.assign(new Error("private diagnostic detail"), { code: "40001" });
        }
        if (sql === "BEGIN") {
          await previousTransaction;
          roles = new Map(this.roles);
          completed = this.setupCompleted;
          transaction = true;
        }
        if (sql === "ROLLBACK") {
          transaction = false;
          releaseTransaction();
        }
        if (sql === "COMMIT") {
          this.roles = new Map(roles);
          this.setupCompleted = completed;
          transaction = false;
          releaseTransaction();
        }
        if (sql.startsWith("SELECT completed")) {
          return { rows: [{ completed } as Row], rowCount: 1 };
        }
        if (sql.includes("COUNT(*)")) {
          const count = [...roles.values()].filter((role) => role === "admin").length;
          return { rows: [{ count: String(count) } as Row], rowCount: 1 };
        }
        if (sql.includes('SELECT "id" FROM public."user"')) {
          const id = String(values[0]);
          return { rows: roles.has(id) ? [{ id } as Row] : [], rowCount: roles.has(id) ? 1 : 0 };
        }
        if (sql.startsWith('UPDATE public."user"')) {
          const [nextRole, id, currentRole] = values.map(String);
          if (roles.get(id) === currentRole) {
            roles.set(id, nextRole);
            return { rows: [{ id } as Row], rowCount: 1 };
          }
          return { rows: [], rowCount: 0 };
        }
        if (sql.startsWith("UPDATE public.admin_setup_state")) {
          if (completed) return { rows: [], rowCount: 0 };
          completed = true;
          return { rows: [{ id: 1 } as Row], rowCount: 1 };
        }
        return { rows: [], rowCount: null };
      },
      release: (discard = false) => {
        this.releases.push(discard);
        assert.ok(discard || !transaction, "Cannot reuse a client with an open transaction");
        transaction = false;
        releaseTransaction();
      },
    };
    return client as unknown as PoolClient;
  }
}

async function createTestApp(
  pool: FakePool,
  setupToken?: string,
  logger: (stage: string, code: string) => void = () => {},
  sessionLookup?: (headers: Headers) => Promise<string | null>,
) {
  const app = Fastify();
  registerAdminRoutes(
    app,
    pool as unknown as Pool,
    sessionLookup ?? (async (headers) => {
      const userId = headers.get("x-test-user");
      return userId === "customer-id" || userId === "admin-id" ? userId : null;
    }),
    setupToken,
    logger,
  );
  await app.ready();
  return app;
}

function sendSetupRequest(app: FastifyInstance, token?: string, userId = "customer-id") {
  return app.inject({
    method: "POST", url: "/api/admin/setup/first-admin",
    headers: { "x-test-user": userId, ...(token ? { "x-initial-admin-token": token } : {}) },
  });
}

test("admin route rejects unauthenticated requests and customer sessions", async () => {
  const app = await createTestApp(new FakePool());
  try {
    const anonymous = await app.inject({ method: "GET", url: "/api/admin/health" });
    const customer = await app.inject({
      method: "GET",
      url: "/api/admin/health",
      headers: { "x-test-user": "customer-id" },
    });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(customer.statusCode, 403);
  } finally {
    await app.close();
  }
});

test("database administrator role grants protected route access", async () => {
  const pool = new FakePool();
  pool.roles.set("admin-id", "admin");
  const app = await createTestApp(pool);
  try {
    const response = await app.inject({
      method: "GET",
      url: "/api/admin/health",
      headers: { "x-test-user": "admin-id" },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { status: "ok" });
  } finally {
    await app.close();
  }
});

test("setup token is required and first-admin setup cannot run twice", async () => {
  const pool = new FakePool();
  const app = await createTestApp(pool, "a-strong-test-setup-token-value-0123456789");
  try {
    const unauthorized = await sendSetupRequest(app);
    assert.equal(unauthorized.statusCode, 403);

    const setup = await sendSetupRequest(app, "a-strong-test-setup-token-value-0123456789");
    assert.equal(setup.statusCode, 201);
    assert.equal(pool.roles.get("customer-id"), "admin");

    const repeat = await sendSetupRequest(app, "a-strong-test-setup-token-value-0123456789", "admin-id");
    assert.equal(repeat.statusCode, 409);
    assert.equal(pool.roles.get("customer-id"), "admin");
  } finally {
    await app.close();
  }
});

test("concurrent first-admin requests allow only one promotion", async () => {
  const pool = new FakePool();
  const token = "a-strong-test-setup-token-value-0123456789";
  const app = await createTestApp(pool, token);
  try {
    const sendSetup = () => sendSetupRequest(app, token);
    const responses = await Promise.all([sendSetup(), sendSetup()]);
    assert.deepEqual(responses.map((response) => response.statusCode).sort(), [201, 409]);
    assert.equal(pool.roles.get("customer-id"), "admin");
  } finally {
    await app.close();
  }
});

test("setup database failures are logged safely and return a generic response", async () => {
  const pool = new FakePool();
  pool.connectError = Object.assign(new Error("private diagnostic detail"), { code: "28P01" });
  const logged: Array<{ stage: string; code: string }> = [];
  const token = "a-strong-test-setup-token-value-0123456789";
  const app = await createTestApp(pool, token, (stage, code) => logged.push({ stage, code }));
  try {
    const response = await sendSetupRequest(app, token);
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { error: "setup_unavailable" });
    assert.deepEqual(logged, [{ stage: "database_connect", code: "PG_AUTHENTICATION_FAILED" }]);
    assert.doesNotMatch(JSON.stringify(logged), /private diagnostic detail|a-strong-test/);
  } finally {
    await app.close();
  }
});

test("session lookup failures log a safe code and return a generic response", async () => {
  const logged: Array<{ stage: string; code: string }> = [];
  const app = await createTestApp(
    new FakePool(),
    undefined,
    (stage, code) => logged.push({ stage, code }),
    async () => { throw Object.assign(new Error("private session detail"), { code: "ECONNRESET" }); },
  );
  try {
    const response = await app.inject({ method: "GET", url: "/api/admin/health" });
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { error: "unavailable" });
    assert.deepEqual(logged, [{ stage: "session_lookup", code: "NETWORK_CONNECTION_RESET" }]);
    assert.doesNotMatch(JSON.stringify(logged), /private session detail/);
  } finally {
    await app.close();
  }
});

const setupFailures = [
  ["transaction_begin", "BEGIN"],
  ["setup_state_lock", "SELECT completed"],
  ["existing_admin_check", "SELECT COUNT(*)"],
  ["account_promotion", 'UPDATE public."user"'],
  ["setup_state_update", "UPDATE public.admin_setup_state"],
  ["transaction_commit", "COMMIT"],
  ["transaction_rollback", "ROLLBACK"],
] as const;

for (const [stage, statement] of setupFailures) {
  test(`first-admin ${stage} failure leaves committed state intact`, async (t) => {
    const pool = new FakePool();
    const rollbackFails = stage === "transaction_rollback";
    pool.failAt = rollbackFails ? ["COMMIT", statement] : [statement];
    const log: string[][] = [];
    const token = "a-strong-test-setup-token-value-0123456789";
    const app = await createTestApp(pool, token, (...entry) => log.push(entry));
    t.after(() => app.close());
    const response = await sendSetupRequest(app, token);
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { error: "setup_unavailable" });
    assert.deepEqual([...pool.roles], [["customer-id", "customer"]]);
    assert.equal(pool.setupCompleted, false);
    assert.deepEqual(pool.releases, [rollbackFails]);
    assert.equal(pool.statements.filter((sql) => sql === "ROLLBACK").length, 1);
    assert.deepEqual(log, (rollbackFails ? ["transaction_commit", stage] : [stage])
      .map((entry) => [entry, "PG_SERIALIZATION_FAILURE"]));
  });
}

test("a failed early-exit rollback discards the client without retrying rollback", async (t) => {
  const pool = new FakePool();
  pool.roles.set("admin-id", "admin");
  pool.failAt = ["ROLLBACK"];
  const token = "a-strong-test-setup-token-value-0123456789";
  const log: string[][] = [];
  const app = await createTestApp(pool, token, (...entry) => log.push(entry));
  t.after(() => app.close());
  const response = await sendSetupRequest(app, token);
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "setup_unavailable" });
  assert.equal(pool.roles.get("customer-id"), "customer");
  assert.equal(pool.setupCompleted, false);
  assert.deepEqual(pool.releases, [true]);
  assert.equal(pool.statements.filter((sql) => sql === "ROLLBACK").length, 1);
  assert.deepEqual(log, [["transaction_rollback", "PG_SERIALIZATION_FAILURE"]]);
});

test("unknown error codes map to a fixed label without logging sensitive values", async () => {
  const pool = new FakePool();
  const sensitiveValue = "PRIVATESETUPTOKEN";
  pool.connectError = Object.assign(
    new Error("password=cookie=connection-string private diagnostic detail"),
    { code: sensitiveValue },
  );
  const logged: Array<{ stage: string; code: string }> = [];
  const token = "a-strong-test-setup-token-value-0123456789";
  const app = await createTestApp(pool, token, (stage, code) => logged.push({ stage, code }));
  try {
    const response = await sendSetupRequest(app, token);
    assert.equal(response.statusCode, 503);
    assert.deepEqual(response.json(), { error: "setup_unavailable" });
    assert.deepEqual(logged, [{ stage: "database_connect", code: "UNKNOWN_ERROR" }]);
    assert.doesNotMatch(JSON.stringify(logged), /PRIVATESETUPTOKEN|password|cookie|connection-string/);
  } finally {
    await app.close();
  }
});
