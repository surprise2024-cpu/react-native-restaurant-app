import { fromNodeHeaders } from "better-auth/node";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

import { adminTransaction, type SessionUserLookup } from "./admin.mts";

const maxInteger = 2147483647;
const id = z.number().int().min(1).max(maxInteger);
const itemParams = z.strictObject({
  id: z.string().regex(/^[1-9][0-9]{0,9}$/).transform(Number).pipe(id),
});
const editableItem = z.strictObject({
  category_id: id,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1000),
  image_url: z.url({ protocol: /^https?$/ }).nullable(),
  price_cents: z.number().int().min(0).max(maxInteger),
  is_available: z.boolean(),
});
const newItem = editableItem.extend({ slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/) });
const itemUpdate = editableItem.partial().refine((item) => Object.keys(item).length > 0);
const itemColumns = "id, category_id, slug, name, description, image_url, price_cents, is_available";

function menuWriteError(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error) || !("constraint" in error)) return;
  if (error.code === "23505" && error.constraint === "menu_items_slug_key") {
    return { status: 409, body: { error: "duplicate_menu_slug" } };
  }
  if (error.code === "23503" && error.constraint === "menu_items_category_id_fkey") {
    return { status: 400, body: { error: "invalid_menu_category" } };
  }
}

export function registerAdminMenuRoutes(
  app: FastifyInstance,
  pool: Pick<Pool, "connect">,
  lookupSessionUser: SessionUserLookup,
) {
  const url = "/api/admin/menu/items";

  app.get(url, async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, true, async (client) => {
      const items = await client.query(`
        SELECT i.id, i.category_id, i.slug, i.name, i.description, i.image_url, i.price_cents, i.is_available,
        jsonb_build_object(
          'id', c.id, 'slug', c.slug, 'name', c.name, 'is_available', c.is_available
        ) AS category
        FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
        ORDER BY c.sort_order, c.id, lower(i.name), i.id
      `);
      const categories = await client.query(`
        SELECT id, slug, name FROM public.menu_categories
        WHERE is_available ORDER BY sort_order, id
      `);
      return { items: items.rows, categories: categories.rows };
    });
    return reply.code(result.status).send(result.body);
  });

  async function saveItem(request: FastifyRequest, reply: FastifyReply) {
    reply.header("Cache-Control", "no-store");
    let writeError: ReturnType<typeof menuWriteError>;
    const result = await adminTransaction(pool, fromNodeHeaders(request.headers), lookupSessionUser, false, async (client) => {
      try {
        if (request.method === "POST") {
          const input = newItem.safeParse(request.body);
          if (!input.success) return { status: 400, body: { error: "invalid_menu_item" } };
          const item = input.data;
          const { rows } = await client.query(`
            INSERT INTO public.menu_items (category_id, slug, name, description, image_url, price_cents, is_available)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            RETURNING ${itemColumns}
          `, [item.category_id, item.slug, item.name, item.description, item.image_url, item.price_cents, item.is_available]);
          return { status: 201, body: { item: rows[0] } };
        }

        const params = itemParams.safeParse(request.params);
        const input = itemUpdate.safeParse(request.body);
        if (!params.success || !input.success) return { status: 400, body: { error: "invalid_menu_item" } };
        const item = input.data;
        const { rows } = await client.query(`
          UPDATE public.menu_items SET
            category_id = COALESCE($2, category_id),
            name = COALESCE($3, name),
            description = COALESCE($4, description),
            image_url = CASE WHEN $5::boolean THEN $6 ELSE image_url END,
            price_cents = COALESCE($7, price_cents),
            is_available = COALESCE($8, is_available)
          WHERE id = $1
          RETURNING ${itemColumns}
        `, [params.data.id, item.category_id ?? null, item.name ?? null, item.description ?? null,
          item.image_url !== undefined, item.image_url ?? null, item.price_cents ?? null, item.is_available ?? null]);
        if (!rows[0]) return { status: 404, body: { error: "menu_item_not_found" } };
        return { status: 200, body: { item: rows[0] } };
      } catch (error) {
        writeError = menuWriteError(error);
        throw error;
      }
    });
    if (result.status === 200) return reply.code(result.body.status).send(result.body.body);
    if (result.status === 503 && writeError) return reply.code(writeError.status).send(writeError.body);
    return reply.code(result.status).send(result.body);
  }

  app.post(url, saveItem);
  app.patch(`${url}/:id`, saveItem);
}
