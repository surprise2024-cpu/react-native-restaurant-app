import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import Fastify from "fastify";
import type { PoolClient } from "pg";

import { registerAdminMenuRoutes } from "./admin-menu.mts";

const url = "/api/admin/menu/items";
const headers = { authorization: "verified-admin", "x-admin-id": "ignored" };
const category = { id: 2, slug: "mains", name: "Mains" };
const item = {
  category_id: 2, slug: "veggie-burger", name: "Veggie Burger", description: "A grilled vegetable patty",
  image_url: "https://images.example.test/burger.png", price_cents: 8000, is_available: true,
};
const readSteps = ["connect", "BEGIN READ ONLY", "role", "identity"];
const writeSteps = ["connect", "BEGIN", "role", "identity"];

type MenuOperation = "list" | "insert" | "update";

function setup(t: TestContext, failure?: { operation: MenuOperation; code: string; constraint?: string }) {
  const app = Fastify();
  const calls: string[] = [];
  const statements: { sql: string; params: unknown[] }[] = [];
  let saved = { ...item, id: 1, is_available: false };
  function fail(operation: MenuOperation) {
    if (failure?.operation === operation) throw Object.assign(new Error("private database diagnostic"), failure);
  }
  const client = {
    async query(sql: string, params: unknown[] = []) {
      statements.push({ sql, params });
      if (sql.includes('FROM public."user"')) {
        calls.push("role");
        return { rows: [{ role: params[0] === "verified-admin" ? "admin" : "customer" }] };
      }
      if (sql.includes("set_config")) {
        calls.push("identity");
        assert.equal(sql, "SELECT set_config('restaurant.admin_id', $1, true)");
        assert.deepEqual(params, ["verified-admin"]);
      } else if (sql.includes("FROM public.menu_items")) {
        calls.push("list");
        fail("list");
        return { rows: [{ ...saved, category: { ...category, is_available: true } }] };
      } else if (sql.includes("FROM public.menu_categories")) {
        calls.push("categories");
        return { rows: [category] };
      } else if (sql.includes("INSERT INTO public.menu_items")) {
        calls.push("insert");
        fail("insert");
        const [category_id, slug, name, description, image_url, price_cents, is_available] =
          params as [number, string, string, string, string, number, boolean];
        saved = { id: 1, category_id, slug, name, description, image_url, price_cents, is_available };
        return { rows: [saved] };
      } else if (sql.includes("UPDATE public.menu_items")) {
        calls.push("update");
        fail("update");
        if (params[0] !== saved.id) return { rows: [] };
        return { rows: [{ ...saved, name: params[2] ?? saved.name, image_url: params[4] ? params[5] : saved.image_url,
          price_cents: params[6] ?? saved.price_cents, is_available: params[7] ?? saved.is_available }] };
      } else {
        calls.push(sql);
      }
      return { rows: [] };
    },
    release(discard: boolean) { calls.push(discard ? "discard" : "release"); },
  };
  registerAdminMenuRoutes(app, {
    async connect() { calls.push("connect"); return client as unknown as PoolClient; },
  }, async (requestHeaders) => requestHeaders.get("authorization"));
  t.after(() => app.close());
  return { app, calls, statements };
}

test("every admin menu route requires a verified admin session", async (t) => {
  const { app, calls, statements } = setup(t);
  for (const method of ["GET", "POST", "PATCH"] as const) {
    const path = method === "PATCH" ? `${url}/1` : url;
    const payload = method === "GET" ? undefined : {};
    const anonymous = await app.inject({ method, url: path, payload, headers: { "x-admin-id": "verified-admin" } });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), []);
    const customer = await app.inject({ method, url: path, payload,
      headers: { authorization: "customer", "x-admin-id": "verified-admin" } });
    assert.equal(customer.statusCode, 403);
    assert.equal(customer.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), ["connect", method === "GET" ? "BEGIN READ ONLY" : "BEGIN", "role", "ROLLBACK", "release"]);
  }
  assert.ok(statements.filter(({ sql }) => sql.includes('FROM public."user"'))
    .every(({ params }) => params[0] === "customer"));
});

test("admin menu lists unavailable items and available category choices", async (t) => {
  const { app, calls, statements } = setup(t);
  const response = await app.inject({ url, headers });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.json(), {
    items: [{ ...item, id: 1, is_available: false, category: { ...category, is_available: true } }],
    categories: [category],
  });
  assert.doesNotMatch(statements.find(({ sql }) => sql.includes("FROM public.menu_items"))!.sql, /\bWHERE\b/i);
  assert.match(statements.find(({ sql }) => sql.includes("FROM public.menu_categories"))!.sql, /WHERE is_available/);
  assert.deepEqual(calls, [...readSteps, "list", "categories", "COMMIT", "release"]);
});

