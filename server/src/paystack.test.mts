import assert from "node:assert/strict";
import { test } from "node:test";
import { ConfigurationError, loadPaystackConfig } from "./config.mts";
import { createPaystackClient, PaystackError } from "./paystack.mts";

// Fixtures are deliberately fake; the injected fetch never makes a network request.
const config = { secretKey: "sk_test_offlinefixture", callbackUrl: "https://restaurant.example.test/payment-return" };
const input = { email: "customer@example.test", amountCents: 23960, currency: "ZAR" as const, reference: "RA-PAY-test-reference" };
const authorizationUrl = "https://checkout.paystack.com/test-reference";

function mockResponse(data: unknown, status = 200) {
  const calls: { url: string; options?: RequestInit }[] = [];
  const fetcher: typeof fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    return new Response(JSON.stringify(data), { status });
  };
  return { client: createPaystackClient(config, fetcher), calls };
}

test("optional payment configuration accepts only a test secret with a fixed HTTPS callback", () => {
  assert.equal(loadPaystackConfig({}), undefined);
  assert.deepEqual(loadPaystackConfig({ PAYSTACK_TEST_SECRET_KEY: config.secretKey, PAYSTACK_CALLBACK_URL: config.callbackUrl }), config);
  for (const env of [
    { PAYSTACK_TEST_SECRET_KEY: "sk_live_fake", PAYSTACK_CALLBACK_URL: config.callbackUrl },
    { PAYSTACK_TEST_SECRET_KEY: config.secretKey },
    { PAYSTACK_CALLBACK_URL: config.callbackUrl },
    { PAYSTACK_TEST_SECRET_KEY: config.secretKey, PAYSTACK_CALLBACK_URL: "http://restaurant.example.test/return" },
    { PAYSTACK_TEST_SECRET_KEY: config.secretKey, PAYSTACK_CALLBACK_URL: "https://user:password@restaurant.example.test/return" },
  ]) {
    assert.throws(() => loadPaystackConfig(env), ConfigurationError);
  }
  assert.throws(() => createPaystackClient({ ...config, secretKey: "sk_live_fake" }), PaystackError);
});

test("initialization sends server-supplied cents, currency, email and reference to the test API", async () => {
  const { client, calls } = mockResponse({ status: true, data: { reference: input.reference, authorization_url: authorizationUrl, access_code: "ignored" } });
  assert.deepEqual(await client.initialize(input), { reference: input.reference, authorizationUrl });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.paystack.co/transaction/initialize");
  assert.equal(calls[0].options?.method, "POST");
  assert.equal(calls[0].options?.redirect, "error");
  assert.equal(new Headers(calls[0].options?.headers).get("Authorization"), `Bearer ${config.secretKey}`);
  assert.deepEqual(JSON.parse(String(calls[0].options?.body)), {
    email: input.email, amount: 23960, currency: "ZAR", reference: input.reference, callback_url: config.callbackUrl,
  });
});

test("initialization rejects mismatched references, untrusted checkout URLs and invalid amounts", async () => {
  for (const data of [
    { reference: "other-reference", authorization_url: authorizationUrl },
    { reference: input.reference, authorization_url: "https://malicious.example.test/checkout" },
    { reference: input.reference, authorization_url: "http://checkout.paystack.com/test-reference" },
    { reference: input.reference, authorization_url: "not-a-url" },
  ]) await assert.rejects(mockResponse({ status: true, data }).client.initialize(input), PaystackError);

  const { client, calls } = mockResponse({});
  await assert.rejects(client.initialize({ ...input, amountCents: 99 }), PaystackError);
  assert.equal(calls.length, 0);
});

test("verification returns only reconciliation fields and discards card and customer details", async () => {
  const paidAt = "2026-01-01T10:00:00Z";
  const response = { status: true, data: { reference: input.reference, amount: 23960, currency: "ZAR", domain: "test",
    status: "success", id: 123, paid_at: paidAt, authorization: { authorization_code: "discard-me" }, customer: { email: input.email } } };
  const { client, calls } = mockResponse(response);
  assert.deepEqual(await client.verify(input.reference), { reference: input.reference, amountCents: 23960,
    currency: "ZAR", domain: "test", status: "success", transactionId: "123", paidAt });
  assert.equal(calls[0].url, `https://api.paystack.co/transaction/verify/${input.reference}`);
  assert.equal(calls[0].options?.method, "GET");
  assert.equal(calls[0].options?.body, undefined);
});

test("declined provider result is distinct from a successful API response", async () => {
  const { client } = mockResponse({ status: true, data: { reference: input.reference, amount: 23960, currency: "ZAR",
    domain: "test", status: "failed", id: 123, paid_at: null } });
  assert.equal((await client.verify(input.reference)).status, "failed");
});

test("provider HTTP, network, malformed response and invalid reference failures never expose raw errors", async () => {
  const { client, calls } = mockResponse({ status: false, message: "private provider error" }, 503);
  await assert.rejects(client.initialize(input), PaystackError);
  await assert.rejects(client.verify(input.reference), PaystackError);
  await assert.rejects(client.verify("../wrong/path"), PaystackError);
  assert.equal(calls.length, 2);
  await assert.rejects(mockResponse({ status: true, data: {} }).client.verify(input.reference), PaystackError);
  const failing = createPaystackClient(config, async () => { throw new Error(config.secretKey); });
  await assert.rejects(failing.initialize(input), (error: unknown) => error instanceof PaystackError && !error.message.includes(config.secretKey));
});
