import { createHash, randomUUID } from "node:crypto";
import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool, PoolClient } from "pg";
import { z } from "zod";

import { orderInputSchema, orderRequestKey, type OrderDetail, type OrderInput, type OrderSummary } from "../../src/schemas/order.schema.ts";
import { OrderError, priceOrder } from "./order-pricing.mts";

const summaryFields = `
  id, reference, currency, subtotal_cents AS "subtotalCents",
  delivery_fee_cents AS "deliveryFeeCents", total_cents AS "totalCents",
  payment_status AS "paymentStatus", fulfillment_status AS "fulfillmentStatus", created_at AS "createdAt"
`;

export async function customerTransaction<T>(
  pool: Pick<Pool, "connect">, customerId: string, readOnly: boolean,
  work: (client: PoolClient) => Promise<T>,
) {
  const client = await pool.connect();
  let discard = false;
  try {
    await client.query(readOnly ? "BEGIN READ ONLY" : "BEGIN");
    await client.query("SELECT set_config('restaurant.customer_id', $1, true)", [customerId]);
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { discard = true; }
    throw error;
  } finally {
    client.release(discard);
  }
}

async function createOrder(client: PoolClient, customerId: string, input: OrderInput) {
  const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  // Serialize retries of the same request, including requests arriving together.
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
    [JSON.stringify([customerId, input.requestKey])]);
  const { rows: [existing] } = await client.query<OrderSummary & { requestHash: string }>(`
    SELECT ${summaryFields}, request_hash AS "requestHash" FROM public.orders
    WHERE customer_id = $1 AND request_key = $2
  `, [customerId, input.requestKey]);
  if (existing) {
    if (existing.requestHash !== hash) throw new OrderError(409, "request_key_conflict");
    const { requestHash: _requestHash, ...order } = existing;
    return { order, created: false };
  }

  const { lines, subtotalCents } = await priceOrder(client, input.items);
  const id = randomUUID();
  const { rows: [order] } = await client.query<OrderSummary>(`
    INSERT INTO public.orders
      (id, reference, customer_id, request_key, request_hash, delivery, subtotal_cents, total_cents)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7)
    RETURNING ${summaryFields}
  `, [id, `RA-${id}`, customerId, input.requestKey, hash, JSON.stringify(input.delivery), subtotalCents]);
  for (const line of lines) {
    await client.query(`
      INSERT INTO public.order_items
        (order_id, menu_item_id, name, base_price_cents, quantity, options, unit_price_cents, line_total_cents)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
    `, [id, line.itemId, line.name, line.basePriceCents, line.quantity, JSON.stringify(line.options),
      line.unitPriceCents, line.lineTotalCents]);
  }
  return { order, created: true };
}

export function registerOrderRoutes(
  app: FastifyInstance, pool: Pick<Pool, "connect">,
  findUserId: (headers: Headers) => Promise<string | null>,
) {
  app.route({
    method: ["GET", "POST"], url: "/api/orders",
    async handler(request, reply) {
      reply.header("Cache-Control", "no-store");
      try {
        const customerId = await findUserId(fromNodeHeaders(request.headers));
        if (!customerId) return reply.code(401).send({ error: "unauthorized" });
        if (request.method === "GET") {
          const query = z.object({ requestKey: orderRequestKey.optional() }).strict().safeParse(request.query);
          if (!query.success) return reply.code(400).send({ error: "invalid_order_query" });
          const orders = await customerTransaction(pool, customerId, true, async (client) => (
            await client.query<OrderSummary>(`
              SELECT ${summaryFields} FROM public.orders WHERE customer_id = $1
                AND ($2::text IS NULL OR request_key = $2)
              ORDER BY created_at DESC, id DESC
            `, [customerId, query.data.requestKey ?? null])
          ).rows);
          return { orders };
        }
        const input = orderInputSchema.safeParse(request.body);
        if (!input.success) return reply.code(400).send({ error: "invalid_order" });
        if (input.data.expectedCustomerId !== customerId) {
          return reply.code(403).send({ error: "checkout_account_changed" });
        }
        const result = await customerTransaction(pool, customerId, false, (client) =>
          createOrder(client, customerId, input.data));
        return reply.code(result.created ? 201 : 200).send(result.order);
      } catch (error) {
        if (error instanceof OrderError) return reply.code(error.status).send({ error: error.code });
        return reply.code(503).send({ error: "orders_unavailable" });
      }
    },
  });

  app.get("/api/orders/:id", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    try {
      const customerId = await findUserId(fromNodeHeaders(request.headers));
      if (!customerId) return reply.code(401).send({ error: "unauthorized" });
      const params = z.object({ id: z.uuid() }).safeParse(request.params);
      if (!params.success) return reply.code(400).send({ error: "invalid_order_id" });
      const order = await customerTransaction(pool, customerId, true, async (client) => {
        const { rows: [header] } = await client.query<Omit<OrderDetail, "items">>(`
          SELECT ${summaryFields}, delivery FROM public.orders WHERE id = $1 AND customer_id = $2
        `, [params.data.id, customerId]);
        if (!header) throw new OrderError(404, "order_not_found");
        const { rows: items } = await client.query<OrderDetail["items"][number]>(`
          SELECT name, quantity, base_price_cents AS "basePriceCents", options,
            unit_price_cents AS "unitPriceCents", line_total_cents AS "lineTotalCents"
          FROM public.order_items WHERE order_id = $1 ORDER BY id
        `, [header.id]);
        return { ...header, items };
      });
      return order;
    } catch (error) {
      if (error instanceof OrderError) return reply.code(error.status).send({ error: error.code });
      return reply.code(503).send({ error: "orders_unavailable" });
    }
  });
}
