import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Fastify from "fastify";
import type { PoolClient } from "pg";

import { registerAdminOrderRoutes } from "./admin-orders.mts";

const url = "/api/admin/orders";
const id = "7675aa59-e498-43f7-890f-79d9fd08104b";
const otherId = "170c85b2-dd89-4ca3-8c65-72ca4d67adf1";
const adminHeaders = { authorization: "admin-session", "x-admin-id": "ignored" };
const order = {
  id, reference: `RA-${id}`, createdAt: "2026-12-30T14:00:00.000Z",
  currency: "ZAR", subtotalCents: 22000, deliveryFeeCents: 0, totalCents: 22000,
  fulfillmentStatus: "placed", paymentStatus: "paid",
  customer: { id: "customer-a", name: "Customer A", email: "a@example.test" },
};
const olderOrder = {
  ...order, id: otherId, reference: `RA-${otherId}`, createdAt: "2026-12-29T14:00:00.000Z",
  paymentStatus: "unpaid", customer: { id: "customer-b", name: "Customer B", email: "b@example.test" },
};
const delivery = {
  firstName: "Saved", surname: "Recipient", email: "recipient@example.test",
  contactNumber: "0123456789", deliveryAddress: "123 Test Street",
};
const items = [{
  name: "Original Burger", quantity: 2, basePriceCents: 10000, unitPriceCents: 11000, lineTotalCents: 22000,
  options: [
    { id: 2, name: "Original Cheese", kind: "extra", priceDeltaCents: 1000 },
    { id: 3, name: "No onion", kind: "removal", priceDeltaCents: 0 },
  ],
}];
const readSteps = ["connect", "BEGIN READ ONLY", "role", "identity"];

function setup(t: TestContext, failAt?: "list" | "items", rollbackFails = false) {
  const app = Fastify();
  const calls: string[] = [];
  const client = {
    async query(sql: string, params: unknown[] = []) {
      if (sql.includes('SELECT "role"')) {
        calls.push("role");
        return { rows: [{ role: params[0] === "admin-session" ? "admin" : "customer" }] };
      }
      if (sql.includes("set_config")) {
        calls.push("identity");
        assert.equal(sql, "SELECT set_config('restaurant.admin_id', $1, true)");
        assert.deepEqual(params, ["admin-session"]);
      } else if (sql.includes("FROM public.order_items")) {
        calls.push("items");
        if (failAt === "items") throw new Error("private order diagnostic");
        assert.deepEqual(params, [id]);
        assert.match(sql, /WHERE order_id = \$1 ORDER BY id/);
        assert.doesNotMatch(sql, /\bJOIN\b/i);
        return { rows: items };
      } else if (sql.includes("FROM public.orders")) {
        assert.match(sql, /JOIN public\."user" u ON u\.id = o\.customer_id/);
        if (sql.includes("WHERE o.id = $1")) {
          calls.push("detail");
          assert.equal(params.length, 1);
          assert.match(sql, /o\.delivery\b/);
          return { rows: params[0] === id ? [{ ...order, delivery }] : [] };
        }
        calls.push("list");
        if (failAt === "list") throw new Error("private order diagnostic");
        assert.deepEqual(params, []);
        assert.match(sql, /ORDER BY o\.created_at DESC, o\.id DESC/);
        assert.doesNotMatch(sql, /\bWHERE\b|o\.delivery\b/i);
        return { rows: [order, olderOrder] };
      } else {
        calls.push(sql);
        if (sql === "ROLLBACK" && rollbackFails) throw new Error("private rollback diagnostic");
      }
      return { rows: [] };
    },
    release(discard: boolean) { calls.push(discard ? "discard" : "release"); },
  };
  registerAdminOrderRoutes(app, {
    async connect() { calls.push("connect"); return client as unknown as PoolClient; },
  }, async (headers) => headers.get("authorization"));
  t.after(() => app.close());
  return { app, calls };
}

test("admin history and detail require a verified administrator", async (t) => {
  const { app, calls } = setup(t);
  for (const path of [url, `${url}/${id}`]) {
    const anonymous = await app.inject({ url: path, headers: { "x-admin-id": "admin-session" } });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), []);

    const customer = await app.inject({
      url: path, headers: { authorization: "customer-session", "x-admin-id": "admin-session" },
    });
    assert.equal(customer.statusCode, 403);
    assert.equal(customer.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), ["connect", "BEGIN READ ONLY", "role", "ROLLBACK", "release"]);
  }
});

test("admin lists orders across customers, newest first", async (t) => {
  const { app, calls } = setup(t);
  const response = await app.inject({ url, headers: adminHeaders });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), { orders: [order, olderOrder] });
  assert.deepEqual(calls, [...readSteps, "list", "COMMIT", "release"]);
});

test("admin detail returns the customer, delivery and saved item snapshots", async (t) => {
  const { app, calls } = setup(t);
  const response = await app.inject({ url: `${url}/${id}`, headers: adminHeaders });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), { order: { ...order, delivery, items } });
  assert.deepEqual(calls, [...readSteps, "detail", "items", "COMMIT", "release"]);
});

test("admin detail returns 404 for missing orders and 400 for invalid IDs", async (t) => {
  const { app, calls } = setup(t);
  const missing = await app.inject({ url: `${url}/${otherId}`, headers: adminHeaders });
  assert.equal(missing.statusCode, 404);
  assert.deepEqual(missing.json(), { error: "order_not_found" });
  assert.equal(missing.headers["cache-control"], "no-store");
  assert.deepEqual(calls.splice(0), [...readSteps, "detail", "COMMIT", "release"]);

  const invalid = await app.inject({ url: `${url}/not-a-uuid`, headers: adminHeaders });
  assert.equal(invalid.statusCode, 400);
  assert.deepEqual(invalid.json(), { error: "invalid_order_id" });
  assert.equal(invalid.headers["cache-control"], "no-store");
  assert.deepEqual(calls, [...readSteps, "COMMIT", "release"]);
});

test("admin list database failure returns a safe 503 after rollback and release", async (t) => {
  const { app, calls } = setup(t, "list");
  const response = await app.inject({ url, headers: adminHeaders });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "unavailable" });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(calls, [...readSteps, "list", "ROLLBACK", "release"]);
});

test("admin detail returns a safe 503 and discards the client if rollback fails", async (t) => {
  const { app, calls } = setup(t, "items", true);
  const response = await app.inject({ url: `${url}/${id}`, headers: adminHeaders });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "unavailable" });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(calls, [...readSteps, "detail", "items", "ROLLBACK", "discard"]);
});
