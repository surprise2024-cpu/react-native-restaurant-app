import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import type { Pool } from "pg";

import { registerProfileRoutes } from "./profile.mts";

const emptyProfile = {
  firstName: null, surname: null, contactNumber: null, deliveryAddress: null,
  email: "customer@example.test",
};
const details = {
  firstName: "Test", surname: "Customer", contactNumber: "0123456789",
  deliveryAddress: "10 Test Street",
};

test("profile routes scope reads and updates to the verified account", async () => {
  const app = Fastify();
  const queries: { sql: string; values: unknown[] }[] = [];
  const query = async (sql: string, values: unknown[]) => {
    queries.push({ sql, values });
    return { rows: [sql.startsWith("SELECT") ? emptyProfile : { ...emptyProfile, ...details }] };
  };
  registerProfileRoutes(app, { query } as unknown as Pick<Pool, "query">, async (headers) =>
    headers.get("cookie") === "test-session=customer" ? "customer-id" : null,
  );

  const url = "/api/profile";
  const headers = { cookie: "test-session=customer" };
  try {
    assert.equal((await app.inject({ url })).statusCode, 401);
    assert.equal((await app.inject({ method: "PATCH", url, payload: details })).statusCode, 401);
    assert.equal(queries.length, 0);

    const loaded = await app.inject({ url, headers });
    assert.equal(loaded.statusCode, 200);
    assert.equal(loaded.headers["cache-control"], "no-store");
    assert.deepEqual(loaded.json(), emptyProfile);
    assert.match(queries[0].sql, /WHERE id = \$1/);
    assert.deepEqual(queries[0].values, ["customer-id"]);

    for (const extra of [
      { userId: "other-customer" }, { id: "other-customer" }, { role: "admin" },
      { email: "other@example.test" }, { emailVerified: true }, { name: "Other Name" },
      { unexpected: true }, { firstName: " x " }, { firstName: "x".repeat(101) },
      { surname: "x" }, { surname: "x".repeat(101) },
      { contactNumber: "123456" }, { contactNumber: "1".repeat(33) },
      { deliveryAddress: "abcd" }, { deliveryAddress: "x".repeat(501) },
      { firstName: 123 },
    ]) {
      const rejected = await app.inject({ method: "PATCH", url, headers, payload: { ...details, ...extra } });
      assert.equal(rejected.statusCode, 400);
      assert.deepEqual(rejected.json(), { error: "invalid_profile" });
    }
    for (const key of Object.keys(details)) {
      const incomplete = { ...details } as Partial<typeof details>;
      delete incomplete[key as keyof typeof details];
      const rejected = await app.inject({ method: "PATCH", url, headers, payload: incomplete });
      assert.equal(rejected.statusCode, 400, `missing ${key}`);
    }
    assert.equal(queries.length, 1);

    const wrongTarget = await app.inject({
      method: "PATCH", url: `${url}?userId=other-customer`, headers, payload: details,
    });
    assert.equal(wrongTarget.statusCode, 400);
    assert.equal(queries.length, 1);

    const padded = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, `  ${value}  `]));
    const saved = await app.inject({ method: "PATCH", url, headers, payload: padded });
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.json(), { ...emptyProfile, ...details });
    assert.match(queries[1].sql, /WHERE id = \$6/);
    assert.match(queries[1].sql, /"firstName" = \$1, surname = \$2, "contactNumber" = \$3, "deliveryAddress" = \$4/);
    assert.deepEqual(queries[1].values, [
      details.firstName, details.surname, details.contactNumber, details.deliveryAddress,
      "Test Customer", "customer-id",
    ]);
    assert.doesNotMatch(queries[1].sql, /\brole\s*=|\bemail\s*=/);
  } finally {
    await app.close();
  }
});

test("GET and PATCH retain not-found and unavailable responses", async (t) => {
  const app = Fastify();
  t.after(() => app.close());
  let unavailable = false;
  const query = async () => {
    if (unavailable) throw new Error("Fixture database failure");
    return { rows: [] };
  };
  registerProfileRoutes(app, { query } as unknown as Pick<Pool, "query">, async () => "customer-id");

  for (const method of ["GET", "PATCH"] as const) {
    const request = {
      method, url: "/api/profile", ...(method === "PATCH" ? { payload: details } : {}),
    };
    unavailable = false;
    const missing = await app.inject(request);
    assert.equal(missing.statusCode, 404);
    assert.deepEqual(missing.json(), { error: "profile_not_found" });
    unavailable = true;
    const failed = await app.inject(request);
    assert.equal(failed.statusCode, 503);
    assert.deepEqual(failed.json(), { error: "profile_unavailable" });
    assert.equal(failed.headers["cache-control"], "no-store");
  }
});
