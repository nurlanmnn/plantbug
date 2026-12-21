import { subtotal, type Item } from "./cart.js";

export class UnknownCodeError extends Error {}

/**
 * Apply a discount code to a cart.
 * SAVE10 takes 10% off orders of $50 or more. FREESHIP is handled at checkout.
 */
export function applyDiscount(items: Item[], code: string): number {
  const total = subtotal(items);
  if (code === "FREESHIP") return total;
  if (code !== "SAVE10") {
    throw new UnknownCodeError(`Unknown discount code: ${code}`);
  }
  if (total >= 50) {
    return Math.round(total * 0.9 * 100) / 100;
  }
  return total;
}
