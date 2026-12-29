import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import type { Pool, PoolClient } from "pg";
import { registerOrderRoutes } from "./orders.mts";

const id = "6d4d2fc9-eab5-42ba-a785-585572345c9a";
const input = {
  requestKey: "test-order-key-0001",
  expectedCustomerId: "owner",
  delivery: { firstName: "Test", surname: "Customer", email: "test@example.test",
    contactNumber: "0123456789", deliveryAddress: "123 Test Street" },
  items: [{ itemId: 1, optionIds: [10, 11], quantity: 2, expectedUnitCents: 5500 }],
};
const summary = { id, reference: "RA-test", currency: "ZAR", subtotalCents: 11000,
  deliveryFeeCents: 0, totalCents: 11000, paymentStatus: "unpaid", fulfillmentStatus: "placed",
  createdAt: "2026-01-01T00:00:00Z" };
const catalog = { id: 1, name: "Burger", priceCents: 5000, groups: [
  { kind: "side", minimum: 1, maximum: 1, available: true, options: [
    { id: 10, name: "Fries", priceDeltaCents: 500, available: true },
    { id: 12, name: "Salad", priceDeltaCents: 500, available: false },
    { id: 13, name: "Chips", priceDeltaCents: 500, available: true },
  ] },
  { kind: "removal", minimum: 0, maximum: 1, available: true,
    options: [{ id: 11, name: "Onions", priceDeltaCents: 0, available: true }] },
] };

function setup(failItem = false, menuCatalog = catalog) {
  const calls: { sql: string; params: unknown[] }[] = [];
  let existing: (typeof summary & { requestHash: unknown }) | undefined;
  let pending: typeof existing;
  let snapshot: unknown;
  const client = {
    async query(sql: string, params: unknown[] = []) {
      calls.push({ sql, params });
      if (sql.includes('request_hash AS "requestHash"')) return { rows: existing ? [existing] : [] };
      if (sql.includes("FROM public.menu_items")) return { rows: params[0] instanceof Array && params[0].includes(1) ? [menuCatalog] : [] };
      if (sql.includes("INSERT INTO public.orders")) {
        pending = { ...summary, requestHash: params[4] };
        return { rows: [summary] };
      }
      if (sql.includes("INSERT INTO public.order_items")) {
        if (failItem) throw new Error("mock failure");
        snapshot = { name: params[2], basePriceCents: params[3], quantity: params[4],
          options: JSON.parse(String(params[5])), unitPriceCents: params[6], lineTotalCents: params[7] };
      }
      if (sql === "COMMIT" && pending) existing = pending;
      if (sql === "COMMIT" || sql === "ROLLBACK") pending = undefined;
      if (sql.includes("WHERE id = $1 AND customer_id = $2")) {
        return { rows: existing && params[0] === id && params[1] === "owner"
          ? [{ ...summary, delivery: input.delivery }] : [] };
      }
      if (sql.includes("FROM public.order_items")) return { rows: [snapshot] };
      if (sql.includes("ORDER BY created_at")) {
        return { rows: existing && params[0] === "owner" && (params[1] === null || params[1] === input.requestKey)
          ? [summary] : [] };
      }
      return { rows: [] };
    },
    release() {},
  } as unknown as PoolClient;
  const pool = { connect: async () => client } as unknown as Pick<Pool, "connect">;
  const app = Fastify();
  registerOrderRoutes(app, pool, async (headers) => headers.get("x-test-user"));
  const post = (payload: unknown = input, user = "owner") => app.inject({
    method: "POST", url: "/api/orders", payload: JSON.stringify(payload),
    headers: { "content-type": "application/json", "x-test-user": user },
  });
  const get = (path: string, user: string) => app.inject({ url: path, headers: { "x-test-user": user } });
  return { app, calls, post, get };
}

test("orders require a session and reject empty or unexpected input before using the pool", async (t) => {
  const { app, calls, post } = setup();
  t.after(() => app.close());
  assert.equal((await post(input, "")).statusCode, 401);
  assert.equal((await post({ ...input, items: [] })).statusCode, 400);
  assert.equal((await post({ ...input, customerId: "other", totalCents: 1 })).statusCode, 400);
  assert.equal((await post(input, "other")).statusCode, 403);
  assert.equal(calls.length, 0);
});

test("orders use catalog totals and return historical snapshots only to their owner", async (t) => {
  const { app, calls, post, get } = setup();
  t.after(() => app.close());
  const created = await post();
  assert.equal(created.statusCode, 201);
  assert.equal(created.json().totalCents, 11000);
  assert.equal(created.json().paymentStatus, "unpaid");
  assert.deepEqual((await get("/api/orders", "other")).json(), { orders: [] });
  assert.deepEqual((await get("/api/orders", "owner")).json(), { orders: [summary] });
  assert.equal((await get(`/api/orders/${id}`, "other")).statusCode, 404);
  const detail = (await get(`/api/orders/${id}`, "owner")).json();
  assert.equal(detail.items[0].lineTotalCents, 11000);
  assert.deepEqual(detail.items[0].options.map((option: { name: string }) => option.name), ["Fries", "Onions"]);
  assert.ok(calls.some(({ sql }) => sql === "BEGIN READ ONLY"));
});

