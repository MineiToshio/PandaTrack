"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import posthog from "posthog-js";
import AppliedFilterChip from "@/components/core/AppliedFilterChip";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatDomainShortDate } from "@/lib/domainDate";
import type { StoreViewSort } from "@/lib/orders/storeViewSort";
import {
  isAllProductViews,
  PRODUCT_VIEWS,
  productListingHref,
  type ProductListingFilters,
} from "../_utils/productListing";
import { clearedProductListingFilters } from "../_utils/productListingDrawer";

type FilterOption = { value: string; label: string };

type StoreViewFilterChipsProps = {
  locale: string;
  filters: ProductListingFilters;
  storeSort: StoreViewSort;
  storeOptions: FilterOption[];
  productTypeOptions: FilterOption[];
};

type ChipSpec = { key: string; label: string; change: Partial<ProductListingFilters> };

const VIEW_LABELS = { pending: "statePending", received: "stateReceived", cancelled: "stateCancelled" } as const;

/**
 * One removable chip per refinement the list is showing, so a scope that arrived from a link (a
 * reminder, the dashboard, a product's store) is always visible and always one tap from undone.
 */
export default function StoreViewFilterChips({
  locale,
  filters,
  storeSort,
  storeOptions,
  productTypeOptions,
}: StoreViewFilterChipsProps) {
  const router = useRouter();
  const t = useTranslations("orderListing");
  const formatDay = (day: string) => formatDomainShortDate(new Date(`${day}T00:00:00.000Z`), locale);
  const labelOf = (options: FilterOption[], value: string) =>
    options.find((option) => option.value === value)?.label ?? value;

  const chips: ChipSpec[] = [];
  if (filters.query) {
    chips.push({ key: "search", label: t("chips.search", { query: filters.query }), change: { query: "" } });
  }
  if (!isAllProductViews(filters.views)) {
    for (const view of filters.views) {
      const remainingViews = filters.views.filter((selected) => selected !== view);
      chips.push({
        key: `view-${view}`,
        label: t(`filters.${VIEW_LABELS[view]}`),
        change: { views: remainingViews.length ? remainingViews : [...PRODUCT_VIEWS] },
      });
    }
  }
  for (const store of filters.stores) {
    chips.push({
      key: `store-${store}`,
      label: t("chips.store", { name: labelOf(storeOptions, store) }),
      change: { stores: filters.stores.filter((id) => id !== store) },
    });
  }
  for (const type of filters.productTypes) {
    chips.push({
      key: `type-${type}`,
      label: t("chips.productType", { name: labelOf(productTypeOptions, type) }),
      change: { productTypes: filters.productTypes.filter((key) => key !== type) },
    });
  }
  const purchase = rangeChip(filters.purchaseFrom, filters.purchaseTo, "purchase");
  if (purchase) chips.push({ ...purchase, change: { purchaseFrom: "", purchaseTo: "" } });
  const arrival = rangeChip(filters.arrivalFrom, filters.arrivalTo, "delivery");
  if (arrival) chips.push({ ...arrival, change: { arrivalFrom: "", arrivalTo: "" } });
  if (filters.overdue) chips.push({ key: "late", label: t("chips.deliveryLate"), change: { overdue: false } });
  if (filters.balance) {
    chips.push({ key: "balance", label: t("chips.withBalance"), change: { balance: false } });
  }
  if (filters.fx) chips.push({ key: "fx", label: t("chips.fxPending"), change: { fx: false } });
  if (filters.ready) chips.push({ key: "ready", label: t("chips.ready"), change: { ready: false } });
  if (filters.due) {
    chips.push({ key: "due", label: t("chips.dueMonth", { month: formatMonth(filters.due) }), change: { due: "" } });
  }

  /** The name of a `YYYY-MM` month, with its year only when it is not this one. */
  function formatMonth(month: string) {
    const isThisYear = Number(month.slice(0, 4)) === new Date().getFullYear();
    return new Intl.DateTimeFormat(locale, {
      month: "long",
      year: isThisYear ? undefined : "numeric",
      timeZone: "UTC",
    }).format(new Date(`${month}-01T00:00:00.000Z`));
  }

  function rangeChip(from: string, to: string, kind: "purchase" | "delivery") {
    if (from && to) {
      return { key: kind, label: t(`chips.${kind}Range`, { from: formatDay(from), to: formatDay(to) }) };
    }
    if (from) return { key: kind, label: t(`chips.${kind}From`, { date: formatDay(from) }) };
    if (to) return { key: kind, label: t(`chips.${kind}To`, { date: formatDay(to) }) };
    return null;
  }

  function handleRemove(chip: ChipSpec) {
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTER_CHIP_REMOVED, { chip: chip.key.split("-")[0], view: "store" });
    router.push(productListingHref(locale, { ...filters, ...chip.change }, storeSort));
  }

  function handleClearAll() {
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTERS_RESET, { chip_count: chips.length });
    router.push(productListingHref(locale, { ...clearedProductListingFilters(filters), query: "" }, storeSort));
  }

  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t("filters.dialogTitle")}>
      {chips.map((chip) => (
        <AppliedFilterChip
          key={chip.key}
          label={chip.label}
          removeAriaLabel={t("chips.remove", { label: chip.label })}
          onRemove={() => handleRemove(chip)}
        />
      ))}
      {chips.length > 1 && (
        <button
          type="button"
          onClick={handleClearAll}
          className="inline-flex min-h-11 items-center px-2 text-[12px] [color:var(--text-muted)] hover:[color:var(--text-primary)] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)] md:min-h-0"
        >
          {t("filters.clearAll")}
        </button>
      )}
    </div>
  );
}
