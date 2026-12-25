import { describe, expect, it } from "vitest";
import type { PayableProduct, PayableStore } from "@/lib/orders/payProducts.types";
import { MAX_PAYMENT_AMOUNT } from "@/lib/orders/orderValidation";
import { payProductsSchema } from "@/lib/orders/payProductsValidation";
import {
  buildPaymentInput,
  createPayDraft,
  draftFromReceipt,
  dropProducts,
  evaluateDraft,
  filterProducts,
  getUnassignedNotices,
  groupSections,
  hasUnsavedWork,
  listSkipped,
  MAX_PAYMENT_LINES,
  needsSearch,
  parseLineAmount,
  type PayProductsDraft,
  preselectProducts,
  reconcileDraft,
  setDraftAmount,
  setDraftDate,
  toggleDraftProduct,
} from "../payProductsDraft";

const TODAY = "2026-12-23";
const KEY = "7b0f0c1e-3a52-4a53-9a57-0d8f8f0b7a11";

function product(id: string, overrides: Partial<PayableProduct> = {}): PayableProduct {
  const balanceMinor = overrides.balanceMinor ?? 10000;
  return {
    id,
    name: `Product ${id}`,
    quantity: 1,
    currencyCode: "PEN",
    lineTotalMinor: balanceMinor,
    paidMinor: 0,
    balanceMinor,
    isEstimated: false,
    canEditPrice: true,
    isReceived: false,
    deliveryState: "open",
    purchaseDate: new Date("2026-08-01T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    ...overrides,
  };
}

function storeOf(products: PayableProduct[], currencies: PayableStore["currencies"] = []): PayableStore {
  return { store: { id: "s1", name: "Store" }, today: TODAY, currencies, products };
}

/** Deterministic, so a failure can be replayed from its seed. */
function randomFrom(seed: number) {
  let state = seed;
  return (max: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state % max;
  };
}

describe("ticking a product", () => {
  const products = [product("a", { balanceMinor: 15050 }), product("b", { currencyCode: "USD" })];

  it("writes everything that is left, also when it is ticked again after a smaller amount", () => {
    let draft = toggleDraftProduct(createPayDraft(TODAY), products, "a");
    expect(draft.lines[0].raw).toBe("150.50");
    draft = setDraftAmount(draft, "a", "20");
    draft = toggleDraftProduct(draft, products, "a");
    draft = toggleDraftProduct(draft, products, "a");
    expect(draft.lines[0].raw).toBe("150.50");
  });

  it("never touches another line", () => {
    const list = [product("a"), product("b")];
    let draft = setDraftAmount(toggleDraftProduct(createPayDraft(TODAY), list, "a"), "a", "12.34");
    draft = toggleDraftProduct(draft, list, "b");
    expect(draft.lines[0].raw).toBe("12.34");
  });

  it("refuses another currency until the first one is unticked", () => {
    let draft = toggleDraftProduct(createPayDraft(TODAY), products, "a");
    expect(toggleDraftProduct(draft, products, "b")).toBe(draft);
    expect(evaluateDraft(draft, storeOf(products)).rows.get("b")).toEqual({ kind: "otherCurrency" });
    draft = toggleDraftProduct(draft, products, "a");
    expect(toggleDraftProduct(draft, products, "b").lines).toHaveLength(1);
  });

  it("refuses a product without a price, a settled one and an unknown one", () => {
    const list = [product("a", { lineTotalMinor: null, balanceMinor: 0 }), product("b", { balanceMinor: 0 })];
    const draft = createPayDraft(TODAY);
    for (const id of ["a", "b", "ghost"]) expect(toggleDraftProduct(draft, list, id)).toBe(draft);
  });

  it("carries as many lines as the server accepts, and no more", () => {
    const list = Array.from({ length: MAX_PAYMENT_LINES + 1 }, (_, index) =>
      product(`p${index}`, { balanceMinor: 100 }),
    );
    const draft = list.reduce((current, { id }) => toggleDraftProduct(current, list, id), createPayDraft(TODAY));
    expect(draft.lines).toHaveLength(MAX_PAYMENT_LINES);
    const input = buildPaymentInput(draft, storeOf(list), KEY)!;
    expect(payProductsSchema.safeParse(input).success).toBe(true);
    const oneMore = { ...input, lines: [...input.lines, { ...input.lines[0], productId: "extra" }] };
    expect(payProductsSchema.safeParse(oneMore).success).toBe(false);
  });
});

describe("the total", () => {
  it.each(["PEN", "USD", "CLP", "JPY", "KRW"])("is always the sum of the %s lines, whatever is done", (currency) => {
    const whole = ["CLP", "JPY", "KRW"].includes(currency);
    for (let seed = 1; seed <= 40; seed += 1) {
      const random = randomFrom(seed);
      const list = Array.from({ length: 12 }, (_, index) =>
        product(`p${index}`, {
          currencyCode: random(5) === 0 ? "EUR" : currency,
          balanceMinor: (random(5000) + 1) * (whole ? 100 : 7),
        }),
      );
      const store = storeOf(list);
      let draft = createPayDraft(TODAY);
      for (let step = 0; step < 60; step += 1) {
        const target = list[random(list.length)];
        if (random(3) === 0) {
          const raws = ["", "0", "abc", "1,5", "12.30", "7", "99999", "3."];
          draft = setDraftAmount(draft, target.id, raws[random(raws.length)]);
        } else {
          draft = toggleDraftProduct(draft, list, target.id);
        }
        const view = evaluateDraft(draft, store);
        const sum = draft.lines.reduce((total, line) => total + (parseLineAmount(line.raw, line.currencyCode) ?? 0), 0);
        expect(view.totalMinor).toBe(sum);
        expect(view.count).toBe(draft.lines.length);
        expect(new Set(draft.lines.map((line) => line.currencyCode)).size).toBeLessThanOrEqual(1);
        const input = buildPaymentInput(draft, store, KEY);
        expect(input === null).toBe(view.issue !== null);
        if (!input) continue;
        expect(input.lines.reduce((total, line) => total + line.amountMinor, 0)).toBe(view.totalMinor);
        for (const line of input.lines) {
          expect(line.amountMinor).toBeGreaterThan(0);
          expect(line.amountMinor).toBeLessThanOrEqual(line.balanceMinor);
        }
        expect(payProductsSchema.safeParse(input).success).toBe(true);
      }
    }
  });
});

describe("what each row says", () => {
  function statusOf(raw: string, overrides: Partial<PayableProduct> = {}, date: string | null = TODAY) {
    const list = [product("a", overrides)];
    const draft = setDraftAmount(toggleDraftProduct(createPayDraft(TODAY), list, "a"), "a", raw);
    return evaluateDraft(setDraftDate(draft, date), storeOf(list)).rows.get("a");
  }

  it("tells a full payment from a partial one", () => {
    expect(statusOf("100")).toEqual({ kind: "full" });
    expect(statusOf("75,50")).toEqual({ kind: "partial", leftMinor: 2450 });
  });

  it("asks for an amount when it is empty or zero", () => {
    expect(statusOf(" ")).toEqual({ kind: "empty" });
    expect(statusOf("0.00")).toEqual({ kind: "empty" });
  });

  it("explains the format, and that some currencies have no decimals", () => {
    expect(statusOf("abc")).toEqual({ kind: "malformed", wholeOnly: false });
    expect(statusOf("10.5", { currencyCode: "JPY" })).toEqual({ kind: "malformed", wholeOnly: true });
  });

  it("does not complain between a separator and its decimals", () => {
    expect(statusOf("75.")).toEqual({ kind: "partial", leftMinor: 2500 });
    expect(statusOf("1,20.")).toEqual({ kind: "malformed", wholeOnly: false });
  });

  it("offers to fix the price only where it can be fixed", () => {
    expect(statusOf("101")).toEqual({ kind: "overBalance", canFixPrice: false });
    expect(statusOf("101", { isEstimated: true })).toEqual({ kind: "overBalance", canFixPrice: true });
    expect(statusOf("101", { isEstimated: true, canEditPrice: false })).toEqual({
      kind: "overBalance",
      canFixPrice: false,
    });
  });

  it("flags a payment dated before the purchase", () => {
    expect(statusOf("100", {}, "2026-07-31")).toEqual({ kind: "beforePurchase" });
    expect(statusOf("100", {}, "2026-08-01")).toEqual({ kind: "full" });
  });
});

describe("what stops a payment", () => {
  const list = [product("a"), product("b")];
  const ticked = toggleDraftProduct(createPayDraft(TODAY), list, "a");
  const issueOf = (draft: typeof ticked, store = storeOf(list)) => evaluateDraft(draft, store).issue;

  it("needs a product, a valid line and a date that has happened", () => {
    expect(issueOf(createPayDraft(TODAY))).toEqual({ kind: "nothingSelected" });
    expect(issueOf(setDraftAmount(ticked, "a", ""))).toEqual({ kind: "line", productId: "a", name: "Product a" });
    expect(issueOf(setDraftDate(ticked, null))).toEqual({ kind: "dateMissing" });
    expect(issueOf(setDraftDate(ticked, "2026-12-24"))).toEqual({ kind: "dateInFuture" });
    expect(issueOf(ticked)).toBeNull();
  });

  it("names the product bought after the date", () => {
    expect(issueOf(setDraftDate(ticked, "2026-07-01"))).toEqual({
      kind: "dateBeforePurchase",
      name: "Product a",
      count: 1,
    });
  });

  it("states a limit that would itself be accepted", () => {
    for (const currencyCode of ["PEN", "CLP"]) {
      const huge = [product("a", { currencyCode, balanceMinor: 1_000_000_000 })];
      const issue = issueOf(toggleDraftProduct(createPayDraft(TODAY), huge, "a"), storeOf(huge));
      if (issue?.kind !== "totalTooHigh") throw new Error("expected the limit");
      expect(issue.maxMinor).toBeLessThanOrEqual(MAX_PAYMENT_AMOUNT);
      if (currencyCode === "CLP") expect(issue.maxMinor % 100).toBe(0);
    }
  });
});

describe("leaving with unsaved work", () => {
  const list = [product("a"), product("b")];
  const store = storeOf(list);
  const one = toggleDraftProduct(createPayDraft(TODAY), list, "a");

  it("asks only when something would be lost", () => {
    expect(hasUnsavedWork(createPayDraft(TODAY), store)).toBe(false);
    expect(hasUnsavedWork(one, store)).toBe(false);
    expect(hasUnsavedWork(setDraftAmount(one, "a", "100.0"), store)).toBe(false);
    expect(hasUnsavedWork(setDraftAmount(one, "a", "50"), store)).toBe(true);
    expect(hasUnsavedWork(setDraftDate(one, "2026-12-01"), store)).toBe(true);
    expect(hasUnsavedWork(toggleDraftProduct(one, list, "b"), store)).toBe(true);
  });
});

describe("products chosen elsewhere", () => {
  it("ticks what it can and says why the rest was left out", () => {
    const list = [
      product("a"),
      product("usd", { currencyCode: "USD" }),
      product("free", { lineTotalMinor: null, balanceMinor: 0 }),
    ];
    const requested = ["a", "usd", "free", "paid"].map((id) => ({ id, name: id }));
    const draft = preselectProducts(createPayDraft(TODAY), list, requested);
    expect(draft.lines.map((line) => line.productId)).toEqual(["a"]);
    const reasons = (current: PayProductsDraft) =>
      listSkipped(current, list, requested).map(({ id, reason }) => [id, reason]);
    expect(reasons(draft)).toEqual([
      ["usd", "otherCurrency"],
      ["free", "noPrice"],
      ["paid", "settled"],
    ]);
    // With nothing ticked no currency is in the way.
    expect(reasons(createPayDraft(TODAY)).slice(0, 2)).toEqual([
      ["a", "available"],
      ["usd", "available"],
    ]);
  });
});

describe("after the data changed", () => {
  const list = [product("a"), product("b"), product("c"), product("d")];
  const full = list.reduce((draft, { id }) => toggleDraftProduct(draft, list, id), createPayDraft(TODAY));

  it("unticks and flags only what changed, and a new tick clears the flag", () => {
    const fresh = [product("a"), product("b", { balanceMinor: 5000 }), product("c", { currencyCode: "USD" })];
    const { draft, droppedNames } = reconcileDraft(setDraftAmount(full, "a", "30"), fresh);
    expect(droppedNames).toEqual(["Product b", "Product c", "Product d"]);
    expect(draft.lines).toEqual([
      { productId: "a", name: "Product a", raw: "30", balanceMinor: 10000, currencyCode: "PEN" },
    ]);
    expect(evaluateDraft(draft, storeOf(fresh)).rows.get("b")).toEqual({ kind: "changed" });
    const again = toggleDraftProduct(draft, fresh, "b");
    expect(again.lines[1].raw).toBe("50.00");
    expect(again.changedIds).not.toContain("b");
  });

  it("drops nothing when nothing was refused", () => {
    expect(dropProducts(full, [])).toBe(full);
  });

  it("restores the draft a payment came from", () => {
    const draft = draftFromReceipt({
      storeId: "s1",
      currencyCode: "PEN",
      paymentDate: "2026-12-20",
      totalMinor: 3000,
      lines: [
        { productId: "a", name: "A", amountMinor: 3000, lineTotalMinor: 12000, paidAfterMinor: 5000, deliveryId: null },
      ],
    });
    expect(draft.paymentDate).toBe("2026-12-20");
    expect(draft.lines).toEqual([
      { productId: "a", name: "A", raw: "30.00", currencyCode: "PEN", balanceMinor: 10000 },
    ]);
  });
});

describe("the list", () => {
  it("offers a search only when it is long, and ignores accents and case", () => {
    const list = [product("a", { name: "Edición Especial" }), product("b", { name: "Kingdom" })];
    expect(needsSearch(list)).toBe(false);
    expect(needsSearch(Array.from({ length: 13 }, (_, index) => product(`${index}`)))).toBe(true);
    const draft = createPayDraft(TODAY);
    expect(filterProducts(list, " EDICION ", draft).visible.map(({ id }) => id)).toEqual(["a"]);
    expect(filterProducts(list, "zzz", draft)).toEqual({ visible: [], hasMatches: false });
  });

  it("never hides a ticked product", () => {
    const list = [product("a", { name: "One" }), product("b", { name: "Two" })];
    const draft = toggleDraftProduct(createPayDraft(TODAY), list, "a");
    expect(filterProducts(list, "two", draft).visible.map(({ id }) => id)).toEqual(["a", "b"]);
  });

  it("keeps the rows as new data found them, and says so when none of them matches", () => {
    const list = [product("a", { name: "One" }), product("b", { name: "Two" })];
    const draft = createPayDraft(TODAY);
    const seen = (held: [string, boolean][]) => filterProducts(list, "two", draft, new Map(held));
    expect(seen([["a", true]])).toEqual({ visible: list, hasMatches: true });
    expect(seen([["b", false]])).toEqual({ visible: [], hasMatches: false });
  });

  it("separates what already arrived", () => {
    const received = { isReceived: true };
    const list = [product("a"), product("b", received), product("c", received), product("d")];
    const sections = groupSections(list, new Set(["b", "c"]), new Set(["a", "b", "c", "d"]));
    expect(sections.map(({ products }) => products.map(({ id }) => id))).toEqual([["a"], ["b", "c"], ["d"]]);
  });

  it("names a section after what a search leaves in it, and keeps its place when that is nothing", () => {
    const list = [product("a"), product("b", { isReceived: true }), product("c", { isReceived: true })];
    const titles = (...visible: string[]) =>
      groupSections(list, new Set(["c"]), new Set(visible)).map(({ title, products }) => [title, products.length]);
    expect(titles("a", "b", "c")[0]).toEqual(["mixed", 2]);
    expect(titles("a")[0]).toEqual(["pending", 1]);
    expect(titles("b")[0]).toEqual(["received", 1]);
    expect(titles("c")).toMatchObject([
      [expect.any(String), 0],
      ["received", 1],
    ]);
  });

  it("explains money held without a product, one currency at a time", () => {
    const currencies = [
      { currencyCode: "PEN", owedMinor: 23700, unassignedMinor: 3000 },
      { currencyCode: "USD", owedMinor: 500, unassignedMinor: 500 },
      { currencyCode: "EUR", owedMinor: 500, unassignedMinor: 1500 },
      { currencyCode: "JPY", owedMinor: 500, unassignedMinor: 0 },
    ];
    expect(getUnassignedNotices(currencies, "USD").map(({ currencyCode }) => currencyCode)).toEqual(["USD"]);
    expect(getUnassignedNotices(currencies, "JPY")).toEqual([]);
    expect(getUnassignedNotices(currencies, null).map(({ kind, netMinor }) => [kind, netMinor])).toEqual([
      ["netOwed", 20700],
      ["covered", 0],
      ["surplus", 1000],
    ]);
  });
});
