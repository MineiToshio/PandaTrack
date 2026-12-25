import { describe, expect, it } from "vitest";
import {
  buildDeliveryListFilterUrl,
  canonicalDeliveryListingHref,
  countDeliveryListFilters,
  clearedDeliveryListHref,
  deliverySearchOverrides,
  parseDeliveryListingParams,
  type DeliveryListActiveFilters,
} from "../deliveryListingParams";
import { DEFAULT_PAGE_SIZE } from "@/lib/constants";

const BASE_FILTERS: DeliveryListActiveFilters = {
  nameQuery: undefined,
  statuses: [],
  overdueOnly: false,
  arrivalFromIso: undefined,
  arrivalToIso: undefined,
  storeId: undefined,
  productQuery: undefined,
  shippedFromIso: undefined,
  shippedToIso: undefined,
  sort: "recent",
  perPage: DEFAULT_PAGE_SIZE,
};

describe("parseDeliveryListingParams", () => {
  it("opens the bare list in transit, most recently received first", () => {
    const result = parseDeliveryListingParams({});
    expect(result.statuses).toEqual(["IN_TRANSIT"]);
    expect(result.sort).toBe("recent");
    expect(result.page).toBe(1);
  });

  it("honors existing links with an explicitly empty status key", () => {
    const result = parseDeliveryListingParams({ status: "" });
    expect(result.statuses).toEqual([]);
  });

  it("parses one or many statuses and drops invalid values", () => {
    expect(parseDeliveryListingParams({ status: "IN_TRANSIT" }).statuses).toEqual(["IN_TRANSIT"]);
    expect(parseDeliveryListingParams({ status: ["DELIVERED", "CANCELLED"] }).statuses).toEqual([
      "DELIVERED",
      "CANCELLED",
    ]);
    expect(parseDeliveryListingParams({ status: ["FAKE", "DELIVERED"] }).statuses).toEqual(["DELIVERED"]);
  });

  it("trims and normalizes the search query", () => {
    expect(parseDeliveryListingParams({ q: "  berserk  " }).nameQuery).toBe("berserk");
    expect(parseDeliveryListingParams({ q: "   " }).nameQuery).toBeUndefined();
  });

  it("normalizes the overdue link and keeps unrelated filters", () => {
    const result = parseDeliveryListingParams({
      overdue: "true",
      arrivalFrom: "2026-05-01",
      arrivalTo: "2026-05-15",
      store: "store-1",
      product: "nendoroid",
      shippedFrom: "2026-04-01",
      shippedTo: "2026-04-30",
      page: "2",
    });
    expect(result.overdueOnly).toBe(true);
    expect(result.statuses).toEqual(["IN_TRANSIT"]);
    expect(result.arrivalFrom).toBeUndefined();
    expect(result.arrivalTo).toBeUndefined();
    expect(result.storeId).toBe("store-1");
    expect(result.productQuery).toBe("nendoroid");
    expect(result.shippedFrom?.toISOString().slice(0, 10)).toBe("2026-04-01");
    expect(result.shippedTo?.toISOString().slice(0, 10)).toBe("2026-04-30");
    expect(result.page).toBe(2);
  });

  it("replaces an incompatible status on an overdue link", () => {
    expect(parseDeliveryListingParams({ overdue: "true", status: "DELIVERED" }).statuses).toEqual(["IN_TRANSIT"]);
  });

  it("falls back to the default sort for unknown values", () => {
    expect(parseDeliveryListingParams({ sort: "bogus" }).sort).toBe("recent");
    expect(parseDeliveryListingParams({ sort: "eta-asc" }).sort).toBe("eta-asc");
  });

  it("falls back to page 1 for invalid page values", () => {
    expect(parseDeliveryListingParams({ page: "0" }).page).toBe(1);
    expect(parseDeliveryListingParams({ page: "-2" }).page).toBe(1);
    expect(parseDeliveryListingParams({ page: "abc" }).page).toBe(1);
  });

  it("defaults perPage when the param is missing", () => {
    expect(parseDeliveryListingParams({}).perPage).toBe(DEFAULT_PAGE_SIZE);
  });

  it("accepts an allow-listed perPage value", () => {
    expect(parseDeliveryListingParams({ perPage: "10" }).perPage).toBe(10);
    expect(parseDeliveryListingParams({ perPage: "100" }).perPage).toBe(100);
  });

  it("clamps an out-of-range or invalid perPage back to the default", () => {
    expect(parseDeliveryListingParams({ perPage: "37" }).perPage).toBe(DEFAULT_PAGE_SIZE);
    expect(parseDeliveryListingParams({ perPage: "abc" }).perPage).toBe(DEFAULT_PAGE_SIZE);
  });
});

