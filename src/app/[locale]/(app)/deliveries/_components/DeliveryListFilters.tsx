"use client";

import { usePathname, useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Ban, CheckCircle, Truck } from "lucide-react";
import posthog from "posthog-js";
import FilterTriggerButton from "@/components/core/FilterTriggerButton/FilterTriggerButton";
import SearchInput from "@/components/core/SearchInput";
import Select from "@/components/core/Select";
import FilterDrawer, { type FilterDrawerValues, type FilterSection } from "@/components/modules/FilterDrawer";
import { useHasDesktopToolbar } from "@/hooks/useMediaQuery";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { addDays, endOfMonth, startOfMonth, toIsoDateString } from "@/lib/localDate";
import {
  DEFAULT_DELIVERY_LIST_SORT,
  DELIVERY_LIST_SORT_VALUES,
  type DeliveryListSort,
} from "@/lib/deliveries/deliveryListSort";
import {
  buildDeliveryListFilterUrl,
  countDeliveryListFilters,
  deliverySearchOverrides,
  normalizeDeliveryStatuses,
  type DeliveryListActiveFilters,
} from "../_utils/deliveryListingParams";

type StoreOption = { id: string; name: string };

type DeliveryListFiltersProps = {
  storeOptions: StoreOption[];
  initial: DeliveryListActiveFilters;
};

type DateRangeWithFlag = { from?: string; to?: string; flag?: boolean };

type DrawerState = {
  nameQuery: string;
  statuses: string[];
  /** Range + `flag` (Solo atrasadas) handled by the trailing switch — mutually exclusive. */
  arrivalRange: DateRangeWithFlag;
  stores: string[];
  product: string;
  shippedRange: { from?: string; to?: string };
  sort: DeliveryListSort;
};

/** Forward-looking ETA presets per the Deliveries list design (mutually exclusive with manual range). */
function resolveArrivalPreset(value: string): { from?: string; to?: string } {
  const today = new Date();
  switch (value) {
    case "dueToday":
      return { from: toIsoDateString(today), to: toIsoDateString(today) };
    case "next7":
      return { from: toIsoDateString(today), to: toIsoDateString(addDays(today, 7)) };
    case "next14":
      return { from: toIsoDateString(today), to: toIsoDateString(addDays(today, 14)) };
    case "thisMonth":
      return { from: toIsoDateString(startOfMonth(today)), to: toIsoDateString(endOfMonth(today)) };
    default:
      return {};
  }
}

