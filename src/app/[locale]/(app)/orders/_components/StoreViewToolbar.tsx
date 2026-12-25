"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import posthog from "posthog-js";
import FilterTriggerButton from "@/components/core/FilterTriggerButton/FilterTriggerButton";
import SearchInput from "@/components/core/SearchInput";
import Select from "@/components/core/Select";
import FilterDrawer, { type FilterDrawerValues, type FilterSection } from "@/components/modules/FilterDrawer";
import { POSTHOG_EVENTS } from "@/lib/constants";
import {
  DEFAULT_STORE_VIEW_SORT,
  parseStoreViewSort,
  STORE_VIEW_SORT_VALUES,
  type StoreViewSort,
} from "@/lib/orders/storeViewSort";
import AddPurchaseButton from "../../_components/AddPurchaseButton";
import type { PhotoCounterSnapshot } from "./share/photoCounterContract";
import StoreViewSortCompact from "./StoreViewSortCompact";
import {
  countProductListingFilters,
  productListingHref,
  isDefaultProductViews,
  PRODUCT_VIEWS,
  type ProductListingFilters,
} from "../_utils/productListing";
import {
  ARRIVAL_LATE_CHOICE,
  ARRIVAL_PRESETS,
  BALANCE_FLAG,
  clearedProductListingFilters,
  drawerValuesFromFilters,
  filtersFromDrawerValues,
  FX_FLAG,
  resolveArrivalPreset,
} from "../_utils/productListingDrawer";

const SORT_LABELS = {
  recent: "newest",
  oldest: "oldest",
  "store-asc": "storeAZ",
  "store-desc": "storeZA",
  "total-desc": "totalDesc",
  "arrival-asc": "arrivalAsc",
} as const satisfies Record<StoreViewSort, string>;

type FilterOption = { value: string; label: string };

type Props = {
  locale: string;
  photoCounter: PhotoCounterSnapshot;
  storeSort: StoreViewSort;
  storeQuery: string;
  filters: ProductListingFilters;
  storeOptions: FilterOption[];
  productTypeOptions: FilterOption[];
};

const TRIGGER_CLASS =
  "shrink-0 [color:var(--text-primary)] [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)] hover:[background:color-mix(in_oklab,var(--text-primary)_4%,var(--surface-elevated))]";

