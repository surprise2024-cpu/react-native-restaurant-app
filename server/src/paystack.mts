import { z } from "zod";

const apiOrigin = "https://api.paystack.co";
const referenceSchema = z.string().min(1).max(100).regex(/^[a-zA-Z0-9.=-]+$/);
const amountSchema = z.number().int().min(100).max(2147483647);
const transactionIdSchema = z.union([z.number().int().positive(), z.string().regex(/^[1-9]\d*$/)])
  .transform(String);

export const checkoutUrlSchema = z.url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.origin === "https://checkout.paystack.com" && !url.username && !url.password;
});

const initializeInputSchema = z.object({
  email: z.email(), amountCents: amountSchema, currency: z.literal("ZAR"), reference: referenceSchema,
});
const initializeResponseSchema = z.object({
  status: z.literal(true),
  data: z.object({ reference: referenceSchema, authorization_url: checkoutUrlSchema }),
});
const verifyResponseSchema = z.object({
  status: z.literal(true),
  data: z.object({
    reference: referenceSchema, amount: z.number().int().nonnegative(), currency: z.string(),
    domain: z.string(), status: z.enum(["success", "failed", "abandoned", "ongoing", "pending", "processing", "queued", "reversed"]),
    id: transactionIdSchema, paid_at: z.iso.datetime({ offset: true }).nullable(),
  }),
});

type PaystackConfig = { secretKey: string; callbackUrl: string };
export type PaystackInitializeInput = z.infer<typeof initializeInputSchema>;
export type PaystackVerification = {
  reference: string; amountCents: number; currency: string; domain: string;
  status: z.infer<typeof verifyResponseSchema>["data"]["status"];
  transactionId: string; paidAt: string | null;
};

export type PaystackClient = {
  initialize(input: PaystackInitializeInput): Promise<{ reference: string; authorizationUrl: string }>;
  verify(reference: string): Promise<PaystackVerification>;
};

export class PaystackError extends Error {
  constructor() {
    super("The Paystack transaction could not be confirmed.");
  }
}

export function createPaystackClient(config: PaystackConfig, request: typeof fetch = fetch): PaystackClient {
  if (!/^sk_test_[a-zA-Z0-9]+$/.test(config.secretKey)) throw new PaystackError();

  async function call(path: string, body?: object): Promise<unknown> {
    try {
      const response = await request(`${apiOrigin}${path}`, {
        method: body ? "POST" : "GET",
        headers: { Authorization: `Bearer ${config.secretKey}`, "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : undefined,
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new PaystackError();
      return await response.json();
    } catch {
      // Provider responses and errors can contain customer and payment information.
      throw new PaystackError();
    }
  }

  return {
    async initialize(input) {
      const parsed = initializeInputSchema.safeParse(input);
      if (!parsed.success) throw new PaystackError();
      const { email, amountCents, currency, reference } = parsed.data;
      const result = initializeResponseSchema.safeParse(await call("/transaction/initialize", {
        email, amount: amountCents, currency, reference, callback_url: config.callbackUrl,
      }));
      if (!result.success || result.data.data.reference !== reference) throw new PaystackError();
      return { reference, authorizationUrl: result.data.data.authorization_url };
    },
    async verify(reference) {
      if (!referenceSchema.safeParse(reference).success) throw new PaystackError();
      const result = verifyResponseSchema.safeParse(await call(`/transaction/verify/${encodeURIComponent(reference)}`));
      if (!result.success) throw new PaystackError();
      // Store only the fields required to verify the payment, never the authorization or card object.
      const data = result.data.data;
      return {
        reference: data.reference, amountCents: data.amount, currency: data.currency, domain: data.domain,
        status: data.status, transactionId: data.id, paidAt: data.paid_at,
      };
    },
  };
}