describe("buildDeliveryListFilterUrl", () => {
  it("uses the explicit all-status URL when the last status filter is cleared", () => {
    const url = buildDeliveryListFilterUrl(
      "/es/deliveries",
      { ...BASE_FILTERS, statuses: ["IN_TRANSIT"] },
      { statuses: [] },
    );
    expect(url).toBe("/es/deliveries?status=all");
  });

  it("serializes statuses as repeated params", () => {
    const url = buildDeliveryListFilterUrl("/es/deliveries", {
      ...BASE_FILTERS,
      statuses: ["IN_TRANSIT", "DELIVERED"],
    });
    expect(url).toContain("status=IN_TRANSIT");
    expect(url).toContain("status=DELIVERED");
  });

  it("lets overrides clear a filter with explicit undefined", () => {
    const url = buildDeliveryListFilterUrl(
      "/es/deliveries",
      { ...BASE_FILTERS, nameQuery: "berserk" },
      { nameQuery: undefined },
    );
    expect(url).not.toContain("q=");
  });

  it("omits the default sort and includes non-default sort", () => {
    expect(buildDeliveryListFilterUrl("/es/deliveries", BASE_FILTERS)).not.toContain("sort=");
    expect(buildDeliveryListFilterUrl("/es/deliveries", { ...BASE_FILTERS, sort: "eta-asc" })).toContain(
      "sort=eta-asc",
    );
  });

  it("only adds page when greater than 1", () => {
    expect(buildDeliveryListFilterUrl("/es/deliveries", BASE_FILTERS, { page: 1 })).not.toContain("page=");
    expect(buildDeliveryListFilterUrl("/es/deliveries", BASE_FILTERS, { page: 3 })).toContain("page=3");
  });

  it("omits perPage at the default size and carries a non-default size forward", () => {
    expect(buildDeliveryListFilterUrl("/es/deliveries", BASE_FILTERS)).not.toContain("perPage=");
    expect(buildDeliveryListFilterUrl("/es/deliveries", { ...BASE_FILTERS, perPage: 10 })).toContain("perPage=10");
  });

  it("serializes overdue, ranges, store, and product", () => {
    const url = buildDeliveryListFilterUrl("/es/deliveries", {
      ...BASE_FILTERS,
      overdueOnly: true,
      statuses: ["DELIVERED"],
      arrivalFromIso: "2026-01-01",
      storeId: "store-1",
      productQuery: "nendoroid",
      shippedFromIso: "2026-04-01",
    });
    expect(url).toContain("status=IN_TRANSIT&overdue=true");
    expect(url).not.toMatch(/DELIVERED|arrivalFrom/);
    expect(url).toContain("store=store-1");
    expect(url).toContain("product=nendoroid");
    expect(url).toContain("shippedFrom=2026-04-01");
  });
});

describe("canonical delivery URLs", () => {
  const path = "/es/deliveries";
  const canonicalHref = (raw: Parameters<typeof parseDeliveryListingParams>[0]) =>
    canonicalDeliveryListingHref(path, raw, parseDeliveryListingParams(raw));

  it("redirects a bare path once to the explicit default", () => {
    expect(canonicalHref({})).toBe(`${path}?status=IN_TRANSIT`);
    expect(canonicalHref({ status: "IN_TRANSIT" })).toBeNull();
  });

  it("preserves legacy repeated statuses and unrelated parameters", () => {
    expect(canonicalHref({ status: ["IN_TRANSIT", "DELIVERED"] })).toBeNull();
    expect(canonicalHref({ status: ["", "DELIVERED", "DELIVERED", "CANCELLED"], page: "3", tag: ["a", "b"] })).toBe(
      `${path}?page=3&tag=a&tag=b&status=DELIVERED&status=CANCELLED`,
    );
    expect(canonicalHref({ status: "" })).toBe(`${path}?status=all`);
    // "All" leaves the cancelled ones out, so asking for the three is kept as it is.
    expect(canonicalHref({ status: ["IN_TRANSIT", "DELIVERED", "CANCELLED"] })).toBeNull();
  });

  it("clears conflicting overdue parameters while preserving unrelated ones", () => {
    expect(canonicalHref({ status: ["DELIVERED", "CANCELLED"], overdue: "true", arrivalFrom: "", page: "2" })).toBe(
      `${path}?overdue=true&page=2&status=IN_TRANSIT`,
    );
  });

  it("searches all statuses unless the URL has an explicit status or overdue restriction", () => {
    expect(canonicalHref({ q: "berserk" })).toBe(`${path}?q=berserk&status=all`);
    expect(canonicalHref({ q: "berserk", status: "DELIVERED" })).toBeNull();
    expect(parseDeliveryListingParams({ q: "berserk", status: "all" }).statuses).toEqual([]);
    expect(parseDeliveryListingParams({ q: "berserk", overdue: "true" }).statuses).toEqual(["IN_TRANSIT"]);
  });

  it("widens a first search from the default and retains an explicit status on later searches", () => {
    const filters: DeliveryListActiveFilters = { ...BASE_FILTERS, statuses: ["IN_TRANSIT"] };
    expect(buildDeliveryListFilterUrl(path, filters, deliverySearchOverrides(filters, " berserk "))).toBe(
      `${path}?q=berserk&status=all`,
    );
    expect(deliverySearchOverrides({ ...filters, nameQuery: "old" }, "new")).toEqual({ nameQuery: "new" });
    expect(deliverySearchOverrides({ ...filters, overdueOnly: true }, "new")).toEqual({ nameQuery: "new" });
  });
});

describe("delivery filter chip counts", () => {
  it("counts the default status once and the explicit all-status list as zero", () => {
    expect(countDeliveryListFilters({ ...BASE_FILTERS, statuses: ["IN_TRANSIT"] })).toBe(1);
    expect(countDeliveryListFilters(BASE_FILTERS)).toBe(0);
  });

  it("counts each status, one arrival range and each shipping bound independently of search", () => {
    expect(
      countDeliveryListFilters({
        ...BASE_FILTERS,
        nameQuery: "berserk",
        statuses: ["IN_TRANSIT", "DELIVERED"],
        arrivalFromIso: "2026-01-01",
        arrivalToIso: "2026-02-01",
        shippedFromIso: "2026-01-01",
        shippedToIso: "2026-02-01",
        sort: "eta-asc",
      }),
    ).toBe(5);
  });
});

it("clears filters but keeps a non-default page size", () => {
  expect(clearedDeliveryListHref("es", 50)).toBe("/es/deliveries?status=all&perPage=50");
  expect(clearedDeliveryListHref("es", DEFAULT_PAGE_SIZE)).toBe("/es/deliveries?status=all");
});
