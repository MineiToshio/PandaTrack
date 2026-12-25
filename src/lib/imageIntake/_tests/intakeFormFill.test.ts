import { describe, expect, it } from "vitest";
import type { ExtractedGroup, ImageIntakeDraft } from "../draftSchema";
import { deriveIntakeFill, formatPhotoAmount, reformatPhotoInput } from "../intakeFormFill";

const read = <T>(value: T) => ({ value, source: "read" as const });

function group(names: string[], overrides: Partial<ExtractedGroup> = {}): ExtractedGroup {
  return {
    sourcePhrase: "tomos",
    reason: "split",
    doubtful: false,
    priceSplit: "explicit-unit",
    products: names.map((name) => ({ name, unitPrice: 1000, suggestedProductTypeKey: null, referenceUrl: null })),
    ...overrides,
  };
}

function draft(overrides: Partial<ImageIntakeDraft> = {}): ImageIntakeDraft {
  return {
    store: { matchedStoreId: null, name: read(" Pop Dealer "), phone: { value: null, source: null }, candidates: [] },
    currency: read("PEN"),
    orderDate: read("2026-07-20"),
    totalCost: read(2000),
    groups: [group(["Tomo 10", "Tomo 2"])],
    payments: [],
    delivery: null,
    warnings: [],
    ...overrides,
  };
}

const derive = (value: ImageIntakeDraft, photoCount = 1) =>
  deriveIntakeFill(value, { photoCount, todayIso: "2026-08-01" });
const payment = (amount: number | null, day: string | null) =>
  ({ amount: { value: amount, source: "read" }, paidAt: { value: day, source: day ? "read" : null } }) as const;

describe("deriveIntakeFill", () => {
  it("keeps the order of one photo and sorts the products of several", () => {
    expect(derive(draft()).items.map(({ name }) => name)).toEqual(["Tomo 10", "Tomo 2"]);
    expect(derive(draft(), 2).items.map(({ name }) => name)).toEqual(["Tomo 2", "Tomo 10"]);
  });

  it("holds the total only when the prices do not say the same", () => {
    expect(derive(draft()).isTotalFixed).toBe(false);
    expect(derive(draft({ totalCost: read(1800) })).isTotalFixed).toBe(true);
    const unpriced = group(["A"]);
    unpriced.products[0].unitPrice = null;
    expect(derive(draft({ groups: [unpriced] })).isTotalFixed).toBe(true);
  });

  it("leaves a product known only by its link without a name, and gives the link", () => {
    const linked = group(["example.com"]);
    linked.products[0].referenceUrl = "https://www.example.com/p/1";
    const fill = derive(draft({ groups: [linked] }));
    expect(fill.items[0].name).toBe("");
    expect(fill.notices).toEqual([
      expect.objectContaining({ kind: "reference", isHostOnly: true, url: "https://www.example.com/p/1" }),
    ]);
  });

  it("carries every doubt of the reading", () => {
    const fill = derive(
      draft({
        groups: [
          group(["A"], { sourcePhrase: "caja", reason: "not-nameable" }),
          group(["B"], { sourcePhrase: "pack", doubtful: true }),
          group(["C", "D"], { sourcePhrase: "del 1 al 2", reason: "open-range" }),
        ],
        warnings: [{ code: "price-split-uneven", detail: "del 1 al 2" }],
      }),
    );
    expect(fill.notices).toEqual([
      { kind: "notNameable", phrase: "caja" },
      { kind: "doubtful", phrase: "pack" },
      { kind: "openRange", phrase: "del 1 al 2" },
      { kind: "evenSplit", phrase: "del 1 al 2", totalMinor: 2000 },
    ]);
  });

  it("marks what was assumed, and drops an impossible day", () => {
    const fill = derive(
      draft({ currency: { value: "PEN", source: "assumed" }, orderDate: { value: "2026-02-30", source: "read" } }),
    );
    expect(fill.currency).toEqual({ code: "PEN", isAssumed: true });
    expect(fill.orderDate).toEqual({ iso: null, isAssumed: true });
  });
});

describe("payments of a reading", () => {
  it("adds up one day, counting a payment without a day as made on the purchase day", () => {
    expect(derive(draft({ payments: [payment(500, null), payment(700, "2026-07-20")] })).paid).toMatchObject({
      kind: "single",
      amountMinor: 1200,
      dateIso: "2026-07-20",
      count: 2,
    });
  });

  it("keeps different days apart", () => {
    expect(derive(draft({ payments: [payment(500, "2026-07-21"), payment(700, "2026-07-25")] })).paid).toEqual({
      kind: "dated",
      payments: [
        { amountMinor: 500, dateIso: "2026-07-21" },
        { amountMinor: 700, dateIso: "2026-07-25" },
      ],
    });
  });

  it.each(["2026-07-19", "2026-08-02", "2026-02-30"])("asks for the day again when one is %s", (day) => {
    expect(derive(draft({ payments: [payment(500, day), payment(700, "2026-07-21")] })).paid).toMatchObject({
      kind: "single",
      dateIso: null,
      isDateInvalid: true,
    });
  });

  it("shows the amounts it cannot add up", () => {
    expect(derive(draft({ payments: [payment(500, null), payment(null, null)] })).paid).toMatchObject({
      amountMinor: null,
      unreadable: "5.00 + ?",
    });
  });
});

it("keeps a fraction the currency does not have visible", () => {
  expect(formatPhotoAmount(18050, "JPY")).toBe("180.50");
  expect(formatPhotoAmount(18000, "JPY")).toBe("180");
  expect(reformatPhotoInput("180.00", "JPY")).toBe("180");
  expect(reformatPhotoInput("18x", "JPY")).toBe("18x");
});
