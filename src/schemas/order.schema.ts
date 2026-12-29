import { z } from "zod";

export const deliverySchema = z.object({
  firstName: z.string().trim().min(2, "Enter your first name.").max(100),
  surname: z.string().trim().min(2, "Enter your surname.").max(100),
  email: z.string().trim().email("Enter a valid email address.").max(254),
  contactNumber: z.string().trim().min(7, "Enter at least 7 characters.").max(32),
  deliveryAddress: z.string().trim().min(5, "Enter a delivery address.").max(500),
}).strict();
export type DeliveryDetails = z.infer<typeof deliverySchema>;

const catalogId = z.number().int().min(1).max(2147483647);
export const orderRequestKey = z.string().min(16).max(80).regex(/^[a-zA-Z0-9-]+$/);
export const orderInputSchema = z.object({
  requestKey: orderRequestKey,
  expectedCustomerId: z.string().min(1).max(255),
  delivery: deliverySchema,
  items: z.array(z.object({
    itemId: catalogId,
    optionIds: z.array(catalogId).max(100),
    quantity: z.number().int().min(1).max(99),
    expectedUnitCents: z.number().int().min(0).max(2147483647),
  }).strict()).min(1).max(100),
}).strict();
export type OrderInput = z.infer<typeof orderInputSchema>;

export type OrderSummary = {
  id: string; reference: string; currency: "ZAR"; subtotalCents: number;
  deliveryFeeCents: number; totalCents: number; paymentStatus: "unpaid" | "paid";
  fulfillmentStatus: "placed"; createdAt: string;
};
export type OrderDetail = OrderSummary & {
  delivery: DeliveryDetails;
  items: {
    name: string; quantity: number; basePriceCents: number; unitPriceCents: number;
    lineTotalCents: number;
    options: {
      id: number; name: string; kind: "side" | "drink" | "extra" | "removal"; priceDeltaCents: number;
    }[];
  }[];
};