test("admin creates and updates items using bound values and can change availability", async (t) => {
  const { app, calls, statements } = setup(t);
  const created = await app.inject({ method: "POST", url, headers, payload: { ...item, name: ` ${item.name} ` } });
  assert.equal(created.statusCode, 201);
  assert.equal(created.headers["cache-control"], "no-store");
  assert.deepEqual(created.json(), { item: { ...item, id: 1 } });
  assert.deepEqual(statements.find(({ sql }) => sql.includes("INSERT INTO"))?.params, Object.values(item));
  assert.deepEqual(calls.splice(0), [...writeSteps, "insert", "COMMIT", "release"]);

  const patch = { name: "New name", price_cents: 0, image_url: null, is_available: false };
  const updated = await app.inject({ method: "PATCH", url: `${url}/1`, headers, payload: patch });
  assert.equal(updated.statusCode, 200);
  assert.equal(updated.headers["cache-control"], "no-store");
  assert.deepEqual(updated.json(), { item: { ...item, id: 1, ...patch } });
  assert.deepEqual(statements.find(({ sql }) => sql.includes("UPDATE public.menu_items"))?.params,
    [1, null, "New name", null, true, null, 0, false]);
  assert.deepEqual(calls, [...writeSteps, "update", "COMMIT", "release"]);
});

test("admin menu rejects invalid, empty and slug-changing payloads without writing", async (t) => {
  const { app, calls } = setup(t);
  for (const payload of [
    {}, { ...item, slug: "Bad Slug" }, { ...item, category_id: 0 }, { ...item, name: " " },
    { ...item, description: "" }, { ...item, image_url: "file:///image.png" },
    { ...item, price_cents: -1 }, { ...item, is_available: "true" }, { ...item, admin_id: "verified-admin" },
  ]) {
    assert.equal((await app.inject({ method: "POST", url, headers, payload })).statusCode, 400);
  }
  for (const payload of [{}, { slug: "other" }, { price_cents: 2147483648 }, { name: null }]) {
    const result = await app.inject({ method: "PATCH", url: `${url}/1`, headers, payload });
    assert.equal(result.statusCode, 400);
    assert.equal(result.headers["cache-control"], "no-store");
  }
  assert.equal((await app.inject({
    method: "PATCH", url: `${url}/0`, headers, payload: { is_available: false },
  })).statusCode, 400);
  assert.equal(calls.includes("insert") || calls.includes("update"), false);
});

test("PATCH returns 404 for a missing item", async (t) => {
  const { app, calls } = setup(t);
  const response = await app.inject({ method: "PATCH", url: `${url}/999`, headers, payload: { is_available: true } });
  assert.equal(response.statusCode, 404);
  assert.deepEqual(response.json(), { error: "menu_item_not_found" });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(calls, [...writeSteps, "update", "COMMIT", "release"]);
});

for (const scenario of [
  { operation: "insert", code: "23505", constraint: "menu_items_slug_key", status: 409, error: "duplicate_menu_slug" },
  { operation: "insert", code: "23503", constraint: "menu_items_category_id_fkey", status: 400, error: "invalid_menu_category" },
  { operation: "update", code: "23503", constraint: "menu_items_category_id_fkey", status: 400, error: "invalid_menu_category" },
  { operation: "update", code: "08006", status: 503, error: "unavailable" },
  { operation: "list", code: "08006", status: 503, error: "unavailable" },
] as const) {
  test(`admin menu handles ${scenario.operation} failure ${scenario.code} and rolls back`, async (t) => {
    const { app, calls } = setup(t, scenario);
    const response = scenario.operation === "list" ? await app.inject({ url, headers })
      : scenario.operation === "insert" ? await app.inject({ method: "POST", url, headers, payload: item })
        : await app.inject({ method: "PATCH", url: `${url}/1`, headers, payload: { category_id: 9 } });
    assert.equal(response.statusCode, scenario.status);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { error: scenario.error });
    const steps = scenario.operation === "list" ? readSteps : writeSteps;
    assert.deepEqual(calls, [...steps, scenario.operation, "ROLLBACK", "release"]);
  });
}
