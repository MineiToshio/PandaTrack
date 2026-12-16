"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import posthog from "posthog-js";
import SearchInput from "@/components/core/SearchInput";
import Select from "@/components/core/Select";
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

const SORT_LABELS = {
  recent: "newest",
  oldest: "oldest",
  "store-asc": "storeAZ",
  "store-desc": "storeZA",
  "total-desc": "totalDesc",
  "arrival-asc": "arrivalAsc",
} as const satisfies Record<StoreViewSort, string>;

type Props = {
  locale: string;
  photoCounter: PhotoCounterSnapshot;
  storeSort: StoreViewSort;
  storeQuery: string;
};

export default function StoreViewToolbar({ locale, photoCounter, storeSort, storeQuery }: Props) {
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
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTERED, {
      view: "store",
      query_present: Boolean(query),
      sort: storeSort,
    });
    pushParams((params) => {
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
        <StoreViewSortCompact
          id="orders-sort-mobile"
          value={storeSort}
          onChange={handleSortChange}
          options={options}
          label={t("sort.label")}
          triggerAriaLabel={t("sort.compactAriaLabel", { value: t(`sort.${SORT_LABELS[storeSort]}`) })}
        />
      </div>
    </>
  );
}
