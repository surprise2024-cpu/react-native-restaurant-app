import { apiOrigin } from "@/services/better-auth/client";
import { z } from "zod";

const id = z.int().positive();
const nonnegative = z.int().nonnegative();
const text = z.string().trim().min(1);
const category = z.object({ id, slug: text, name: text });
const item = z.object({
  id, slug: text, name: text, description: text, imageUrl: z.string().nullable(),
  priceCents: nonnegative, category,
});
const option = z.object({ id, name: text, priceDeltaCents: nonnegative });
const group = z.object({
  id, name: text, kind: z.enum(["side", "drink", "extra", "removal"]),
  minSelections: nonnegative, maxSelections: z.int().positive(), options: z.array(option),
}).refine((value) => value.minSelections <= value.maxSelections);
const detail = item.extend({ optionGroups: z.array(group) });

export class MenuResponseError extends Error {}

async function getMenu<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal, isDetail = false): Promise<T> {
  const response = await fetch(`${apiOrigin}/api/menu${path}`, { signal });
  if (isDetail && response.status === 404) throw new MenuResponseError("This meal is no longer available.");
  if (!response.ok) throw new Error("The menu could not be loaded.");
  const body: unknown = await response.json().catch(() => null);
  const result = schema.safeParse(body);
  if (!result.success) throw new MenuResponseError("The server returned invalid menu data.");
  return result.data;
}

export function loadCategories(signal: AbortSignal) {
  return getMenu("/categories", z.object({ categories: z.array(category) }), signal);
}

export function loadItems(categoryId: number | null, search: string, signal: AbortSignal) {
  const query = new URLSearchParams();
  if (categoryId !== null) query.set("categoryId", String(categoryId));
  if (search.trim()) query.set("search", search.trim());
  const params = query.toString();
  return getMenu(params ? `/items?${params}` : "/items", z.object({ items: z.array(item) }), signal);
}

export function loadMeal(id: string, signal: AbortSignal) {
  return getMenu(`/items/${encodeURIComponent(id)}`, detail, signal, true);
}
