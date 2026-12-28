import type { PoolClient } from "pg";
import type { OrderDetail, OrderInput } from "../../src/schemas/order.schema.ts";

type CatalogItem = {
  id: number;
  name: string;
  priceCents: number;
  groups: {
    kind: string;
    minimum: number;
    maximum: number;
    available: boolean;
    options: { id: number; name: string; priceDeltaCents: number; available: boolean }[];
  }[];
};

export class OrderError extends Error {
  readonly status: 400 | 404 | 409;
  readonly code: string;

  constructor(status: 400 | 404 | 409, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export async function priceOrder(client: PoolClient, items: OrderInput["items"]) {
  const { rows } = await client.query<CatalogItem>(`
    SELECT i.id, i.name, i.price_cents AS "priceCents", COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'kind', g.kind, 'minimum', g.min_selections, 'maximum', g.max_selections,
        'available', g.is_available, 'options', COALESCE((
          SELECT jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name,
            'priceDeltaCents', o.price_delta_cents, 'available', o.is_available))
          FROM public.menu_options o WHERE o.option_group_id = g.id
        ), '[]'::jsonb)
      )) FROM public.menu_option_groups g WHERE g.menu_item_id = i.id
    ), '[]'::jsonb) AS groups
    FROM public.menu_items i JOIN public.menu_categories c ON c.id = i.category_id
    WHERE i.id = ANY($1::integer[]) AND i.is_available AND c.is_available
  `, [items.map((item) => item.itemId)]);

  const catalog = new Map(rows.map((item) => [item.id, item]));
  const lines = items.map((line) => {
    const item = catalog.get(line.itemId);
    if (!item) throw new OrderError(409, "menu_unavailable");
    const remaining = new Set(line.optionIds);
    if (remaining.size !== line.optionIds.length) throw new OrderError(400, "invalid_customizations");

    const options: OrderDetail["items"][number]["options"] = [];
    for (const group of item.groups) {
      const selected = group.options.filter((option) => remaining.has(option.id));
      if (!group.available) {
        if (group.minimum > 0 || selected.length > 0) {
          throw new OrderError(409, "menu_unavailable");
        }
        continue;
      }
      if (selected.some((option) => !option.available)) {
        throw new OrderError(409, "menu_unavailable");
      }
      if (selected.length < group.minimum || selected.length > group.maximum) {
        throw new OrderError(400, "invalid_customizations");
      }
      for (const option of selected) {
        remaining.delete(option.id);
        options.push({
          id: option.id, name: option.name, kind: group.kind,
          priceDeltaCents: group.kind === "removal" ? 0 : option.priceDeltaCents,
        });
      }
    }
    if (remaining.size) throw new OrderError(400, "invalid_customizations");
    const unitPriceCents = item.priceCents + options.reduce((sum, option) => sum + option.priceDeltaCents, 0);
    if (unitPriceCents !== line.expectedUnitCents) throw new OrderError(409, "price_changed");
    return {
      itemId: item.id, name: item.name, quantity: line.quantity, basePriceCents: item.priceCents,
      options, unitPriceCents, lineTotalCents: unitPriceCents * line.quantity,
    };
  });
  const subtotalCents = lines.reduce((total, line) => total + line.lineTotalCents, 0);
  if (subtotalCents > 2147483647) throw new OrderError(400, "order_total_too_large");
  return { lines, subtotalCents };
}
