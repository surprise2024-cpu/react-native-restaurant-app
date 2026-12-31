import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { memoryAdapter } from "better-auth/adapters/memory";
import Fastify from "fastify";
import type { Pool, PoolClient } from "pg";

import { registerAdminRestaurantRoutes } from "./admin-restaurant.mts";
import { createServer } from "./index.mts";

const url = "/api/admin/restaurant";
const details = { name: "Test Restaurant", address: "10 Test Street", contact_number: "0123456789" };
const adminHeaders = { authorization: "admin", "x-admin-id": "ignored-client-value" };

function fixture(t: TestContext, failingQuery?: "read" | "upsert") {
  const app = Fastify();
  const calls: string[] = [];
  let restaurant: typeof details | undefined;
  const client = {
    async query(sql: string, params?: unknown[]) {
      if (sql.includes('FROM public."user"')) {
        calls.push("role");
        return { rows: [{ role: params?.[0] === "admin" ? "admin" : "customer" }] };
      }
      if (sql === "SELECT set_config('restaurant.admin_id', $1, true)") {
        calls.push("identity");
        assert.deepEqual(params, ["admin"]);
      } else if (sql.includes("FROM public.restaurant_information")) {
        calls.push("read");
        if (failingQuery === "read") throw new Error("private database diagnostic");
        return { rows: restaurant ? [restaurant] : [] };
      } else if (sql.includes("INSERT INTO public.restaurant_information")) {
        calls.push("upsert");
        assert.match(sql, /\(name, address, contact_number\)\s+VALUES \(\$1, \$2, \$3\)/);
        assert.match(sql, /ON CONFLICT \(id\) DO UPDATE/);
        if (failingQuery === "upsert") throw new Error("private upsert diagnostic");
        const [name, address, contact_number] = params as string[];
        restaurant = { name, address, contact_number };
        return { rows: [restaurant] };
      } else {
        calls.push(sql);
      }
      return { rows: [] };
    },
    release(discard: boolean) { calls.push(discard ? "discard" : "release"); },
  };
  registerAdminRestaurantRoutes(app, {
    async connect() { calls.push("connect"); return client as unknown as PoolClient; },
  }, async (headers) => headers.get("authorization"));
  t.after(() => app.close());
  return { app, calls };
}

test("both restaurant routes reject missing sessions and non-admin users", async (t) => {
  const { app, calls } = fixture(t);
  for (const method of ["GET", "PUT"] as const) {
    const payload = method === "PUT" ? details : undefined;
    const anonymous = await app.inject({ method, url, payload });
    assert.equal(anonymous.statusCode, 401);
    assert.equal(anonymous.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), []);

    const customer = await app.inject({ method, url, payload, headers: { authorization: "customer" } });
    assert.equal(customer.statusCode, 403);
    assert.equal(customer.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), [
      "connect", method === "GET" ? "BEGIN READ ONLY" : "BEGIN", "role", "ROLLBACK", "release",
    ]);
  }
});

test("GET returns an empty singleton and PUT inserts then updates it", async (t) => {
  const { app, calls } = fixture(t);
  const get = () => app.inject({ url, headers: adminHeaders });
  const empty = await get();
  assert.equal(empty.statusCode, 200);
  assert.deepEqual(empty.json(), { restaurant: null });
  assert.equal(empty.headers["cache-control"], "no-store");
  const readSteps = ["connect", "BEGIN READ ONLY", "role", "identity", "read", "COMMIT", "release"];
  assert.deepEqual(calls.splice(0), readSteps);

  const updated = { ...details, name: "Updated Restaurant" };
  for (const restaurant of [details, updated]) {
    const response = await app.inject({
      method: "PUT", url, headers: adminHeaders, payload: { ...restaurant, name: ` ${restaurant.name} ` },
    });
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.json(), { restaurant });
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), ["connect", "BEGIN", "role", "identity", "upsert", "COMMIT", "release"]);
    const saved = await get();
    assert.deepEqual(saved.json(), { restaurant });
    assert.deepEqual(calls.splice(0), readSteps);
  }
});

test("PUT rejects invalid fields without writing the restaurant record", async (t) => {
  const { app, calls } = fixture(t);
  for (const payload of [
    { ...details, name: " " },
    { ...details, address: "abc" },
    { ...details, contact_number: "123" },
    { ...details, id: 1 },
    { name: details.name, address: details.address },
  ]) {
    const response = await app.inject({ method: "PUT", url, headers: adminHeaders, payload });
    assert.equal(response.statusCode, 400);
    assert.deepEqual(response.json(), { error: "invalid_restaurant" });
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(calls.splice(0), ["connect", "BEGIN", "role", "identity", "COMMIT", "release"]);
  }
});

test("database errors return a generic response after rollback", async (t) => {
  const { app, calls } = fixture(t, "read");
  const response = await app.inject({ url, headers: adminHeaders });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "unavailable" });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(calls, ["connect", "BEGIN READ ONLY", "role", "identity", "read", "ROLLBACK", "release"]);
});

test("PUT rolls back and releases the client when the restaurant upsert fails", async (t) => {
  const { app, calls } = fixture(t, "upsert");
  const response = await app.inject({ method: "PUT", url, headers: adminHeaders, payload: details });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { error: "unavailable" });
  assert.equal(response.headers["cache-control"], "no-store");
  assert.doesNotMatch(response.body, /private upsert diagnostic/);
  assert.deepEqual(calls, ["connect", "BEGIN", "role", "identity", "upsert", "ROLLBACK", "release"]);
});

test("server registers both routes and allows PUT preflight only for trusted origins", async (t) => {
  const origin = "http://localhost:8081";
  const database = Object.assign(memoryAdapter({ user: [], session: [], account: [], verification: [] }), {
    end: async () => {},
  });
  const app = createServer(() => database as unknown as Pool, {
    databaseUrl: "",
    authSecret: "offline-restaurant-test-fixture",
    authUrl: "http://localhost:3000",
    trustedOrigins: [origin],
    initialAdminSetupToken: undefined,
    host: "127.0.0.1",
    port: 3000,
  });
  t.after(() => app.close());
  for (const method of ["GET", "PUT"] as const) {
    assert.equal((await app.inject({ method, url, payload: method === "PUT" ? details : undefined })).statusCode, 401);
  }
  const preflight = (requestOrigin: string) => app.inject({
    method: "OPTIONS", url, headers: { origin: requestOrigin, "access-control-request-method": "PUT" },
  });
  const allowed = await preflight(origin);
  assert.equal(allowed.statusCode, 204);
  assert.equal(allowed.headers["access-control-allow-origin"], origin);
  assert.match(String(allowed.headers["access-control-allow-methods"]), /\bPUT\b/);
  const denied = await preflight("https://untrusted.example.test");
  assert.equal(denied.statusCode, 403);
  assert.equal(denied.headers["access-control-allow-origin"], undefined);
});
