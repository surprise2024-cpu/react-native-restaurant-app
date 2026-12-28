import type { FastifyInstance } from "fastify";
import type { Pool } from "pg";
import { z } from "zod";

const id = z.string().regex(/^[1-9][0-9]{0,9}$/)
  .transform(Number).pipe(z.number().int().max(2147483647));
const emptyQuery = z.object({}).strict();
const itemQuery = z.object({
  categoryId: id.optional(),
  search: z.string().trim().min(1).max(100).optional(),
}).strict();
const itemParams = z.object({ id }).strict();

const itemFields = `
  i.id, i.slug, i.name, i.description, i.image_url AS "imageUrl",
  i.price_cents AS "priceCents",
  jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name) AS category
`;
const availableItems = `
  FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
  WHERE i.is_available AND c.is_available
`;

export function registerMenuRoutes(app: FastifyInstance, pool: Pick<Pool, "query">) {
  app.get("/api/menu/categories", async (request, reply) => {
    if (!emptyQuery.safeParse(request.query).success) {
      return reply.code(400).send({ error: "invalid_menu_query" });
    }
    try {
      const { rows } = await pool.query(`
        SELECT id, slug, name, sort_order AS "sortOrder"
        FROM public.menu_categories WHERE is_available
        ORDER BY sort_order, id
      `);
      return { categories: rows };
    } catch {
      return reply.code(503).send({ error: "menu_unavailable" });
    }
  });

  app.get("/api/menu/items", async (request, reply) => {
    const query = itemQuery.safeParse(request.query);
    if (!query.success) return reply.code(400).send({ error: "invalid_menu_query" });

    try {
      const { rows } = await pool.query(`
        SELECT ${itemFields}
        ${availableItems}
          AND ($1::integer IS NULL OR i.category_id = $1)
          AND ($2::text IS NULL OR strpos(lower(i.name), lower($2)) > 0)
        ORDER BY c.sort_order, c.id, lower(i.name), i.id
      `, [query.data.categoryId ?? null, query.data.search ?? null]);
      return { items: rows };
    } catch {
      return reply.code(503).send({ error: "menu_unavailable" });
    }
  });

  app.get("/api/menu/items/:id", async (request, reply) => {
    const params = itemParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "invalid_menu_item_id" });
    if (!emptyQuery.safeParse(request.query).success) {
      return reply.code(400).send({ error: "invalid_menu_query" });
    }
    try {
      const { rows } = await pool.query(`
        SELECT ${itemFields}, COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', g.id, 'name', g.name, 'kind', g.kind,
            'minSelections', g.min_selections, 'maxSelections', g.max_selections,
            'options', COALESCE((
              SELECT jsonb_agg(jsonb_build_object(
                'id', o.id, 'name', o.name, 'priceDeltaCents', o.price_delta_cents
              ) ORDER BY o.sort_order, o.id)
              FROM public.menu_options o
              WHERE o.option_group_id = g.id AND o.is_available
            ), '[]'::jsonb)
          ) ORDER BY g.sort_order, g.id)
          FROM public.menu_option_groups g
          WHERE g.menu_item_id = i.id AND g.is_available
        ), '[]'::jsonb) AS "optionGroups"
        ${availableItems} AND i.id = $1
      `, [params.data.id]);
      return rows[0] ?? reply.code(404).send({ error: "menu_item_not_found" });
    } catch {
      return reply.code(503).send({ error: "menu_unavailable" });
    }
  });
}
