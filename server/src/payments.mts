import { randomUUID } from "node:crypto";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { customerTransaction } from "./orders.mts";
import { checkoutUrlSchema, PaystackError, type PaystackClient, type PaystackVerification } from "./paystack.mts";

type PaymentStatus = "initializing" | "pending" | "failed" | "abandoned" | "verified";
type Order = { id: string; amountCents: number; currency: string; paymentStatus: "unpaid" | "paid"; email: string; role: string };
type Payment = { orderId: string; reference: string; amountCents: number; currency: string; status: PaymentStatus; authorizationUrl: string | null };
type PaymentSession = { order: Order; payment: Payment | null };
type PaymentPool = Pick<Pool, "connect">;

const statuses = new Set<PaymentStatus>(["initializing", "pending", "failed", "abandoned", "verified"]);
const paramsSchema = z.object({ id: z.uuid() }).strict();
const emptyObject = z.object({}).strict();
const paymentFields = `order_id AS "orderId", reference, amount_cents AS "amountCents", currency,
  status, authorization_url AS "authorizationUrl"`;

class PaymentError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

async function loadPayment(client: PoolClient, customerId: string, orderId: string): Promise<PaymentSession> {
  const { rows: [order] } = await client.query<Order>(`
    SELECT o.id, o.total_cents AS "amountCents", o.currency, o.payment_status AS "paymentStatus", u.email, u.role
    FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
    WHERE o.id = $1 AND o.customer_id = $2
  `, [orderId, customerId]);
  if (!order) throw new PaymentError(404, "order_not_found");
  if (order.role !== "customer") throw new PaymentError(403, "customer_required");
  if (order.currency !== "ZAR" || !Number.isSafeInteger(order.amountCents) || order.amountCents < 100 ||
    order.amountCents > 2147483647 || !["unpaid", "paid"].includes(order.paymentStatus)) {
    throw new PaymentError(409, "order_not_payable");
  }
  const { rows: [payment] } = await client.query<Payment>(`
    SELECT ${paymentFields} FROM public.order_payments WHERE order_id = $1
  `, [order.id]);
  if (payment && (payment.orderId !== order.id || payment.currency !== order.currency ||
    payment.amountCents !== order.amountCents || !statuses.has(payment.status))) {
    throw new PaymentError(409, "payment_state_conflict");
  }
  if ((order.paymentStatus === "paid") !== (payment?.status === "verified")) {
    throw new PaymentError(409, "payment_state_conflict");
  }
  return { order, payment: payment ?? null };
}

function lockedPayment<T>(pool: PaymentPool, customerId: string, orderId: string,
  work: (client: PoolClient, session: PaymentSession) => Promise<T>) {
  return customerTransaction(pool, customerId, false, async (client) => {
    // Serialize payment changes for an order, independently of the order-creation lock.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [JSON.stringify(["payment", orderId])]);
    return work(client, await loadPayment(client, customerId, orderId));
  });
}

function paymentResponse(order: Order, payment: Payment) {
  if (payment.status === "pending" && payment.authorizationUrl && !checkoutUrlSchema.safeParse(payment.authorizationUrl).success) {
    throw new PaymentError(409, "payment_state_conflict");
  }
  return {
    orderId: order.id, reference: payment.reference, status: payment.status, paymentStatus: order.paymentStatus,
    authorizationUrl: payment.status === "pending" ? payment.authorizationUrl : null,
  };
}

function sameReference(session: PaymentSession, reference: string): Payment {
  if (!session.payment || session.payment.reference !== reference) throw new PaymentError(409, "payment_state_conflict");
  return session.payment;
}

function requireUpdated(rowCount: number | null) {
  if (rowCount !== 1) throw new PaymentError(409, "payment_state_conflict");
}

async function initializePayment(pool: PaymentPool, provider: PaystackClient, customerId: string, orderId: string) {
  const reservation = await lockedPayment(pool, customerId, orderId, async (client, { order, payment }) => {
    if (payment) return { order, payment, created: false };
    if (!z.email().safeParse(order.email).success) throw new PaymentError(409, "invalid_customer_email");
    const reference = `RA-PAY-${randomUUID()}`;
    const { rows: [reserved] } = await client.query<Payment>(`
      INSERT INTO public.order_payments (order_id, reference, amount_cents, currency, status)
      VALUES ($1, $2, $3, $4, 'initializing') RETURNING ${paymentFields}
    `, [order.id, reference, order.amountCents, order.currency]);
    if (!reserved) throw new PaymentError(409, "payment_state_conflict");
    return { order, payment: reserved, created: true };
  });

  if (!reservation.created) {
    const { order, payment } = reservation;
    const waiting = payment.status === "initializing" || (payment.status === "pending" && !payment.authorizationUrl);
    return { status: waiting ? 202 : 200, body: paymentResponse(order, payment) };
  }

  // Reserve and commit before contacting Paystack. An uncertain result retains that reference.
  const { order, payment } = reservation;
  const initialized = await provider.initialize({
    email: order.email, amountCents: order.amountCents, currency: "ZAR", reference: payment.reference,
  });
  if (initialized.reference !== payment.reference || !checkoutUrlSchema.safeParse(initialized.authorizationUrl).success) {
    throw new PaymentError(502, "payment_initialization_mismatch");
  }

  return lockedPayment(pool, customerId, orderId, async (client, session) => {
    let reserved = sameReference(session, payment.reference);
    if (reserved.status === "initializing" || reserved.status === "pending") {
      const { rows: [updated] } = await client.query<Payment>(`
        UPDATE public.order_payments SET status = 'pending', authorization_url = $1, updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $2 AND reference = $3 RETURNING ${paymentFields}
      `, [initialized.authorizationUrl, order.id, payment.reference]);
      if (!updated) throw new PaymentError(409, "payment_state_conflict");
      reserved = updated;
    }
    return { status: 201, body: paymentResponse(session.order, reserved) };
  });
}

