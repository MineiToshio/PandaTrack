import { describe, expect, it } from "vitest";
import { deriveHasUnpaidBalance } from "../orderState";

describe("deriveHasUnpaidBalance", () => {
  it("returns false when payments sum equals totalCost", () => {
    expect(deriveHasUnpaidBalance(10000, 10000)).toBe(false);
  });

  it("returns true when payments sum is less than totalCost", () => {
    expect(deriveHasUnpaidBalance(10000, 7000)).toBe(true);
  });

  it("returns true when there are no payments", () => {
    expect(deriveHasUnpaidBalance(10000, 0)).toBe(true);
  });

  it("returns true for a COMPLETED order with payments sum below totalCost", () => {
    // Status is irrelevant to this function — caller decides when to check
    expect(deriveHasUnpaidBalance(50000, 30000)).toBe(true);
  });
});
