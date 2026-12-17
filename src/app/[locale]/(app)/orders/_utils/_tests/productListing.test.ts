import { describe, expect, it } from "vitest";
import {
  countProductListingFilters,
  parseProductListing,
  productListingHref,
  resolveEmptyKind,
  resolveProductScope,
} from "../productListing";
import {
  clearedProductListingFilters,
  drawerValuesFromFilters,
  filtersFromDrawerValues,
  resolveArrivalPreset,
} from "../productListingDrawer";

describe("Orders list scope in the URL", () => {
  it("reads several stores and types, both date ranges and the late shortcut, and writes them back", () => {
    const filters = parseProductListing({
      store: ["s1", "s2"],
      productType: "figure",
      dateFrom: "2026-01-01",
      dateTo: "2026-02-01",
      deliveryFrom: "2026-03-01",
      deliveryTo: "2026-03-31",
      delLate: "true",
      balance: "true",
      fxPending: "true",
      view: "received",
    });
    expect(filters).toMatchObject({
      views: ["received"],
      stores: ["s1", "s2"],
      productTypes: ["figure"],
      purchaseFrom: "2026-01-01",
      purchaseTo: "2026-02-01",
      arrivalFrom: "2026-03-01",
      arrivalTo: "2026-03-31",
      overdue: true,
      balance: true,
      fx: true,
    });
    // The state, two stores, a type, two ranges, the late shortcut, balance and exchange rate.
    expect(countProductListingFilters(filters)).toBe(9);

    const href = productListingHref("es", filters);
    const reparsed = parseProductListing(
      Object.fromEntries(
        [...new URL(href, "https://x.test").searchParams.keys()].map((key) => {
          const all = new URL(href, "https://x.test").searchParams.getAll(key);
          return [key, all.length > 1 ? all : all[0]];
        }),
      ),
    );
    expect(reparsed).toEqual(filters);
  });

  it("ignores a malformed day instead of filtering by it", () => {
    expect(parseProductListing({ dateFrom: "yesterday", deliveryTo: "2026-13-45" })).toMatchObject({
      purchaseFrom: "",
      arrivalTo: "",
    });
  });

  it("counts nothing for the default scope, so the plain list carries no badge", () => {
    expect(countProductListingFilters(parseProductListing({}))).toBe(0);
    expect(productListingHref("es", parseProductListing({}))).toBe("/es/orders");
  });
});

describe("Estado filter and the effective scope", () => {
  const scopeOf = (raw: Record<string, string | string[]>) => resolveProductScope(parseProductListing(raw));

  it("reads several states, view=all and the legacy status, always in the list's order", () => {
    expect(parseProductListing({ view: ["cancelled", "pending"] }).views).toEqual(["pending", "cancelled"]);
    expect(parseProductListing({ view: "all" }).views).toEqual(["pending", "received", "cancelled"]);
    expect(parseProductListing({ status: "COMPLETED" }).views).toEqual(["received"]);
    expect(parseProductListing({ view: "nonsense" }).views).toEqual(["pending"]);
  });

  it("writes every state as view=all and a pair as two view params, and reads both back", () => {
    const all = parseProductListing({ view: ["pending", "received", "cancelled"] });
    expect(productListingHref("es", all)).toBe("/es/orders?view=all");
    const pair = parseProductListing({ view: ["received", "cancelled"] });
    const href = productListingHref("es", pair);
    expect(href).toBe("/es/orders?view=received&view=cancelled");
    expect(parseProductListing({ view: new URL(href, "https://x.test").searchParams.getAll("view") }).views).toEqual([
      "received",
      "cancelled",
    ]);
    expect(countProductListingFilters(all)).toBe(1);
  });

  it("widens a search on the default scope to every state", () => {
    expect(scopeOf({})).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw" })).toEqual(["pending", "received", "cancelled"]);
  });

  it("keeps a chosen state, and keeps pending-only filters on Pendientes, even while searching", () => {
    expect(scopeOf({ sq: "chainsaw", view: "received" })).toEqual(["received"]);
    expect(scopeOf({ sq: "chainsaw", balance: "true" })).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw", delLate: "true" })).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw", fxPending: "true" })).toEqual(["pending"]);
    expect(scopeOf({ view: "received", balance: "true" })).toEqual(["received"]);
  });

  it("never writes the widened scope into the URL, so clearing the search returns to Pendientes", () => {
    expect(productListingHref("es", parseProductListing({ sq: "chainsaw" }))).toBe("/es/orders?sq=chainsaw");
  });
});

describe("filter drawer values", () => {
  it("applies several chosen states and falls back to Pendientes when none is chosen", () => {
    const filters = parseProductListing({});
    expect(filtersFromDrawerValues({ state: ["received", "pending"] }, filters).views).toEqual(["pending", "received"]);
    expect(filtersFromDrawerValues({ state: [] }, filters).views).toEqual(["pending"]);
  });

  it("round-trips the applied scope through the drawer, keeping the search outside it", () => {
    const filters = parseProductListing({ store: "s1", sq: "gojo", deliveryFrom: "2026-03-01", balance: "true" });
    expect(filtersFromDrawerValues(drawerValuesFromFilters(filters), filters)).toEqual(filters);
  });

  it("lets the late shortcut replace an explicit arrival range", () => {
    const filters = parseProductListing({});
    const next = filtersFromDrawerValues(
      { arrivalRange: { choice: "late", from: "2026-03-01", to: "2026-03-02" } },
      filters,
    );
    expect(next).toMatchObject({ overdue: true, arrivalFrom: "", arrivalTo: "" });
  });

  it("clears every refinement but keeps the typed search", () => {
    const filters = parseProductListing({ store: "s1", view: "cancelled", fxPending: "true", sq: "gojo" });
    const cleared = clearedProductListingFilters(filters);
    expect(countProductListingFilters(cleared)).toBe(0);
    expect(cleared.query).toBe("gojo");
  });

  it("resolves arrival presets forward from today", () => {
    expect(resolveArrivalPreset("deliveryNext7", new Date(2026, 0, 10))).toEqual({
      from: "2026-01-10",
      to: "2026-01-17",
    });
  });
});

describe("empty states", () => {
  it("tells apart a first visit, a list with nothing pending, a failed search and an empty scope", () => {
    expect(resolveEmptyKind(parseProductListing({ sq: "x" }), false)).toBe("firstPurchase");
    expect(resolveEmptyKind(parseProductListing({}), true)).toBe("pendingDone");
    expect(resolveEmptyKind(parseProductListing({ sq: "x", view: "received" }), true)).toBe("noMatches");
    expect(resolveEmptyKind(parseProductListing({ view: "cancelled" }), true)).toBe("scopeEmpty");
  });
});
