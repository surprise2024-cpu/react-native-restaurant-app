import { Platform } from "react-native";
import { z } from "zod";
import { deliverySchema, type OrderInput } from "@/schemas/order.schema";
import { apiOrigin, authClient } from "@/services/better-auth/client";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CheckoutError, createOrderRecovery, createPaymentRecovery, DefinitiveOrderFailure } from "./checkout-model";

const cents = z.number().int().nonnegative();
const validDate = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const summary = z.object({
  id: z.uuid(), reference: z.string(), currency: z.literal("ZAR"),
  subtotalCents: cents, deliveryFeeCents: cents, totalCents: cents,
  paymentStatus: z.enum(["unpaid", "paid"]), fulfillmentStatus: z.literal("placed"), createdAt: validDate,
});
const detail = summary.extend({
  delivery: deliverySchema,
  items: z.array(z.object({
    name: z.string(), quantity: z.number().int().positive(),
    basePriceCents: cents, unitPriceCents: cents, lineTotalCents: cents,
    options: z.array(z.object({
      id: z.number().int(), name: z.string(), kind: z.enum(["side", "drink", "extra", "removal"]),
      priceDeltaCents: cents,
    })),
  })),
});

const messages: Record<string, string> = {
  price_changed: "A price changed. Remove the affected meal and add it again from the menu before ordering.",
  menu_unavailable: "A meal or option is no longer available. Review your cart and choose again from the menu.",
  invalid_customizations: "A meal's customization is no longer valid. Choose its options again.",
  invalid_order: "Check your delivery details and cart before trying again.",
  unauthorized: "Your session ended. Sign in again to continue.",
  order_not_found: "This order could not be found.",
  checkout_account_changed: "Your account changed. Sign in again to resume checkout.",
  order_total_too_large: "The order total is too large. Reduce the quantities and try again.",
  request_key_conflict: "This attempt could not be matched. Check your orders before trying again.",
};

const definitiveCodes = new Set(["price_changed", "menu_unavailable", "invalid_customizations", "order_total_too_large"]);

async function requestOrder<T>(path: string, schema: z.ZodType<T>, input?: OrderInput): Promise<T> {
  const fallback = input ? "Order creation could not be confirmed. Try again with the same details."
    : "Could not load your orders. Please try again.";
  let response: Response;
  try {
    const headers = new Headers({ Accept: "application/json" });
    if (input) headers.set("Content-Type", "application/json");
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    response = await fetch(`${apiOrigin}/api/orders${path}`, {
      method: input ? "POST" : "GET", headers,
      body: input ? JSON.stringify(input) : undefined,
      credentials: Platform.OS === "web" ? "include" : "omit",
    });
  } catch {
    throw new CheckoutError(fallback);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const code = data?.error;
    if (input && (response.status === 400 || response.status === 409) && definitiveCodes.has(code)) {
      throw new DefinitiveOrderFailure(messages[code]);
    }
    throw new CheckoutError(typeof code === "string" && Object.hasOwn(messages, code) ? messages[code] : fallback);
  }
  const validated = schema.safeParse(data);
  if (!validated.success) throw new CheckoutError(fallback);
  return validated.data;
}

export const placeOrder = (input: OrderInput) => requestOrder("", summary, input);
const orderList = z.object({ orders: z.array(summary) });
export const loadOrders = () => requestOrder("", orderList);
export const loadOrder = (id: string) => requestOrder(`/${encodeURIComponent(id)}`, detail);

const paymentResponse = z.object({
  orderId: z.uuid(), reference: z.string().min(1),
  status: z.enum(["initializing", "pending", "failed", "abandoned", "verified"]),
  paymentStatus: z.enum(["unpaid", "paid"]), authorizationUrl: z.string().url().nullable(),
}).refine((result) => result.status === "verified" ? result.paymentStatus === "paid" : result.paymentStatus === "unpaid");

async function requestPayment(orderId: string, action: "initialize" | "verify") {
  try {
    const headers = new Headers({ Accept: "application/json" });
    if (Platform.OS !== "web") {
      const cookie = await authClient.getCookie();
      if (cookie) headers.set("Cookie", cookie);
    }
    const response = await fetch(`${apiOrigin}/api/orders/${encodeURIComponent(orderId)}/payment/${action}`, {
      method: "POST", headers, credentials: Platform.OS === "web" ? "include" : "omit",
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new CheckoutError("The payment request could not be confirmed. Check the order status before trying again.");
    const parsed = paymentResponse.safeParse(data);
    if (!parsed.success || parsed.data.orderId !== orderId) {
      throw new CheckoutError("The payment response could not be confirmed. Check the order status before trying again.");
    }
    return parsed.data;
  } catch (error) {
    if (error instanceof CheckoutError) throw error;
    throw new CheckoutError("The payment request could not be confirmed. Check the order status before trying again.");
  }
}

export const initializePayment = (orderId: string) => requestPayment(orderId, "initialize");
export const verifyPayment = (orderId: string) => requestPayment(orderId, "verify");
export async function findPendingOrder(requestKey: string) {
  const { orders } = await requestOrder(`?requestKey=${encodeURIComponent(requestKey)}`, orderList);
  return orders[0] ?? null;
}
export const orderRecovery = createOrderRecovery(AsyncStorage, apiOrigin);
export const paymentRecovery = createPaymentRecovery(AsyncStorage, apiOrigin);
