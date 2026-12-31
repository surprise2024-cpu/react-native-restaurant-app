import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import { adminTransaction, type SessionUserLookup } from "./admin.mts";

const timezone = "Africa/Johannesburg";
type DailyTotals = { date: string; orderCount: string; paidTotalCents: string };

export function registerAdminAnalyticsRoutes(
  app: FastifyInstance,
  pool: Pick<Pool, "connect">,
  lookupSessionUser: SessionUserLookup,
) {
  app.get("/api/admin/analytics", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, true, async (client) => {
      const { rows } = await client.query<DailyTotals>(`
        WITH local_today AS (
          SELECT (CURRENT_TIMESTAMP AT TIME ZONE $1)::date AS today
        ), days AS (
          SELECT today - 6 + day_offset AS day
          FROM local_today CROSS JOIN generate_series(0, 6) AS offsets(day_offset)
        ), totals AS (
          SELECT (o.created_at AT TIME ZONE $1)::date AS day,
            COUNT(*) AS order_count,
            SUM(o.total_cents) FILTER (WHERE o.payment_status = 'paid') AS paid_total_cents
          FROM public.orders o CROSS JOIN local_today
          WHERE o.created_at >= ((today - 6)::timestamp AT TIME ZONE $1)
            AND o.created_at < ((today + 1)::timestamp AT TIME ZONE $1)
          GROUP BY 1
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS date,
          COALESCE(totals.order_count, 0)::text AS "orderCount",
          COALESCE(totals.paid_total_cents, 0)::text AS "paidTotalCents"
        FROM days LEFT JOIN totals ON totals.day = days.day
        ORDER BY days.day ASC
      `, [timezone]);

      const days = rows.map(({ date, orderCount, paidTotalCents }) => {
        const count = Number(orderCount);
        const total = Number(paidTotalCents);
        if (!Number.isSafeInteger(count) || !Number.isSafeInteger(total)) {
          throw new Error("Analytics totals exceed the supported range.");
        }
        return { date, orderCount: count, paidTotalCents: total };
      });
      return { days };
    });
    return reply.code(result.status).send(result.body);
  });
}
