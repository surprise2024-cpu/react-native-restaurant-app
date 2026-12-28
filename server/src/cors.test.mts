import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { Pool } from "pg";

import { createServer } from "./index.mts";

test("browser auth and profile requests use the explicit credentialed CORS allowlist", async () => {
  const origin = "http://localhost:8081";
  const database = Object.assign(
    memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    { end: async () => {} },
  );
  const app = createServer(() => database as unknown as Pool, {
    databaseUrl: "",
    authSecret: "offline-cors-fixture-secret-for-tests-only",
    authUrl: "http://localhost:3000",
    trustedOrigins: [origin, "https://other-frontend.example.test"],
    initialAdminSetupToken: undefined,
    host: "127.0.0.1",
    port: 3000,
  });
  try {
    const preflight = await app.inject({
      method: "OPTIONS", url: "/api/profile",
      headers: { origin, "access-control-request-method": "PATCH",
        "access-control-request-headers": "content-type" },
    });
    assert.equal(preflight.statusCode, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], origin);
    assert.equal(preflight.headers["access-control-allow-credentials"], "true");
    assert.match(String(preflight.headers["access-control-allow-methods"]), /PATCH/);
    assert.match(String(preflight.headers["access-control-allow-headers"]), /Content-Type/);
    assert.match(String(preflight.headers.vary), /Origin/);

    const session = await app.inject({ url: "/api/auth/get-session", headers: { origin } });
    assert.equal(session.statusCode, 200);
    assert.equal(session.json(), null);
    assert.equal(session.headers["access-control-allow-origin"], origin);
    assert.equal(session.headers["access-control-allow-credentials"], "true");

    const other = "https://other-frontend.example.test";
    const profile = await app.inject({ url: "/api/profile", headers: { origin: other } });
    assert.equal(profile.statusCode, 401);
    assert.equal(profile.headers["access-control-allow-origin"], other);

    const denied = await app.inject({
      method: "OPTIONS",
      url: "/api/profile",
      headers: {
        origin: "https://untrusted.example.test",
        "access-control-request-method": "PATCH",
      },
    });
    assert.equal(denied.statusCode, 403);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
  } finally {
    await app.close();
  }
});