export default function DeliveryListFilters({ storeOptions, initial }: DeliveryListFiltersProps) {
  const router = useRouter();
  const pathname = usePathname();
  const t = useTranslations("deliveries");
  // The toolbar carries the sort control from `lg` up; below that the drawer has to.
  const hasDesktopToolbar = useHasDesktopToolbar();

  const [drawerOpen, setDrawerOpen] = useState(false);

  const initialDrawer = useMemo<DrawerState>(
    () => ({
      nameQuery: initial.nameQuery ?? "",
      statuses: [...initial.statuses],
      arrivalRange: {
        from: initial.arrivalFromIso,
        to: initial.arrivalToIso,
        flag: initial.overdueOnly,
      },
      stores: initial.storeId ? [initial.storeId] : [],
      product: initial.productQuery ?? "",
      shippedRange: { from: initial.shippedFromIso, to: initial.shippedToIso },
      sort: initial.sort,
    }),
    [initial],
  );

  // Render-time prop→state sync (canonical React 18+ pattern, parity with OrderListFilters).
  const initialFingerprint = JSON.stringify(initialDrawer);
  const [syncedFingerprint, setSyncedFingerprint] = useState(initialFingerprint);
  const [nameQuery, setNameQuery] = useState(initial.nameQuery ?? "");
  const [syncedNameQuery, setSyncedNameQuery] = useState(initial.nameQuery ?? "");
  const [draft, setDraft] = useState<FilterDrawerValues>(initialDrawer);

  if (initialFingerprint !== syncedFingerprint) {
    setSyncedFingerprint(initialFingerprint);
    setDraft(initialDrawer);
  }
  if ((initial.nameQuery ?? "") !== syncedNameQuery) {
    setSyncedNameQuery(initial.nameQuery ?? "");
    setNameQuery(initial.nameQuery ?? "");
  }

  const arrival = (draft.arrivalRange ?? {}) as DateRangeWithFlag;
  const shipped = (draft.shippedRange ?? {}) as DrawerState["shippedRange"];
  const draftFilters: DeliveryListActiveFilters = {
    ...initial,
    nameQuery: (draft.nameQuery as string | undefined) || undefined,
    statuses: normalizeDeliveryStatuses((draft.statuses as string[] | undefined) ?? []),
    overdueOnly: arrival.flag === true,
    arrivalFromIso: arrival.flag ? undefined : arrival.from,
    arrivalToIso: arrival.flag ? undefined : arrival.to,
    storeId: (draft.stores as string[] | undefined)?.[0],
    productQuery: (draft.product as string | undefined)?.trim() || undefined,
    shippedFromIso: shipped.from,
    shippedToIso: shipped.to,
    sort: (draft.sort as DeliveryListSort | undefined) ?? DEFAULT_DELIVERY_LIST_SORT,
  };
  const appliedCount = countDeliveryListFilters(initial);
  const draftCount = countDeliveryListFilters(draftFilters);

  const sortOptions = useMemo(
    () =>
      DELIVERY_LIST_SORT_VALUES.map((value) => ({
        value,
        label: t(`list.sort.${sortLabelKey(value)}`),
      })),
    [t],
  );

  const sections: FilterSection[] = useMemo(() => {
    const base: FilterSection[] = [
      {
        id: "statuses",
        type: "pills",
        label: t("list.filters.statusLabel"),
        options: [
          { value: "IN_TRANSIT", label: t("list.status.IN_TRANSIT"), icon: <Truck size={12} aria-hidden /> },
          { value: "DELIVERED", label: t("list.status.DELIVERED"), icon: <CheckCircle size={12} aria-hidden /> },
          { value: "CANCELLED", label: t("list.status.CANCELLED"), icon: <Ban size={12} aria-hidden /> },
        ],
      },
      {
        // ETA presets + manual range + "Solo atrasadas" switch in one fieldset; the switch
        // blanks the range on toggle (mutual exclusion enforced by the drawer + apply).
        id: "arrivalRange",
        type: "date-range",
        mode: "single",
        label: t("list.filters.arrivalLabel"),
        fromLabel: t("list.filters.dateFromLabel"),
        toLabel: t("list.filters.dateToLabel"),
        singleRangePlaceholder: t("list.filters.arrivalRangePlaceholder"),
        singleRangeClearLabel: t("list.filters.arrivalRangeClearLabel"),
        presets: [
          { value: "dueToday", label: t("list.datePresets.dueToday") },
          { value: "next7", label: t("list.datePresets.next7") },
          { value: "next14", label: t("list.datePresets.next14") },
          { value: "thisMonth", label: t("list.datePresets.thisMonth") },
        ],
        resolvePreset: resolveArrivalPreset,
        trailingSwitch: {
          label: t("list.filters.overdueLabel"),
          helper: t("list.filters.overdueHelper"),
        },
      },
      {
        id: "stores",
        type: "tag-autocomplete",
        label: t("list.filters.storeLabel"),
        placeholder: t("list.filters.storeSearchPlaceholder"),
        options: storeOptions.map((store) => ({ value: store.id, label: store.name })),
      },
      {
        id: "product",
        type: "text",
        label: t("list.filters.productLabel"),
        placeholder: t("list.filters.productPlaceholder"),
      },
      {
        id: "shippedRange",
        type: "date-range",
        label: t("list.filters.shippedLabel"),
        fromLabel: t("list.filters.dateFromLabel"),
        toLabel: t("list.filters.dateToLabel"),
      },
    ];
    // Sort lives in the toolbar `<Select>` on desktop; inject it in the drawer on mobile only.
    // Sort lives in the toolbar `<Select>` from `lg` up; below that the toolbar is hidden, so the
    // drawer has to carry it. Gating this on "is mobile" (<768px) instead left the 768-1023px band
    // with no sort control at all: the toolbar was already hidden and this section was not injected.
    if (!hasDesktopToolbar) {
      base.push({
        id: "sort",
        type: "pills",
        label: t("list.filters.sortSectionLabel"),
        multi: false,
        options: sortOptions.map((option) => ({ value: option.value, label: option.label })),
      });
    }
    return base;
  }, [t, storeOptions, sortOptions, hasDesktopToolbar]);

  const pushUrl = useCallback(
    (overrides: Partial<DeliveryListActiveFilters & { page: number }>) => {
      router.push(buildDeliveryListFilterUrl(pathname, initial, overrides));
    },
    [router, pathname, initial],
  );

  const submitSearch = useCallback(
    (value: string) => {
      const next = deliverySearchOverrides(initial, value);
      posthog.capture(POSTHOG_EVENTS.DELIVERY.LIST_SEARCHED, {
        query_present: Boolean(next.nameQuery),
        filter_count: countDeliveryListFilters({ ...initial, ...next }),
      });
      pushUrl(next);
    },
    [initial, pushUrl],
  );

  const handleSortChange = (value: string) => {
    const next: DeliveryListSort = (DELIVERY_LIST_SORT_VALUES as readonly string[]).includes(value)
      ? (value as DeliveryListSort)
      : DEFAULT_DELIVERY_LIST_SORT;
    setDraft((prev) => ({ ...prev, sort: next }));
    pushUrl({ sort: next, page: 1 });
  };

  const handleOpenDrawer = () => {
    posthog.capture(POSTHOG_EVENTS.DELIVERY.LIST_FILTER_DRAWER_OPENED, { filter_count: appliedCount });
    setDraft(initialDrawer);
    setDrawerOpen(true);
  };

  const handleFilterChange = (next: FilterDrawerValues) => {
    const nextArrival = (next.arrivalRange ?? {}) as DateRangeWithFlag;
    if (nextArrival.flag && !arrival.flag) {
      setDraft({ ...next, statuses: ["IN_TRANSIT"] });
    } else if (nextArrival.flag && next.statuses !== draft.statuses) {
      setDraft({ ...next, arrivalRange: { ...nextArrival, flag: false } });
    } else {
      const stores = (next.stores as string[] | undefined) ?? [];
      setDraft(stores.length > 1 ? { ...next, stores: stores.slice(-1) } : next);
    }
  };

  const handleApply = () => {
    posthog.capture(POSTHOG_EVENTS.DELIVERY.LIST_FILTERED, {
      filter_count: draftCount,
      query_present: Boolean(draftFilters.nameQuery),
      status_count: draftFilters.statuses.length,
      overdue_only: draftFilters.overdueOnly,
      arrival_from: Boolean(draftFilters.arrivalFromIso),
      arrival_to: Boolean(draftFilters.arrivalToIso),
      store_count: Number(Boolean(draftFilters.storeId)),
      product_present: Boolean(draftFilters.productQuery),
      shipped_from: Boolean(draftFilters.shippedFromIso),
      shipped_to: Boolean(draftFilters.shippedToIso),
      sort: draftFilters.sort,
    });

    pushUrl(draftFilters);
    setDrawerOpen(false);
  };

  const handleClear = () => {
    setDraft({
      nameQuery: "",
      statuses: [],
      arrivalRange: {},
      stores: [],
      product: "",
      shippedRange: {},
      sort: DEFAULT_DELIVERY_LIST_SORT,
    });
  };

  return (
    <>
      {/* Desktop toolbar */}
      <div className="hidden flex-col gap-3 lg:flex lg:flex-row lg:items-center">
        <div className="min-w-0 flex-1">
          <SearchInput
            value={nameQuery}
            onChange={setNameQuery}
            onSubmit={submitSearch}
            placeholder={t("list.search.placeholder")}
            searchLabel={t("list.search.label")}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FilterTriggerButton
            appliedCount={appliedCount}
            onClick={handleOpenDrawer}
            label={t("list.filters.openButton")}
            className="[color:var(--text-primary)] [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)] hover:[background:color-mix(in_oklab,var(--text-primary)_4%,var(--surface-elevated))]"
          />
          <Select
            id="deliveries-sort"
            aria-label={t("list.sort.label")}
            value={initial.sort}
            onChange={handleSortChange}
            size="md"
            // Grouped with a single heading so the listbox names what's being chosen when it
            // opens (see `docs/design/interface-patterns.md` §3 "Toggle choice groups, switches,
            // selects").
            options={[{ heading: t("list.sort.label"), options: sortOptions }]}
            className="w-max"
          />
        </div>
      </div>

      {/* Mobile sticky action row — the search wrapper takes `min-w-0 flex-1` so it absorbs all
          shrink (an input's intrinsic min-content otherwise keeps the row wider than the viewport
          on narrow screens); the filter button stays `shrink-0`. */}
      <div className="sticky top-14 z-30 -mx-4 flex items-center gap-2 px-4 py-2 [background:color-mix(in_oklab,var(--background)_92%,transparent)] supports-[backdrop-filter:blur(8px)]:backdrop-blur lg:hidden">
        <div className="min-w-0 flex-1">
          <SearchInput
            value={nameQuery}
            onChange={setNameQuery}
            onSubmit={submitSearch}
            placeholder={t("list.search.placeholderShort")}
            searchLabel={t("list.search.label")}
          />
        </div>
        <FilterTriggerButton
          appliedCount={appliedCount}
          onClick={handleOpenDrawer}
          variant="icon-only"
          aria-label={t("list.filters.iconLabel")}
          className="shrink-0 [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)] hover:[background:color-mix(in_oklab,var(--text-primary)_4%,var(--surface-elevated))]"
        />
      </div>

      <FilterDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        title={t("list.filters.dialogTitle")}
        sections={sections}
        values={draft}
        onChange={handleFilterChange}
        onApply={handleApply}
        onClear={handleClear}
        applyLabel={t("list.filters.apply")}
        clearLabel={t("list.filters.reset")}
        closeLabel={t("list.filters.closeDialog")}
        applyCountLabel={(count) => t("list.filters.applyWithCount", { count })}
        resultsCount={draftCount}
      />
    </>
  );
}

function sortLabelKey(value: DeliveryListSort): string {
  switch (value) {
    case "recent":
      return "newest";
    case "eta-asc":
      return "etaAsc";
    case "store-asc":
      return "storeAZ";
    case "store-desc":
      return "storeZA";
    case "oldest":
    default:
      return "oldest";
  }
}
