import { Platform } from "react-native";
import { z } from "zod";

import { apiOrigin, authClient } from "@/services/better-auth/client";

const dayMs = 24 * 60 * 60 * 1000;
const unavailable = "Analytics is temporarily unavailable. Please try again.";
const analyticsSchema = z.object({
  days: z.array(z.object({
    date: z.iso.date(),
    orderCount: z.number().int().nonnegative(),
    paidTotalCents: z.number().int().nonnegative(),
  })).length(7).refine((days) =>
    // Use UTC midnight to compare date labels without shifting them to device time.
    days.slice(1).every(({ date }, index) => Date.parse(date) - Date.parse(days[index].date) === dayMs),
  ),
});

export async function loadAdminAnalytics() {
  let response: Response;
  try {
    const headers = new Headers({ Accept: "application/json" });
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    response = await fetch(`${apiOrigin}/api/admin/analytics`, {
      method: "GET",
      headers,
      credentials: Platform.OS === "web" ? "include" : "omit",
    });
  } catch {
    throw new Error(unavailable);
  }

  if (response.status === 401) throw new Error("Sign in to view analytics.");
  if (response.status === 403) throw new Error("Administrator access is required to view analytics.");
  if (!response.ok) throw new Error(unavailable);

  const data: unknown = await response.json().catch(() => null);
  const validated = analyticsSchema.safeParse(data);
  if (!validated.success) throw new Error(unavailable);
  return validated.data;
}
