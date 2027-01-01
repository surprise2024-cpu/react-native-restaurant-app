import { Platform } from "react-native";
import { z } from "zod";

import { deliverySchema } from "@/schemas/order.schema";
import { apiOrigin, authClient } from "@/services/better-auth/client";

const cents = z.number().int().nonnegative();
const orderSummary = z.object({
  id: z.uuid(),
  reference: z.string().min(1),
  currency: z.literal("ZAR"),
  subtotalCents: cents,
  deliveryFeeCents: cents,
  totalCents: cents,
  paymentStatus: z.enum(["unpaid", "paid"]),
  fulfillmentStatus: z.literal("placed"),
  createdAt: z.iso.datetime({ offset: true }).refine((date) => Number.isFinite(Date.parse(date))),
  customer: z.object({
    id: z.string().min(1),
    name: z.string(),
    email: z.email(),
  }),
});

const orderDetail = orderSummary.extend({
  delivery: deliverySchema,
  items: z.array(z.object({
    name: z.string(),
    quantity: z.number().int().min(1).max(99),
    basePriceCents: cents,
    unitPriceCents: cents,
    lineTotalCents: cents,
    options: z.array(z.object({
      id: z.number().int().positive(),
      name: z.string(),
      kind: z.enum(["side", "drink", "extra", "removal"]),
      priceDeltaCents: cents,
    })),
  })),
});

const orderListResponse = z.object({ orders: z.array(orderSummary) });
const orderDetailResponse = z.object({ order: orderDetail });

export type AdminOrderSummary = z.infer<typeof orderSummary>;
export type AdminOrderDetail = z.infer<typeof orderDetail>;

async function requestOrders(path: string, signal: AbortSignal): Promise<unknown> {
  const unavailable = path ? "Could not load the order details." : "Could not load order history.";
  let response: Response;

  try {
    const headers = new Headers({ Accept: "application/json" });
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    response = await fetch(`${apiOrigin}/api/admin/orders${path}`, {
      method: "GET",
      headers,
      credentials: Platform.OS === "web" ? "include" : "omit",
      signal,
    });
  } catch {
    throw new Error(unavailable);
  }

  if (response.status === 401) throw new Error("Sign in to view order history.");
  if (response.status === 403) throw new Error("Administrator access is required.");
  if (response.status === 404 && path) throw new Error("This order no longer exists.");
  if (!response.ok) throw new Error(unavailable);
  return response.json().catch(() => null);
}

export async function loadAdminOrders(signal: AbortSignal) {
  const result = orderListResponse.safeParse(await requestOrders("", signal));
  if (!result.success) throw new Error("Could not load order history.");
  return result.data.orders;
}

export async function loadAdminOrder(id: string, signal: AbortSignal) {
  if (!z.uuid().safeParse(id).success) throw new Error("Invalid order ID.");
  const result = orderDetailResponse.safeParse(await requestOrders(`/${encodeURIComponent(id)}`, signal));
  if (!result.success || result.data.order.id !== id) throw new Error("Could not load the order details.");
  return result.data.order;
}
