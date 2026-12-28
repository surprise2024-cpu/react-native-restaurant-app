import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";

import { z } from "zod";

const fields = '"firstName", surname, email, "contactNumber", "deliveryAddress"';
const profileUpdateSchema = z.strictObject({
  firstName: z.string().trim().min(2).max(100),
  surname: z.string().trim().min(2).max(100),
  contactNumber: z.string().trim().min(7).max(32),
  deliveryAddress: z.string().trim().min(5).max(500),
});

export function registerProfileRoutes(
  app: FastifyInstance,
  pool: Pick<Pool, "query">,
  findUserId: (headers: Headers) => Promise<string | null>,
) {
  app.route({
    method: ["GET", "PATCH"],
    url: "/api/profile",
    async handler(request, reply) {
      reply.header("Cache-Control", "no-store");
      try {
        const userId = await findUserId(fromNodeHeaders(request.headers));
        if (!userId) return reply.code(401).send({ error: "unauthorized" });
        if (Object.keys(request.query as object).length) {
          return reply.code(400).send({ error: "invalid_profile" });
        }

        if (request.method === "GET") {
          const result = await pool.query(
            `SELECT ${fields} FROM public."user" WHERE id = $1`, [userId],
          );
          return result.rows[0] ?? reply.code(404).send({ error: "profile_not_found" });
        }

        const input = profileUpdateSchema.safeParse(request.body);
        if (!input.success) return reply.code(400).send({ error: "invalid_profile" });

        const { firstName, surname, contactNumber, deliveryAddress } = input.data;
        const result = await pool.query(
          `UPDATE public."user"
           SET "firstName" = $1, surname = $2, "contactNumber" = $3, "deliveryAddress" = $4,
               name = $5, "updatedAt" = CURRENT_TIMESTAMP
           WHERE id = $6 RETURNING ${fields}`,
          [firstName, surname, contactNumber, deliveryAddress, `${firstName} ${surname}`, userId],
        );
        return result.rows[0] ?? reply.code(404).send({ error: "profile_not_found" });
      } catch {
        return reply.code(503).send({ error: "profile_unavailable" });
      }
    },
  });
}
