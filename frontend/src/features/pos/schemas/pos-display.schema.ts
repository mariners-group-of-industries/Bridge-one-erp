import { z } from "zod";

export const displayLinkSchema = z.object({
  counterId: z.guid("Select a counter."),
  /** Also list dine-in orders (normally only pick up and delivery guests wait at the counter). */
  includeDineIn: z.boolean().default(false),
});

export interface DisplayLink {
  token: string;
  /** Relative page path: /display/<token> */
  path: string;
  counterName: string;
  expiresAt: string;
}

export interface DisplayOrder {
  /** What the guest sees: the order number without prefix and leading zeros ("ORD-000123" → "123"). */
  code: string;
  number: string;
  orderType: string;
  /** When the food was marked ready (ready list) or first sent to the kitchen (preparing list). */
  at: string;
}

export interface DisplayBoard {
  counterName: string;
  preparing: DisplayOrder[];
  ready: DisplayOrder[];
  serverTime: string;
}

export const shortCode = (number: string) => {
  const digits = number.replace(/^\D+/, "").replace(/^0+(?=\d)/, "");
  return digits || number;
};
