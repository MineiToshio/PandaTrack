import { describe, expect, it } from "vitest";
import { countProductListingFilters, parseProductListing, productListingHref } from "../productListing";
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
      view: "received",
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

describe("filter drawer values", () => {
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
