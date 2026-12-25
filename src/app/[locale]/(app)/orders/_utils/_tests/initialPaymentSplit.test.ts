import { describe, expect, it } from "vitest";
import { allocateProducts } from "@/lib/orders/productAllocation";
import { planInitialPaymentSplit } from "../initialPaymentSplit";

describe("planInitialPaymentSplit", () => {
  it("splits the advance in proportion to each product's price", () => {
    const plan = planInitialPaymentSplit({
      products: [
        { key: "a", unitPrice: 10000, quantity: 1 },
        { key: "b", unitPrice: 2500, quantity: 2 },
      ],
      advanceMinor: 6000,
      currencyCode: "PEN",
    });
    expect(plan).toEqual({ capacities: [10000, 5000], automatic: [4000, 2000] });
  });

  it("previews exactly what the create transaction stores for a shared advance", () => {
    const products = [
      { key: "a", unitPrice: 3333, quantity: 1 },
      { key: "b", unitPrice: 3333, quantity: 1 },
      { key: "c", unitPrice: 3334, quantity: 1 },
    ];
    const plan = planInitialPaymentSplit({ products, advanceMinor: 1001, currencyCode: "PEN" });
    const written = allocateProducts(
      10000,
      "PEN",
      products.map(({ key, unitPrice, quantity }) => ({ id: key, unitPrice, quantity })),
      [{ id: "0", orderItemId: null, amountMinor: 1001 }],
    ).destinations.map((destination) => destination.amountMinor);
    expect(plan?.automatic).toEqual(written);
    expect(plan?.automatic.reduce((sum, amount) => sum + amount, 0)).toBe(1001);
  });

  it("moves zero-decimal currencies in whole units", () => {
    const plan = planInitialPaymentSplit({
      products: [
        { key: "a", unitPrice: 100000, quantity: 1 },
        { key: "b", unitPrice: 100000, quantity: 1 },
        { key: "c", unitPrice: 100000, quantity: 1 },
      ],
      advanceMinor: 100000,
      currencyCode: "JPY",
    });
    expect(plan?.automatic.every((amount) => amount % 100 === 0)).toBe(true);
    expect(plan?.automatic.reduce((sum, amount) => sum + amount, 0)).toBe(100000);
  });

  it("offers nothing when the products cannot hold the advance", () => {
    expect(
      planInitialPaymentSplit({
        products: [{ key: "a", unitPrice: 1000, quantity: 1 }],
        advanceMinor: 1001,
        currencyCode: "PEN",
      }),
    ).toBeNull();
    expect(planInitialPaymentSplit({ products: [], advanceMinor: 100, currencyCode: "PEN" })).toBeNull();
  });
});
