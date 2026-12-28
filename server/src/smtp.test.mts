import assert from "node:assert/strict";
import { test } from "node:test";

import { loadSmtpConfig } from "./config.mts";
import { createSmtpSender } from "./smtp.mts";

const env = {
  MAILTRAP_HOST: "sandbox.smtp.mailtrap.io",
  MAILTRAP_PORT: "2525",
  MAILTRAP_USER: "fixture-user",
  MAILTRAP_PASS: "fixture-password",
  EMAIL_FROM: "verify@example.test",
};
const message = { to: "customer@example.test", url: "https://auth.example.test/verify?token=fixture" };

test("SMTP sender passes the recipient and link to the sandbox transport", async () => {
  let sends = 0;
  const send = createSmtpSender(loadSmtpConfig(env), (options) => {
    assert.equal(options.host, env.MAILTRAP_HOST);
    assert.equal(options.port, 2525);
    assert.equal(options.secure, false);
    assert.equal(options.requireTLS, true);
    assert.equal(options.tls.rejectUnauthorized, true);
    assert.deepEqual(options.auth, { user: env.MAILTRAP_USER, pass: env.MAILTRAP_PASS });
    return { async sendMail(mail) {
      sends++;
      assert.equal(mail.from, env.EMAIL_FROM);
      assert.equal(mail.to, message.to);
      assert.equal(mail.subject, "Verify your Restaurant App email address");
      assert.ok(mail.text.includes(message.url));
      return { accepted: [mail.to] };
    } };
  });
  assert.ok(send);
  await send(message);
  assert.equal(sends, 1);
});

test("Gmail uses implicit TLS with certificate verification on port 465", async () => {
  const gmail = { ...env, MAILTRAP_HOST: "smtp.gmail.com", MAILTRAP_PORT: "465" };
  const send = createSmtpSender(loadSmtpConfig(gmail), (options) => {
    assert.equal(options.host, "smtp.gmail.com");
    assert.equal(options.port, 465);
    assert.equal(options.secure, true);
    assert.equal(options.requireTLS, false);
    assert.equal(options.tls.rejectUnauthorized, true);
    return { async sendMail(mail) { return { accepted: [mail.to] }; } };
  });
  assert.ok(send);
  await send(message);
  assert.equal(loadSmtpConfig({ ...gmail, MAILTRAP_PORT: "587" }), undefined);
});

test("SMTP failures expose only a fixed delivery error", async () => {
  for (const sendMail of [
    async () => { throw new Error(`${env.MAILTRAP_PASS} ${message.url}`); },
    async () => ({ accepted: [] }),
  ]) {
    const send = createSmtpSender(loadSmtpConfig(env), () => ({ sendMail }));
    assert.ok(send);
    await assert.rejects(send(message), { message: "Verification email delivery failed." });
  }
});

test("incomplete or unsupported SMTP configuration creates no transport", () => {
  for (const key of Object.keys(env)) {
    const config = loadSmtpConfig({ ...env, [key]: undefined });
    assert.equal(createSmtpSender(config, () => assert.fail("unexpected SMTP transport")), undefined);
  }
  assert.equal(loadSmtpConfig({ ...env, MAILTRAP_HOST: "smtp.example.test" }), undefined);
});
