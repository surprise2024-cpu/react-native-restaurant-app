import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import type { OrderDetail, OrderSummary } from "../../src/schemas/order.schema.ts";
import { adminTransaction, type SessionUserLookup } from "./admin.mts";

type AdminOrderSummary = OrderSummary & {
  customer: { id: string; name: string; email: string };
};
type AdminOrderHeader = AdminOrderSummary & Pick<OrderDetail, "delivery">;

const orderParams = z.strictObject({ id: z.uuid() });
const orderFields = `
  o.id, o.reference, o.currency, o.subtotal_cents AS "subtotalCents",
  o.delivery_fee_cents AS "deliveryFeeCents", o.total_cents AS "totalCents",
  o.payment_status AS "paymentStatus", o.fulfillment_status AS "fulfillmentStatus",
  o.created_at AS "createdAt",
  jsonb_build_object('id', u.id, 'name', u.name, 'email', u.email) AS customer
`;

export function registerAdminOrderRoutes(
  app: FastifyInstance,
  pool: Pick<Pool, "connect">,
  lookupSessionUser: SessionUserLookup,
) {
  app.get("/api/admin/orders", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, true, async (client) => {
      const { rows } = await client.query<AdminOrderSummary>(`
        SELECT ${orderFields}
        FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
        ORDER BY o.created_at DESC, o.id DESC
      `);
      return { orders: rows };
    });
    return reply.code(result.status).send(result.body);
  });

  app.get("/api/admin/orders/:id", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, true, async (client) => {
      const params = orderParams.safeParse(request.params);
      if (!params.success) return { status: 400, body: { error: "invalid_order_id" } };

      const { rows: [order] } = await client.query<AdminOrderHeader>(`
        SELECT ${orderFields}, o.delivery
        FROM public.orders o JOIN public."user" u ON u.id = o.customer_id
        WHERE o.id = $1
      `, [params.data.id]);
      if (!order) return { status: 404, body: { error: "order_not_found" } };

      const { rows: items } = await client.query<OrderDetail["items"][number]>(`
        SELECT name, quantity, base_price_cents AS "basePriceCents", options,
          unit_price_cents AS "unitPriceCents", line_total_cents AS "lineTotalCents"
        FROM public.order_items WHERE order_id = $1 ORDER BY id
      `, [order.id]);
      return { status: 200, body: { order: { ...order, items } } };
    });
    if (result.status === 200) return reply.code(result.body.status).send(result.body.body);
    return reply.code(result.status).send(result.body);
  });
}
