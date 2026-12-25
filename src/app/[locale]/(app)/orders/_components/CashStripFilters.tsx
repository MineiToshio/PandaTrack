"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { AlarmClock, CircleDollarSign, PackageCheck, X } from "lucide-react";
import posthog from "posthog-js";
import { POSTHOG_EVENTS } from "@/lib/constants";
import type { StoreViewSort } from "@/lib/orders/storeViewSort";
import { cn } from "@/lib/styles";
import {
  isDefaultProductViews,
  parseProductListing,
  productListingHref,
  type ProductListingFilters,
} from "../_utils/productListing";

type CashStripFiltersProps = {
  locale: string;
  filters: ProductListingFilters;
  storeSort: StoreViewSort;
  /** Pending products behind each shortcut, whatever the list is showing now. */
  counts: { ready: number; late: number; balance: number };
};

/**
 * The three shortcuts beside the debt. Pressing one lists exactly what it counts (every other
 * refinement is dropped, search, stores, product types and order stay); pressing it again takes it
 * off.
 */
export default function CashStripFilters({ locale, filters, storeSort, counts }: CashStripFiltersProps) {
  const t = useTranslations("cashStrip");
  const router = useRouter();
  const includesPending = filters.views.includes("pending");
  const chips = [
    {
      key: "ready",
      flag: "ready",
      isActive: filters.ready && includesPending,
      Icon: PackageCheck,
      tone: "var(--success)",
      iconColor: "var(--success-chip-text)",
    },
    {
      key: "late",
      flag: "overdue",
      isActive: filters.overdue && includesPending,
      Icon: AlarmClock,
      tone: "var(--warning)",
      iconColor: "var(--warning-chip-text)",
    },
    {
      key: "balance",
      flag: "balance",
      // A wider view also lists received products with a balance, which the count leaves out.
      isActive: filters.balance && isDefaultProductViews(filters.views),
      Icon: CircleDollarSign,
      tone: "var(--accent)",
      iconColor: "var(--accent)",
    },
  ] as const;

  function handleToggle(chip: (typeof chips)[number]) {
    posthog.capture(POSTHOG_EVENTS.ORDER.CASH_STRIP_CLICKED, { target: chip.key, active: !chip.isActive });
    const base = chip.isActive
      ? filters
      : {
          ...parseProductListing({}),
          query: filters.query,
          stores: filters.stores,
          productTypes: filters.productTypes,
        };
    router.push(productListingHref(locale, { ...base, [chip.flag]: !chip.isActive }, storeSort), { scroll: false });
  }

  return (
    <div role="group" aria-label={t("filtersLabel")} className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
      {chips.map((chip) => (
        <button
          key={chip.key}
          type="button"
          aria-pressed={chip.isActive}
          aria-label={t("chipName", { label: t(chip.key), count: counts[chip.key] })}
          onClick={() => handleToggle(chip)}
          className={cn(
            "flex min-h-11 flex-col items-start gap-1 rounded-[var(--radius-lg)] px-3 py-2.5 text-left transition-colors sm:min-w-[138px]",
            "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
            !chip.isActive && "hover:[background:color-mix(in_oklab,var(--text-primary)_4%,var(--surface-elevated))]",
          )}
          style={{
            background: chip.isActive
              ? `color-mix(in oklab, ${chip.tone} 14%, var(--surface-elevated))`
              : "var(--surface-elevated)",
            border: `1px solid ${chip.isActive ? chip.tone : "var(--border-strong)"}`,
          }}
        >
          <span className="flex w-full items-center gap-1.5 [font-size:20px] [line-height:1.1] [font-weight:var(--font-weight-display)] [color:var(--text-primary)] tabular-nums">
            <chip.Icon size={16} aria-hidden style={{ color: chip.iconColor }} />
            {counts[chip.key]}
            {chip.isActive && <X size={14} aria-hidden className="ml-auto [color:var(--text-secondary)]" />}
          </span>
          <span className="[font-size:12.5px] [line-height:1.25] [color:var(--text-secondary)]">{t(chip.key)}</span>
        </button>
      ))}
    </div>
  );
}
