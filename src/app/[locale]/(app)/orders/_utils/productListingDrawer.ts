import type { FilterDrawerValues } from "@/components/modules/FilterDrawer";
import { addDays, endOfMonth, startOfMonth, toIsoDateString } from "@/lib/localDate";
import { isAllProductViews, normalizeProductViews, PRODUCT_VIEWS, type ProductListingFilters } from "./productListing";

/** Switch values of the drawer's Payment and Exchange-rate sections. */
export const BALANCE_FLAG = "withBalance";
export const FX_FLAG = "fxPending";
/**
 * Refinements that arrive by link and have no section in the drawer. They travel with its values so
 * applying another section keeps them and clearing the drawer drops them.
 */
const READY_FLAG = "ready";
/** The expected-arrival section's one quick state: the window has passed and nothing arrived. */
export const ARRIVAL_LATE_CHOICE = "late";

export const ARRIVAL_PRESETS = [
  "deliveryNext7",
  "deliveryNext14",
  "deliveryNext30",
  "deliveryThisMonth",
  "deliveryNextMonth",
] as const;

type DayRange = { from?: string; to?: string; choice?: string };

/** Forward-looking arrival ranges, counted from the collector's today. */
export function resolveArrivalPreset(value: string, today = new Date()): { from?: string; to?: string } {
  const from = toIsoDateString(today);
  switch (value) {
    case "deliveryNext7":
      return { from, to: toIsoDateString(addDays(today, 7)) };
    case "deliveryNext14":
      return { from, to: toIsoDateString(addDays(today, 14)) };
    case "deliveryNext30":
      return { from, to: toIsoDateString(addDays(today, 30)) };
    case "deliveryThisMonth":
      return { from: toIsoDateString(startOfMonth(today)), to: toIsoDateString(endOfMonth(today)) };
    case "deliveryNextMonth": {
      const nextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
      return { from: toIsoDateString(nextMonth), to: toIsoDateString(endOfMonth(nextMonth)) };
    }
    default:
      return {};
  }
}

/** The applied scope as the drawer's section values. */
export function drawerValuesFromFilters(filters: ProductListingFilters): FilterDrawerValues {
  return {
    state: isAllProductViews(filters.views) ? [] : filters.views,
    stores: filters.stores,
    productTypes: filters.productTypes,
    purchaseRange: { from: filters.purchaseFrom || undefined, to: filters.purchaseTo || undefined },
    // The late shortcut and an explicit range are exclusive in the drawer: the shortcut wins.
    arrivalRange: filters.overdue
      ? { choice: ARRIVAL_LATE_CHOICE }
      : { from: filters.arrivalFrom || undefined, to: filters.arrivalTo || undefined },
    paymentFlags: filters.balance ? [BALANCE_FLAG] : [],
    fxFlags: filters.fx ? [FX_FLAG] : [],
    readyFlags: filters.ready ? [READY_FLAG] : [],
    due: filters.due ? [filters.due] : [],
    paidRange: { from: filters.paidFrom || undefined, to: filters.paidTo || undefined },
  };
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

function dayRange(value: unknown): DayRange {
  return value && typeof value === "object" ? (value as DayRange) : {};
}

/**
 * The drawer's section values back into a scope. The search box is not in the drawer, so the
 * current query is carried over from `current` untouched.
 */
export function filtersFromDrawerValues(
  values: FilterDrawerValues,
  current: ProductListingFilters,
): ProductListingFilters {
  const purchase = dayRange(values.purchaseRange);
  const arrival = dayRange(values.arrivalRange);
  const paid = dayRange(values.paidRange);
  const late = arrival.choice === ARRIVAL_LATE_CHOICE;
  const views = normalizeProductViews(strings(values.state));
  return {
    views: views.length ? views : [...PRODUCT_VIEWS],
    query: current.query,
    stores: strings(values.stores),
    productTypes: strings(values.productTypes),
    purchaseFrom: purchase.from ?? "",
    purchaseTo: purchase.to ?? "",
    arrivalFrom: late ? "" : (arrival.from ?? ""),
    arrivalTo: late ? "" : (arrival.to ?? ""),
    overdue: late,
    balance: strings(values.paymentFlags).includes(BALANCE_FLAG),
    fx: strings(values.fxFlags).includes(FX_FLAG),
    ready: strings(values.readyFlags).includes(READY_FLAG),
    due: strings(values.due)[0] ?? "",
    paidFrom: paid.from ?? "",
    paidTo: paid.to ?? "",
  };
}

/** Every refinement removed; the search text is kept because it lives outside the drawer. */
export function clearedProductListingFilters(current: ProductListingFilters): ProductListingFilters {
  return filtersFromDrawerValues({}, current);
}