function verifyIdentity(verification: PaystackVerification, payment: Payment) {
  if (verification.reference !== payment.reference || verification.amountCents !== payment.amountCents ||
    verification.currency !== payment.currency || verification.domain !== "test") {
    throw new PaymentError(502, "payment_verification_mismatch");
  }
}

function unpaidStatus(status: PaystackVerification["status"]): PaymentStatus {
  if (status === "abandoned") return "abandoned";
  if (status === "failed" || status === "reversed") return "failed";
  return "pending";
}

async function verifyPayment(pool: PaymentPool, provider: PaystackClient, customerId: string, orderId: string) {
  const session = await customerTransaction(pool, customerId, true, (client) => loadPayment(client, customerId, orderId));
  if (!session.payment) throw new PaymentError(404, "payment_not_found");
  if (session.payment.status === "verified") return { status: 200, body: paymentResponse(session.order, session.payment) };

  const reference = session.payment.reference;
  const verification = await provider.verify(reference);
  verifyIdentity(verification, session.payment);

  return lockedPayment(pool, customerId, orderId, async (client, current) => {
    const payment = sameReference(current, reference);
    if (payment.status === "verified") return { status: 200, body: paymentResponse(current.order, payment) };
    verifyIdentity(verification, payment);
    if (verification.status !== "success") {
      const status = unpaidStatus(verification.status);
      const { rows: [updated] } = await client.query<Payment>(`
        UPDATE public.order_payments SET status = $1, verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE order_id = $2 AND reference = $3 RETURNING ${paymentFields}
      `, [status, orderId, reference]);
      if (!updated) throw new PaymentError(409, "payment_state_conflict");
      return { status: 200, body: paymentResponse(current.order, updated) };
    }

    if (!verification.paidAt || !z.iso.datetime({ offset: true }).safeParse(verification.paidAt).success ||
      !/^[1-9]\d*$/.test(verification.transactionId)) {
      throw new PaymentError(502, "payment_verification_mismatch");
    }
    const result = await client.query(`
      UPDATE public.order_payments SET status = 'verified', paystack_transaction_id = $1, paid_at = $2,
        verified_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP, authorization_url = NULL
      WHERE order_id = $3 AND reference = $4
    `, [verification.transactionId, verification.paidAt, orderId, reference]);
    requireUpdated(result.rowCount);
    const orderResult = await client.query(`
      UPDATE public.orders SET payment_status = 'paid', updated_at = CURRENT_TIMESTAMP
      WHERE id = $1 AND customer_id = $2 AND payment_status = 'unpaid'
    `, [orderId, customerId]);
    requireUpdated(orderResult.rowCount);
    return { status: 200, body: paymentResponse({ ...current.order, paymentStatus: "paid" },
      { ...payment, status: "verified", authorizationUrl: null }) };
  });
}

export function registerPaymentRoutes(
  app: FastifyInstance, pool: PaymentPool, findUserId: (headers: Headers) => Promise<string | null>,
  provider?: PaystackClient, trustedOrigins: readonly string[] = [],
) {
  async function handle(action: "initialize" | "verify", request: FastifyRequest, reply: FastifyReply) {
    reply.header("Cache-Control", "no-store");
    try {
      const origin = request.headers.origin;
      if (origin && !trustedOrigins.includes(origin)) return reply.code(403).send({ error: "forbidden" });
      const customerId = await findUserId(fromNodeHeaders(request.headers));
      if (!customerId) return reply.code(401).send({ error: "unauthorized" });
      const params = paramsSchema.safeParse(request.params);
      if (!params.success || !emptyObject.safeParse(request.body === undefined ? {} : request.body).success ||
        !emptyObject.safeParse(request.query).success) {
        return reply.code(400).send({ error: "invalid_payment_request" });
      }
      if (!provider) return reply.code(503).send({ error: "payments_unavailable" });
      const result = action === "initialize"
        ? await initializePayment(pool, provider, customerId, params.data.id)
        : await verifyPayment(pool, provider, customerId, params.data.id);
      return reply.code(result.status).send(result.body);
    } catch (error) {
      if (error instanceof PaymentError) return reply.code(error.status).send({ error: error.code });
      if (error instanceof PaystackError) return reply.code(503).send({ error: "payment_provider_unavailable" });
      return reply.code(503).send({ error: "payments_unavailable" });
    }
  }

  app.post("/api/orders/:id/payment/initialize", (request, reply) => handle("initialize", request, reply));
  app.post("/api/orders/:id/payment/verify", (request, reply) => handle("verify", request, reply));
  app.get("/api/payments/paystack/return", (_request, reply) => reply
    .header("Cache-Control", "no-store")
    .type("text/plain")
    .send("Return to Restaurant App to check your payment status."));
}
