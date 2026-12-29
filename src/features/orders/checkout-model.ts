import { orderInputSchema, type DeliveryDetails, type OrderInput } from "../../schemas/order.schema";
import type { CartLine } from "../cart/cart.slice";
import type { CustomerProfile } from "../auth/profile.service";

export function prefillDelivery(profile: CustomerProfile): DeliveryDetails {
  return {
    firstName: profile.firstName ?? "",
    surname: profile.surname ?? "",
    email: profile.email,
    contactNumber: profile.contactNumber ?? "",
    deliveryAddress: profile.deliveryAddress ?? "",
  };
}

export function checkoutItems(lines: CartLine[]): OrderInput["items"] {
  return lines.map((line) => ({
    itemId: line.itemId, quantity: line.quantity, expectedUnitCents: line.unitPriceCents,
    optionIds: line.options.map((option) => option.id).sort((a, b) => a - b),
  }));
}

export function prepareOrderRequest(customerId: string, delivery: DeliveryDetails, lines: CartLine[]): OrderInput {
  return {
    expectedCustomerId: customerId, delivery, items: checkoutItems(lines),
    requestKey: `${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`,
  };
}

export class CheckoutError extends Error {}
export class DefinitiveOrderFailure extends CheckoutError {}
export const unreadableCheckout = new CheckoutError("The saved checkout could not be read.");

export type PaymentVerification = { status: string; paymentStatus: string };
export type PaymentOutcome = "paid" | "failed" | "cancelled" | "pending" | "unknown";

export function paymentOutcome(result: PaymentVerification, browserCancelled = false): PaymentOutcome {
  if (result.paymentStatus === "paid") return "paid";
  if (result.status === "failed") return "failed";
  if (result.status === "abandoned") return "cancelled";
  if (browserCancelled) return "cancelled";
  return "pending";
}

export async function runPaymentHandoff<T extends PaymentVerification & { authorizationUrl: string | null; status: string }>(
  orderId: string,
  actions: {
    initialize: (id: string) => Promise<T>;
    openCheckout: (url: string) => Promise<boolean>;
    verify: (id: string) => Promise<PaymentVerification>;
  },
): Promise<PaymentOutcome> {
  let payment: T;
  try { payment = await actions.initialize(orderId); } catch { return "unknown"; }
  if (payment.paymentStatus === "paid") return "paid";
  if (payment.status === "failed") return "failed";
  if (payment.status === "abandoned") return "cancelled";
  if (!payment.authorizationUrl || payment.status !== "pending") return "pending";

  let browserCancelled: boolean;
  try { browserCancelled = await actions.openCheckout(payment.authorizationUrl); } catch { return "unknown"; }
  try { return paymentOutcome(await actions.verify(orderId), browserCancelled); } catch { return "unknown"; }
}

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

export function createOrderRecovery(storage: Storage, namespace: string) {
  const active = new Set<string>();
  const keyFor = (account: string) => `pending-order:${encodeURIComponent(namespace)}:${encodeURIComponent(account)}`;
  async function load(account: string) {
    const raw = await storage.getItem(keyFor(account));
    if (raw === null) return null;
    try {
      const input = orderInputSchema.parse(JSON.parse(raw));
      if (input.expectedCustomerId === account) return input;
    } catch {
      throw unreadableCheckout;
    }
    throw unreadableCheckout;
  }

  async function run<T>(account: string, work: () => Promise<T>) {
    if (active.has(account)) throw new CheckoutError("An order check is already in progress.");
    active.add(account);
    try { return await work(); } finally { active.delete(account); }
  }

  return {
    load,
    resetUnreadable(account: string) {
      return run(account, async () => {
        try {
          await load(account);
        } catch (error) {
          if (error !== unreadableCheckout) throw error;
          await storage.removeItem(keyFor(account));
          return;
        }
        throw new CheckoutError("Only unreadable saved checkouts can be reset.");
      });
    },
    submit<T>(account: string, candidate: OrderInput | null, send: (input: OrderInput) => Promise<T>) {
      return run(account, async () => {
        const saved = await load(account);
        if (saved && candidate) throw new CheckoutError("Resolve the pending order before placing another.");
        const input = saved ?? orderInputSchema.parse(candidate);
        if (input.expectedCustomerId !== account) throw new CheckoutError("Checkout account changed.");
        if (!saved) await storage.setItem(keyFor(account), JSON.stringify(input));
        let result: T;
        try {
          result = await send(input);
        } catch (error) {
          if (error instanceof DefinitiveOrderFailure) await storage.removeItem(keyFor(account));
          throw error;
        }
        await storage.removeItem(keyFor(account));
        return { result, input };
      });
    },
    check<T>(account: string, find: (requestKey: string) => Promise<T | null>) {
      return run(account, async () => {
        const input = await load(account);
        if (!input) return null;
        const result = await find(input.requestKey);
        if (result === null) return null;
        await storage.removeItem(keyFor(account));
        return { result, input };
      });
    },
  };
}

export function createPaymentRecovery(storage: Storage, namespace: string) {
  const keyFor = (account: string) => `pending-payment:${encodeURIComponent(namespace)}:${encodeURIComponent(account)}`;
  return {
    async load(account: string) {
      const orderId = await storage.getItem(keyFor(account));
      return orderId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)
        ? orderId : null;
    },
    save(account: string, orderId: string) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(orderId)) {
        throw new CheckoutError("The order could not be saved for payment recovery.");
      }
      return storage.setItem(keyFor(account), orderId);
    },
    clear(account: string) {
      return storage.removeItem(keyFor(account));
    },
  };
}
