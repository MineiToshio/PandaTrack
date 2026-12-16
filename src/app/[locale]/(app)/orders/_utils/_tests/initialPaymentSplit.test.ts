import { describe, expect, it } from "vitest";
import { allocateProducts } from "@/lib/orders/productAllocation";
import { checkManualSplit, planInitialPaymentSplit, toInitialPaymentLines } from "../initialPaymentSplit";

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

describe("checkManualSplit", () => {
  const capacities = [10000, 5000];

  it("accepts a split that adds up to the advance with no line above its price", () => {
    expect(checkManualSplit({ amounts: [1000, 5000], capacities, advanceMinor: 6000 })).toMatchObject({
      remainingMinor: 0,
      overIndexes: [],
      isValid: true,
    });
  });

  it("reports what is still to place, and what is over", () => {
    expect(checkManualSplit({ amounts: [1000, 2000], capacities, advanceMinor: 6000 })).toMatchObject({
      remainingMinor: 3000,
      isValid: false,
    });
    expect(checkManualSplit({ amounts: [5000, 2000], capacities, advanceMinor: 6000 })).toMatchObject({
      remainingMinor: -1000,
      isValid: false,
    });
  });

  it("names the line typed above its product's price", () => {
    expect(checkManualSplit({ amounts: [500, 5500], capacities, advanceMinor: 6000 })).toMatchObject({
      overIndexes: [1],
      isValid: false,
    });
  });

  it("refuses unreadable amounts", () => {
    expect(checkManualSplit({ amounts: [null, 6000], capacities, advanceMinor: 6000 }).isValid).toBe(false);
  });
});

describe("toInitialPaymentLines", () => {
  it("keys each amount by its 1-based product position and drops empty lines", () => {
    expect(toInitialPaymentLines([0, 2500, null, 3500])).toEqual([
      { position: 2, amountMinor: 2500 },
      { position: 4, amountMinor: 3500 },
    ]);
  });
});
