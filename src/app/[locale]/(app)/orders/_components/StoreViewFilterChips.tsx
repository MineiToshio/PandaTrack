"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import posthog from "posthog-js";
import AppliedFilterChip from "@/components/core/AppliedFilterChip";
import { POSTHOG_EVENTS } from "@/lib/constants";

type StoreViewFilterChipsProps = {
  /** Active `?sq=` search text. Nothing renders without it. */
  query: string | undefined;
};

export default function StoreViewFilterChips({ query }: StoreViewFilterChipsProps) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const t = useTranslations("orderListing");

  if (!query) return null;

  const label = `"${query}"`;

  const handleRemove = () => {
    posthog.capture(POSTHOG_EVENTS.ORDER.LIST_FILTER_CHIP_REMOVED, { chip: "search", view: "store" });
    const params = new URLSearchParams(searchParams.toString());
    params.delete("sq");
    params.delete("q");
    params.delete("page");
    const qs = params.toString();
    router.push(qs ? `${pathname}?${qs}` : pathname);
  };

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={t("storeView.search.label")}>
      <AppliedFilterChip label={label} removeAriaLabel={t("chips.remove", { label })} onRemove={handleRemove} />
    </div>
  );
}
