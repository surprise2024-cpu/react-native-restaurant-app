import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Fastify from "fastify";
import type { PoolClient } from "pg";

import { registerAdminAnalyticsRoutes } from "./admin-analytics.mts";

const url = "/api/admin/analytics";
const headers = { authorization: "verified-admin", "x-admin-id": "ignored" };
const days = [
  { date: "2026-12-25", orderCount: 2, paidTotalCents: 15000 },
  { date: "2026-12-26", orderCount: 0, paidTotalCents: 0 },
  { date: "2026-12-27", orderCount: 1, paidTotalCents: 0 },
  { date: "2026-12-28", orderCount: 0, paidTotalCents: 0 },
  { date: "2026-12-29", orderCount: 0, paidTotalCents: 0 },
  { date: "2026-12-30", orderCount: 0, paidTotalCents: 0 },
  { date: "2026-12-31", orderCount: 1, paidTotalCents: 7500 },
];
const readSteps = ["connect", "BEGIN READ ONLY", "role", "identity", "analytics"];

function setup(t: TestContext, fail = false) {
  const app = Fastify();
  const calls: string[] = [];
  const queries: { sql: string; params: unknown[] }[] = [];
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('SELECT "role"')) {
        calls.push("role");
        return { rows: [{ role: params[0] === "verified-admin" ? "admin" : "customer" }] };
      }
      if (sql.includes("set_config")) {
        calls.push("identity");
        assert.equal(sql, "SELECT set_config('restaurant.admin_id', $1, true)");
        assert.deepEqual(params, ["verified-admin"]);
      } else if (sql.includes("FROM public.orders")) {
        calls.push("analytics");
        queries.push({ sql, params });
        if (fail) throw new Error("private analytics diagnostic");
        return { rows: days.map(({ date, orderCount, paidTotalCents }) => ({
          date, orderCount: String(orderCount), paidTotalCents: String(paidTotalCents),
        })) };
      } else {
        calls.push(sql);
      }
      return { rows: [] };
    },
    release(discard: boolean) { calls.push(discard ? "discard" : "release"); },
  };
  registerAdminAnalyticsRoutes(app, {
    async connect() { calls.push("connect"); return client as unknown as PoolClient; },
  }, async (requestHeaders) => requestHeaders.get("authorization"));
  t.after(() => app.close());
  return { app, calls, queries };
}

test("analytics rejects missing sessions and non-admins even with a supplied admin ID", async (t) => {
  const { app, calls } = setup(t);
  const anonymous = await app.inject({ url, headers: { "x-admin-id": "verified-admin" } });
  assert.equal(anonymous.statusCode, 401);
  assert.equal(anonymous.headers["cache-control"], "no-store");
  assert.deepEqual(calls.splice(0), []);

  const customer = await app.inject({
    url, headers: { authorization: "customer", "x-admin-id": "verified-admin" },
  });
  assert.equal(customer.statusCode, 403);
  assert.equal(customer.headers["cache-control"], "no-store");
  assert.deepEqual(calls, ["connect", "BEGIN READ ONLY", "role", "ROLLBACK", "release"]);
});

test("analytics returns seven ascending dates with numeric totals and zero-filled days", async (t) => {
  const { app, calls, queries } = setup(t);
  const response = await app.inject({ url, headers });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), { days });
  assert.deepEqual(calls, [...readSteps, "COMMIT", "release"]);

  const [{ sql }] = queries;
  assert.match(sql, /today - 6 \+ day_offset/);
  assert.match(sql, /generate_series\(0, 6\)/);
  assert.match(sql, /to_char\(days\.day, 'YYYY-MM-DD'\)/);
  assert.match(sql, /COALESCE\(totals\.order_count, 0\)/);
  assert.match(sql, /COALESCE\(totals\.paid_total_cents, 0\)/);
  assert.match(sql, /FROM days LEFT JOIN totals ON totals\.day = days\.day/);
  assert.match(sql, /ORDER BY days\.day ASC/);
});

test("analytics uses Johannesburg creation dates and an inclusive start and exclusive end", async (t) => {
  const { app, queries } = setup(t);
  assert.equal((await app.inject({ url, headers })).statusCode, 200);
  const [{ sql, params }] = queries;
  assert.deepEqual(params, ["Africa/Johannesburg"]);
  assert.match(sql, /\(CURRENT_TIMESTAMP AT TIME ZONE \$1\)::date AS today/);
  assert.match(sql, /\(o\.created_at AT TIME ZONE \$1\)::date AS day/);
  assert.match(sql, /o\.created_at >= \(\(today - 6\)::timestamp AT TIME ZONE \$1\)/);
  assert.match(sql, /o\.created_at < \(\(today \+ 1\)::timestamp AT TIME ZONE \$1\)/);
  assert.match(sql, /GROUP BY 1/);
});

test("analytics counts all orders and filters only the value sum to paid orders", async (t) => {
  const { app, queries } = setup(t);
  const response = await app.inject({ url, headers });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json().days[2], { date: "2026-12-27", orderCount: 1, paidTotalCents: 0 });
  const [{ sql }] = queries;
  assert.match(sql, /COUNT\(\*\) AS order_count/);
  assert.match(sql, /SUM\(o\.total_cents\) FILTER \(WHERE o\.payment_status = 'paid'\)/);
  assert.doesNotMatch(sql, /\border_payments\b|\bpaid_at\b|\bverified_at\b/);
  assert.doesNotMatch(sql, /FROM public\.orders[\s\S]*payment_status/);
});

test("analytics rolls back and releases the client after a safe database failure", async (t) => {
  const { app, calls } = setup(t, true);
  const response = await app.inject({ url, headers });
  assert.equal(response.statusCode, 503);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), { error: "unavailable" });
  assert.deepEqual(calls, [...readSteps, "ROLLBACK", "release"]);
});
