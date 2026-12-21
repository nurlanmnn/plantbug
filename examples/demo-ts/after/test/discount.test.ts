import { describe, expect, it } from "vitest";
import { applyDiscount } from "../src/discount.js";

describe("applyDiscount", () => {
  it("takes 10% off with SAVE10", () => {
    expect(applyDiscount([{ price: 40, quantity: 3 }], "SAVE10")).toBe(108);
  });

  it("leaves small orders alone", () => {
    expect(applyDiscount([{ price: 10, quantity: 2 }], "SAVE10")).toBe(20);
  });
});
