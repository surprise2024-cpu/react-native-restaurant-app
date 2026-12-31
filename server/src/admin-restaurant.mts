import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { adminTransaction, type SessionUserLookup } from "./admin.mts";

const restaurantSchema = z.strictObject({
  name: z.string().trim().min(1).max(100),
  address: z.string().trim().min(5).max(500),
  contact_number: z.string().trim().min(7).max(32),
});
type Restaurant = z.infer<typeof restaurantSchema>;

export function registerAdminRestaurantRoutes(
  app: FastifyInstance,
  pool: Pick<Pool, "connect">,
  lookupSessionUser: SessionUserLookup,
) {
  const url = "/api/admin/restaurant";

  app.get(url, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, true, async (client) => {
      const { rows } = await client.query<Restaurant>(
        "SELECT name, address, contact_number FROM public.restaurant_information WHERE id = 1",
      );
      return { restaurant: rows[0] ?? null };
    });
    return reply.code(result.status).send(result.body);
  });

  app.put(url, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, false, async (client) => {
      const input = restaurantSchema.safeParse(request.body);
      if (!input.success) return null;

      const { name, address, contact_number } = input.data;
      const { rows } = await client.query<Restaurant>(`
        INSERT INTO public.restaurant_information (name, address, contact_number)
        VALUES ($1, $2, $3)
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name, address = EXCLUDED.address, contact_number = EXCLUDED.contact_number
        RETURNING name, address, contact_number
      `, [name, address, contact_number]);
      return { restaurant: rows[0] };
    });
    if (result.status === 200 && result.body === null) {
      return reply.code(400).send({ error: "invalid_restaurant" });
    }
    return reply.code(result.status).send(result.body);
  });
}
