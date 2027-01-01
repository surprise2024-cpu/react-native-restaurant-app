import { Platform } from "react-native";
import { z } from "zod";

import { apiOrigin, authClient } from "@/services/better-auth/client";

export const restaurantSchema = z.strictObject({
  name: z.string().trim().min(1, "Enter a restaurant name.").max(100, "Use 100 characters or fewer."),
  address: z.string().trim().min(5, "Enter at least 5 characters.").max(500, "Use 500 characters or fewer."),
  contact_number: z.string().trim().min(7, "Enter at least 7 characters.").max(32, "Use 32 characters or fewer."),
});

export type Restaurant = z.infer<typeof restaurantSchema>;

const restaurantResponse = z.object({ restaurant: restaurantSchema.nullable() });

async function requestRestaurant(signal: AbortSignal, input?: Restaurant) {
  const unavailable = input ? "Could not confirm the restaurant information was saved." : "Could not load restaurant information.";
  let response: Response;

  try {
    const headers = new Headers({ Accept: "application/json" });
    if (input) headers.set("Content-Type", "application/json");
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    response = await fetch(`${apiOrigin}/api/admin/restaurant`, {
      method: input ? "PUT" : "GET",
      headers,
      credentials: Platform.OS === "web" ? "include" : "omit",
      body: input ? JSON.stringify(input) : undefined,
      signal,
    });
  } catch {
    throw new Error(unavailable);
  }

  if (response.status === 401) throw new Error("Sign in to manage restaurant information.");
  if (response.status === 403) throw new Error("Administrator access is required.");
  if (response.status === 400 && input) throw new Error("Check the restaurant details and try again.");
  if (!response.ok) throw new Error(unavailable);

  const result = restaurantResponse.safeParse(await response.json().catch(() => null));
  if (!result.success) throw new Error(unavailable);
  return result.data.restaurant;
}

export function loadRestaurant(signal: AbortSignal) {
  return requestRestaurant(signal);
}

export async function saveRestaurant(input: Restaurant, signal: AbortSignal) {
  const restaurant = await requestRestaurant(signal, input);
  if (!restaurant) throw new Error("Could not confirm the restaurant information was saved.");
  return restaurant;
}
