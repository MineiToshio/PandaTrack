import { describe, expect, it } from "vitest";
import {
  canonicalProductListingHref,
  countProductListingFilters,
  parseProductListing,
  productListingHref,
  resolveEmptyKind,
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

  it("reads, counts and writes back the filters the money figures link to", () => {
    const filters = parseProductListing({
      view: ["pending", "received"],
      ready: "true",
      due: "2026-08",
      paidFrom: "2026-07-01",
      paidTo: "2026-07-31",
    });
    expect(filters).toMatchObject({ ready: true, due: "2026-08", paidFrom: "2026-07-01", paidTo: "2026-07-31" });
    // Two states, ready, due and one payment range.
    expect(countProductListingFilters(filters)).toBe(5);
    const params = new URL(productListingHref("es", filters), "https://x.test").searchParams;
    expect(parseProductListing({ ...Object.fromEntries(params), view: params.getAll("view") })).toEqual(filters);
    for (const due of ["overdue", "none"]) expect(parseProductListing({ due }).due).toBe(due);
  });

  it("ignores invalid values of those filters, so the list stays as if they were not there", () => {
    for (const raw of [
      { ready: "yes", due: "august", paidFrom: "yesterday", paidTo: "2026-02-31" },
      { due: "2026-13" },
      { due: "2026-08-01", paidTo: "" },
    ]) {
      expect(parseProductListing(raw)).toEqual(parseProductListing({}));
    }
  });

  it("writes and counts the pending filter on the default list", () => {
    expect(countProductListingFilters(parseProductListing({}))).toBe(1);
    expect(productListingHref("es", parseProductListing({}))).toBe("/es/orders?view=pending");
  });
});

describe("Estado filter and the effective scope", () => {
  const scopeOf = (raw: Record<string, string | string[]>) => parseProductListing(raw).views;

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
    expect(countProductListingFilters(pair)).toBe(2);
    expect(countProductListingFilters(all)).toBe(0);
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
    expect(scopeOf({ sq: "chainsaw", ready: "true" })).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw", due: "overdue" })).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw", paidFrom: "2026-07-01" })).toEqual(["pending"]);
    expect(scopeOf({ sq: "chainsaw", due: "nonsense" })).toEqual(["pending", "received", "cancelled"]);
    expect(scopeOf({ view: "received", balance: "true" })).toEqual(["received"]);
  });

  it("canonicalizes old links while keeping search, repeated stores and the product modal", () => {
    const raw = { q: "chainsaw", store: ["s1", "s2"], product: "p1", sort: "oldest" };
    expect(canonicalProductListingHref("es", raw, parseProductListing(raw))).toBe(
      "/es/orders?q=chainsaw&store=s1&store=s2&product=p1&sort=oldest&view=all",
    );
    const canonical = { ...raw, view: "all" };
    expect(canonicalProductListingHref("es", canonical, parseProductListing(canonical))).toBeNull();
    expect(scopeOf({ sq: "chainsaw", view: "pending" })).toEqual(["pending"]);
  });

  it("preserves all recognized legacy statuses alongside modern views", () => {
    const raw = { status: ["CANCELLED", "invalid", "COMPLETED", "COMPLETED"], product: "p1" };
    const filters = parseProductListing(raw);
    expect(filters.views).toEqual(["received", "cancelled"]);
    expect(canonicalProductListingHref("en", raw, filters)).toBe("/en/orders?product=p1&view=received&view=cancelled");
    expect(scopeOf({ status: ["OPEN", "PARTIALLY_DELIVERED"], view: "received" })).toEqual(["pending", "received"]);
  });

  it("normalizes legacy statuses, invalid views and bare links", () => {
    const href = (raw: Record<string, string | string[]>) =>
      canonicalProductListingHref("en", raw, parseProductListing(raw));
    expect(href({})).toBe("/en/orders?view=pending");
    expect(href({ status: "COMPLETED", product: "p1" })).toBe("/en/orders?product=p1&view=received");
    expect(href({ view: ["pending", "pending"] })).toBe("/en/orders?view=pending");
    expect(href({ view: "invalid" })).toBe("/en/orders?view=pending");
    expect(href({ view: "pending" })).toBeNull();
  });
});

describe("filter drawer values", () => {
  it("applies several chosen states and includes all states when none is chosen", () => {
    const filters = parseProductListing({});
    expect(filtersFromDrawerValues({ state: ["received", "pending"] }, filters).views).toEqual(["pending", "received"]);
    expect(filtersFromDrawerValues({ state: [] }, filters).views).toEqual(["pending", "received", "cancelled"]);
  });

  it("round-trips the applied scope through the drawer, keeping the search outside it", () => {
    const filters = parseProductListing({ store: "s1", sq: "gojo", deliveryFrom: "2026-03-01", balance: "true" });
    expect(filtersFromDrawerValues(drawerValuesFromFilters(filters), filters)).toEqual(filters);
  });

  it("keeps the filters that have no section when another one changes, and clears them with the rest", () => {
    const filters = parseProductListing({
      ready: "true",
      due: "overdue",
      paidFrom: "2026-07-01",
      paidTo: "2026-07-31",
    });
    const values = drawerValuesFromFilters(filters);
    expect(filtersFromDrawerValues(values, filters)).toEqual(filters);
    expect(filtersFromDrawerValues({ ...values, stores: ["s1"] }, filters)).toEqual({ ...filters, stores: ["s1"] });
    expect(countProductListingFilters(clearedProductListingFilters(filters))).toBe(0);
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
