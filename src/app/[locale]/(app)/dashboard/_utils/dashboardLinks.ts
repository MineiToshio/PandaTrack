import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS } from "@/lib/constants";
import type { DateRange, MonthKey } from "@/lib/data/dashboard/dashboardTypes";
import {
  parseProductListing,
  productListingHref,
  type ProductListingFilters,
} from "../../orders/_utils/productListing";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** Everything bought and not cancelled: what the paid, value and product figures add up. */
export const BOUGHT_VIEWS: ProductListingFilters["views"] = ["pending", "received"];

/** The list that explains a figure, written by the same builder the list reads its URL with. */
export function dashboardListHref(locale: string, filters: Partial<ProductListingFilters> = {}): string {
  return productListingHref(locale, { ...parseProductListing({}), ...filters });
}

/** Products paid for inside a half-open range; the list takes both days as inclusive. */
export function paidRangeHref(locale: string, { start, end }: DateRange): string {
  return dashboardListHref(locale, {
    views: [...BOUGHT_VIEWS],
    paidFrom: toIsoDay(start),
    paidTo: toIsoDay(new Date(end.getTime() - MILLISECONDS_PER_DAY)),
  });
}

export function monthRange({ year, month }: MonthKey): DateRange {
  return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1)) };
}

export function figureLinkAnalytics(figure: string) {
  return getPosthogDataAttributes(POSTHOG_EVENTS.DASHBOARD.FIGURE_LINK_CLICKED, { figure });
}

function toIsoDay(day: Date): string {
  return day.toISOString().slice(0, 10);
}
