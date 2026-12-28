import assert from "node:assert/strict";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import pg from "pg";

import { createAuth } from "./auth.mts";
import type { loadConfig } from "./config.mts";
import { createSmtpSender } from "./smtp.mts";

test("Better Auth registration, sessions, roles and verified email changes", async () => {
  const pool = new pg.Pool();
  const config: ReturnType<typeof loadConfig> = {
    databaseUrl: "",
    authSecret: "offline-fixture-secret-for-better-auth-tests-only",
    authUrl: "http://localhost:3000",
    trustedOrigins: [],
    initialAdminSetupToken: undefined,
    host: "127.0.0.1",
    port: 3000,
  };
  try {
    const disabled = createAuth(pool, config, createSmtpSender(undefined));
    assert.equal(disabled.options.user?.changeEmail?.enabled, false);
    assert.equal(disabled.options.emailVerification?.sendVerificationEmail, undefined);
    const records: Record<string, Record<string, unknown>[]> = {
      user: [], session: [], account: [], verification: [],
    };
    const messages: { to: string; url: string }[] = [];
    const auth = betterAuth({
      ...createAuth(pool, config, async (message) => { messages.push(message); }).options,
      database: memoryAdapter(records),
    });
    const credentials = { email: "role-test@example.test", password: "Offline-fixture-password-123" };
    const details = {
      firstName: "Test", surname: "Customer", contactNumber: "0123456789",
      deliveryAddress: "10 Test Street",
    };
    const signUp = { ...credentials, ...details, name: "Ignored display name" };
    const baseUrl = new URL("/api/auth/", config.authUrl);

    async function post(path: string, body: object, cookie = "") {
      return auth.handler(new Request(new URL(path, baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json", origin: baseUrl.origin, cookie },
        body: JSON.stringify(body),
      }));
    }

    const anonymous = await auth.handler(new Request(new URL("get-session", baseUrl)));
    assert.equal(anonymous.status, 200);
    assert.equal(await anonymous.json(), null);

    for (const field of Object.keys(details)) {
      const response = await post("sign-up/email", { ...signUp, [field]: undefined });
      assert.equal(response.status, 400, `missing ${field}`);
    }
    for (const invalid of [
      { contactNumber: "123456" },
      { contactNumber: "1".repeat(33) },
      { deliveryAddress: "1234" },
      { deliveryAddress: "a".repeat(501) },
    ]) {
      const response = await post("sign-up/email", { ...signUp, ...invalid });
      assert.equal(response.status, 400);
    }
    assert.equal(records.user.length, 0);

    for (const field of ["firstName", "surname"]) {
      for (const value of ["x", "x".repeat(101)]) {
        const response = await post("sign-up/email", { ...signUp, [field]: value });
        assert.equal(response.status, 400, `${field} at length ${value.length}`);
        assert.equal(records.user.length, 0);
      }
    }

    const registration = await post("sign-up/email", {
      ...signUp, id: "untrusted-id", userId: "untrusted-id", role: "admin",
      confirmPassword: credentials.password,
    });
    assert.equal(registration.status, 200);
    assert.equal(records.user.length, 1);
    assert.equal(records.user[0].role, "customer");
    assert.equal(records.user[0].name, "Test Customer");
    assert.notEqual(records.user[0].id, "untrusted-id");
    assert.equal(Object.hasOwn(records.user[0], "userId"), false);
    assert.equal(Object.hasOwn(records.user[0], "confirmPassword"), false);
    assert.equal(Object.hasOwn(records.account[0], "confirmPassword"), false);

    const customerLogin = await post("sign-in/email", credentials);
    assert.equal(customerLogin.status, 200);
    const customerCookie = customerLogin.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    assert.ok(customerCookie);
    const originalUsers = structuredClone(records.user);
    for (const [field, value] of Object.entries({
      role: "admin", email: "other@example.test", firstName: "Other", surname: "Person",
      contactNumber: "0987654321", deliveryAddress: "20 Other Street",
    })) {
      const response = await post("update-user", { [field]: value }, customerCookie);
      assert.ok(response.status === 400 || response.status === 200, `unexpected status for ${field}: ${response.status}`);
      assert.deepEqual(records.user, originalUsers, `update-user changed the user record for ${field}`);
    }

    for (const [field, value] of Object.entries(details)) {
      assert.equal(records.user[0][field], value);
      // Model an older PostgreSQL row with nullable profile fields.
      records.user[0][field] = null;
    }

    for (const role of ["customer", "admin"]) {
      // Seed the existing administrator case in memory, without running setup.
      records.user[0].role = role;
      const login = await post("sign-in/email", credentials);
      assert.equal(login.status, 200);
      const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
      assert.ok(cookie);
      const session = await auth.handler(new Request(
        new URL("get-session?disableCookieCache=true", baseUrl),
        { headers: { cookie } },
      ));
      assert.equal(session.status, 200);
      const data = await session.json();
      assert.equal(data?.user?.email, credentials.email);
      assert.equal(data?.user?.role, role);
    }

    records.user[0].role = "customer";
    const login = await post("sign-in/email", credentials);
    const cookie = login.headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
    assert.ok(cookie);
    const newEmail = "verified@example.test";
    assert.equal((await post("change-email", { newEmail })).status, 401);
    assert.equal((await post("change-email", { newEmail: "invalid" }, cookie)).status, 400);
    assert.equal(messages.length, 0);

    const initiated = await post("change-email", { newEmail }, cookie);
    assert.equal(initiated.status, 200);
    assert.equal(records.user[0].email, credentials.email);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].to, newEmail);

    // Keep the verification link in memory and avoid including it in test output.
    const verified = await auth.handler(new Request(messages[0].url));
    assert.equal(verified.status, 302);
    assert.equal(records.user[0].email, newEmail);
    const session = await auth.handler(new Request(
      new URL("get-session?disableCookieCache=true", baseUrl),
      { headers: { cookie } },
    ));
    const data = await session.json();
    assert.equal(data?.user?.email, newEmail);
    assert.equal(data?.user?.role, "customer");
  } finally {
    await pool.end();
  }
});
