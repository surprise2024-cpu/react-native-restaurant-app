import { Platform } from "react-native";
import { z } from "zod";

import { apiOrigin, authClient } from "@/services/better-auth/client";

const maxInteger = 2147483647;
const id = z.number().int().min(1).max(maxInteger);
const category = z.object({ id, slug: z.string(), name: z.string() });
const editable = z.strictObject({
  category_id: id,
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().min(1).max(1000),
  image_url: z.url({ protocol: /^https?$/ }).nullable(),
  price_cents: z.number().int().min(0).max(maxInteger),
  is_available: z.boolean(),
});
export const createFoodSchema = editable.extend({
  slug: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
});
export const updateFoodSchema = editable.partial().refine((item) => Object.keys(item).length > 0);

const savedItem = editable.extend({ id, slug: z.string(), image_url: z.string().nullable() });
const menuSchema = z.object({
  items: z.array(savedItem.extend({ category: category.extend({ is_available: z.boolean() }) })),
  categories: z.array(category),
});
const errorSchema = z.object({ error: z.string() });

export type AdminMenu = z.infer<typeof menuSchema>;
export type AdminFoodItem = AdminMenu["items"][number];
type CreateFood = z.infer<typeof createFoodSchema>;
type UpdateFood = z.infer<typeof updateFoodSchema>;

async function requestMenu(
  signal: AbortSignal,
  method: "GET" | "POST" | "PATCH",
  path = "",
  input?: CreateFood | UpdateFood,
): Promise<unknown> {
  const unavailable = method === "GET"
    ? "Could not load food items."
    : "Could not confirm the save. Check the food list before trying again.";
  let response: Response;

  try {
    const headers = new Headers({ Accept: "application/json" });
    if (input) headers.set("Content-Type", "application/json");
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    response = await fetch(`${apiOrigin}/api/admin/menu/items${path}`, {
      method,
      headers,
      credentials: Platform.OS === "web" ? "include" : "omit",
      body: input ? JSON.stringify(input) : undefined,
      signal,
    });
  } catch {
    throw new Error(unavailable);
  }

  if (response.status === 401) throw new Error("Sign in to manage food items.");
  if (response.status === 403) throw new Error("Administrator access is required.");
  if (response.status === 409) throw new Error("That slug is already in use.");
  if (response.status === 404 && method === "PATCH") throw new Error("This food item no longer exists.");
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 400) {
    const error = errorSchema.safeParse(body);
    if (error.success && error.data.error === "invalid_menu_category") {
      throw new Error("That category is no longer available. Choose another category.");
    }
    throw new Error("Check the food item details and try again.");
  }
  if (!response.ok) throw new Error(unavailable);
  return body;
}

export async function loadAdminMenu(signal: AbortSignal) {
  const result = menuSchema.safeParse(await requestMenu(signal, "GET"));
  if (!result.success) throw new Error("Could not load food items.");
  return result.data;
}

async function saveFood(signal: AbortSignal, method: "POST" | "PATCH", path: string, input: CreateFood | UpdateFood) {
  const result = z.object({ item: savedItem }).safeParse(await requestMenu(signal, method, path, input));
  if (!result.success) throw new Error("Could not confirm the save. Check the food list before trying again.");
}

export function createFood(input: CreateFood, signal: AbortSignal) {
  return saveFood(signal, "POST", "", input);
}

export function updateFood(itemId: number, input: UpdateFood, signal: AbortSignal) {
  return saveFood(signal, "PATCH", `/${itemId}`, input);
}