test("prices, unavailable options and invalid customizations are rejected before insertion", async (t) => {
  const { app, calls, post } = setup();
  t.after(() => app.close());
  const check = async (line: Partial<typeof input.items[number]>, status: number, code: string) => {
    const result = await post({ ...input, items: [{ ...input.items[0], ...line }] });
    assert.equal(result.statusCode, status);
    assert.equal(result.json().error, code);
  };
  await check({ expectedUnitCents: 1 }, 409, "price_changed");
  await check({ itemId: 2 }, 409, "menu_unavailable");
  await check({ optionIds: [12] }, 409, "menu_unavailable");
  await check({ optionIds: [10, 10] }, 400, "invalid_customizations");
  await check({ optionIds: [10, 999] }, 400, "invalid_customizations");
  assert.ok(!calls.some(({ sql }) => sql.includes("INSERT INTO")));
});

test("available required groups enforce minimum and maximum selections", async (t) => {
  const { app, calls, post } = setup();
  t.after(() => app.close());
  const tooFew = await post({ ...input, items: [{ ...input.items[0], optionIds: [11] }] });
  assert.equal(tooFew.statusCode, 400);
  assert.equal(tooFew.json().error, "invalid_customizations");
  const tooMany = await post({ ...input, items: [{ ...input.items[0], optionIds: [10, 13] }] });
  assert.equal(tooMany.statusCode, 400);
  assert.equal(tooMany.json().error, "invalid_customizations");
  assert.ok(!calls.some(({ sql }) => sql.includes("INSERT INTO")));
});

test("an unavailable required group rejects empty or submitted selections", async (t) => {
  const unavailableRequired = {
    ...catalog,
    groups: catalog.groups.map((group) => group.kind === "side" ? { ...group, available: false } : group),
  };
  const { app, calls, post } = setup(false, unavailableRequired);
  t.after(() => app.close());
  for (const optionIds of [[], [10]]) {
    const response = await post({ ...input, items: [{ ...input.items[0], optionIds }] });
    assert.equal(response.statusCode, 409);
    assert.equal(response.json().error, "menu_unavailable");
  }
  assert.ok(!calls.some(({ sql }) => sql.includes("INSERT INTO")));
});

test("an unavailable optional group may be skipped but cannot be selected", async (t) => {
  const unavailableOptional = {
    ...catalog,
    groups: catalog.groups.map((group) => group.kind === "removal" ? { ...group, available: false } : group),
  };
  const valid = setup(false, unavailableOptional);
  t.after(() => valid.app.close());
  const withoutOptional = await valid.post({ ...input, items: [{ ...input.items[0], optionIds: [10] }] });
  assert.equal(withoutOptional.statusCode, 201);

  const invalid = setup(false, unavailableOptional);
  t.after(() => invalid.app.close());
  const withUnavailable = await invalid.post(input);
  assert.equal(withUnavailable.statusCode, 409);
  assert.equal(withUnavailable.json().error, "menu_unavailable");
  assert.ok(!invalid.calls.some(({ sql }) => sql.includes("INSERT INTO")));
});

test("an item insert failure rolls back the full order", async (t) => {
  const { app, calls, post } = setup(true);
  t.after(() => app.close());
  assert.equal((await post()).statusCode, 503);
  assert.equal(calls.at(-1)?.sql, "ROLLBACK");
  assert.ok(!calls.some(({ sql }) => sql === "COMMIT"));
});

test("a repeated request returns the same order and a changed payload cannot reuse its key", async (t) => {
  const { app, calls, post } = setup();
  t.after(() => app.close());
  const created = await post();
  const retried = await post();
  assert.equal(created.statusCode, 201);
  assert.equal(retried.statusCode, 200);
  assert.deepEqual(retried.json(), created.json());
  const changed = await post({ ...input, delivery: { ...input.delivery, firstName: "Changed" } });
  assert.equal(changed.statusCode, 409);
  assert.equal(calls.filter(({ sql }) => sql.includes("INSERT INTO public.orders")).length, 1);
});

test("reconciliation finds a committed order by its original key only for the session owner", async (t) => {
  const { app, calls, post, get } = setup();
  t.after(() => app.close());
  const url = `/api/orders?requestKey=${input.requestKey}`;
  assert.deepEqual((await get(url, "owner")).json(), { orders: [] });
  assert.equal((await post()).statusCode, 201);
  assert.deepEqual((await get(url, "owner")).json(), { orders: [summary] });
  assert.deepEqual((await get(url, "other")).json(), { orders: [] });
  assert.deepEqual((await get("/api/orders?requestKey=unknown-order-key", "owner")).json(), { orders: [] });
  assert.equal(calls.filter(({ sql }) => sql.includes("INSERT INTO public.orders")).length, 1);
});