export default function StoreViewToolbar({
  locale,
  photoCounter,
  storeSort,
  storeQuery,
  filters,
  storeOptions,
  productTypeOptions,
}: Props) {
  const t = useTranslations("orderListing");
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [query, setQuery] = useState(storeQuery);
  const [committedQuery, setCommittedQuery] = useState(storeQuery);
  if (storeQuery !== committedQuery) {
    setCommittedQuery(storeQuery);
    setQuery(storeQuery);
  }
  const options = STORE_VIEW_SORT_VALUES.map((value) => ({ value, label: t(`sort.${SORT_LABELS[value]}`) }));

  // The drawer edits a draft; the URL changes only on Apply. Re-opening starts from what is applied.
  const appliedValues = useMemo(() => drawerValuesFromFilters(filters), [filters]);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState<FilterDrawerValues>(appliedValues);
  const appliedCount = countProductListingFilters(filters);
  const draftCount = countProductListingFilters(filtersFromDrawerValues(draft, filters));

  const sections: FilterSection[] = [
    {
      // Selecting every state or leaving the section empty both remove the state restriction.
      id: "state",
      type: "pills",
      label: t("filters.stateLabel"),
      options: [
        { value: "pending", label: t("filters.statePending") },
        { value: "received", label: t("filters.stateReceived") },
        { value: "cancelled", label: t("filters.stateCancelled") },
      ],
    },
    {
      id: "stores",
      type: "tag-autocomplete",
      label: t("filters.storeLabel"),
      placeholder: t("filters.storeSearchPlaceholder"),
      options: storeOptions,
    },
    ...(productTypeOptions.length
      ? [
          {
            id: "productTypes",
            type: "tag-autocomplete",
            label: t("filters.productTypeLabel"),
            placeholder: t("filters.productTypeSearchPlaceholder"),
            options: productTypeOptions,
          } satisfies FilterSection,
        ]
      : []),
    {
      id: "purchaseRange",
      type: "date-range",
      label: t("filters.dateLabel"),
      fromLabel: t("filters.dateFromLabel"),
      toLabel: t("filters.dateToLabel"),
    },
    {
      id: "arrivalRange",
      type: "date-range",
      mode: "single",
      label: t("filters.deliveryDateLabel"),
      fromLabel: t("filters.dateFromLabel"),
      toLabel: t("filters.dateToLabel"),
      singleRangePlaceholder: t("filters.deliveryRangePlaceholder"),
      singleRangeClearLabel: t("filters.deliveryRangeClearLabel"),
      presets: ARRIVAL_PRESETS.map((value) => ({ value, label: t(`datePresets.${value}`) })),
      resolvePreset: resolveArrivalPreset,
      trailingChoice: {
        helper: t("filters.deliveryQuickHelper"),
        options: [{ value: ARRIVAL_LATE_CHOICE, label: t("filters.deliveryLateLabel") }],
      },
    },
    {
      id: "paymentFlags",
      type: "switches",
      label: t("filters.paymentLabel"),
      options: [{ value: BALANCE_FLAG, label: t("filters.withBalanceLabel"), helper: t("filters.withBalanceHelper") }],
    },
    {
      id: "fxFlags",
      type: "switches",
      label: t("filters.fxLabel"),
      options: [{ value: FX_FLAG, label: t("filters.fxPendingLabel"), helper: t("filters.fxPendingHelper") }],
    },
  ];

  function handleOpenDrawer() {
    setDraft(appliedValues);
    setDrawerOpen(true);
  }

  function handleApply() {
    const next = filtersFromDrawerValues(draft, filters);
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTERED, {
      view: next.views.join(","),
      filter_count: countProductListingFilters(next),
      query_present: Boolean(next.query),
      sort: storeSort,
    });
    setDrawerOpen(false);
    router.push(productListingHref(locale, next, storeSort));
  }

  function handleClear() {
    setDraft(drawerValuesFromFilters(clearedProductListingFilters(filters)));
  }

  function pushParams(change: (params: URLSearchParams) => void) {
    const params = new URLSearchParams(searchParams.toString());
    change(params);
    params.delete("page");
    const queryString = params.toString();
    router.push(queryString ? `${pathname}?${queryString}` : pathname);
  }

  function handleSortChange(value: string) {
    const sort = parseStoreViewSort(value);
    pushParams((params) => {
      if (sort === DEFAULT_STORE_VIEW_SORT) params.delete("sort");
      else params.set("sort", sort);
    });
  }

  function handleSearch(value: string) {
    const query = value.trim();
    // A first search also looks into history, unless a refinement is narrowing the pending list.
    const isRefined = filters.balance || filters.overdue || filters.fx || filters.ready || filters.due;
    const widen =
      query &&
      !filters.query &&
      isDefaultProductViews(filters.views) &&
      !isRefined &&
      !filters.paidFrom &&
      !filters.paidTo;
    const views = widen ? PRODUCT_VIEWS : filters.views;
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTERED, {
      view: "store",
      scope: views.join(","),
      query_present: Boolean(query),
      sort: storeSort,
    });
    pushParams((params) => {
      if (widen) params.set("view", "all");
      params.delete("q");
      if (query) params.set("sq", query);
      else params.delete("sq");
    });
  }

  return (
    <>
      <div className="hidden items-center gap-2 lg:flex">
        <div className="min-w-0 flex-1">
          <SearchInput
            value={query}
            onChange={setQuery}
            onSubmit={handleSearch}
            placeholder={t("storeView.search.placeholder")}
            searchLabel={t("storeView.search.label")}
          />
        </div>
        {/* Labeled from xl; icon-only at lg so the row stays one line. Two instances swapped with
            display rather than a media-query hook, which would flash the wrong one on hydration. */}
        <div className="hidden xl:contents">
          <FilterTriggerButton
            appliedCount={appliedCount}
            onClick={handleOpenDrawer}
            label={t("filters.openButton")}
            className={TRIGGER_CLASS}
          />
        </div>
        <div className="contents xl:hidden">
          <FilterTriggerButton
            appliedCount={appliedCount}
            onClick={handleOpenDrawer}
            variant="icon-only"
            aria-label={t("filters.iconLabel")}
            className={TRIGGER_CLASS}
          />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Select
            id="orders-sort"
            aria-label={t("sort.label")}
            value={storeSort}
            onChange={handleSortChange}
            size="md"
            options={[{ heading: t("sort.label"), options }]}
            className="w-max"
          />
          <AddPurchaseButton locale={locale} source="toolbar" photoCounter={photoCounter} />
        </div>
      </div>
      <div className="sticky top-14 z-30 -mx-4 flex items-center gap-2 px-4 py-2 [background:color-mix(in_oklab,var(--background)_92%,transparent)] supports-[backdrop-filter:blur(8px)]:backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1">
          <SearchInput
            value={query}
            onChange={setQuery}
            onSubmit={handleSearch}
            placeholder={t("storeView.search.placeholderCompact")}
            searchLabel={t("storeView.search.label")}
          />
        </div>
        <FilterTriggerButton
          appliedCount={appliedCount}
          onClick={handleOpenDrawer}
          variant="icon-only"
          aria-label={t("filters.iconLabel")}
          className={TRIGGER_CLASS}
        />
        <StoreViewSortCompact
          id="orders-sort-mobile"
          value={storeSort}
          onChange={handleSortChange}
          options={options}
          label={t("sort.label")}
          triggerAriaLabel={t("sort.compactAriaLabel", { value: t(`sort.${SORT_LABELS[storeSort]}`) })}
        />
      </div>
      <FilterDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title={t("filters.dialogTitle")}
        sections={sections}
        values={draft}
        onChange={setDraft}
        onApply={handleApply}
        onClear={handleClear}
        applyLabel={t("filters.apply")}
        clearLabel={t("filters.reset")}
        closeLabel={t("filters.closeDialog")}
        applyCountLabel={(count) => t("filters.applyWithCount", { count })}
        resultsCount={draftCount}
      />
    </>
  );
}
