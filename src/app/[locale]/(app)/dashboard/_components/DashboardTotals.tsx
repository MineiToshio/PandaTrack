import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Boxes, CircleDollarSign, FolderOpen, Wallet } from "lucide-react";
import { ROUTES, SETTINGS_TAB_PARAM } from "@/lib/constants";
import type { DashboardData } from "@/lib/data/dashboard/dashboardTypes";
import { cn } from "@/lib/styles";
import { BOUGHT_VIEWS, dashboardListHref, figureLinkAnalytics } from "../_utils/dashboardLinks";
import { formatDashboardMoney } from "../_utils/dashboardMoney";
import DashboardFxPartialNotice from "./DashboardFxPartialNotice";

export type DashboardTotalsProps = {
  data: DashboardData;
  locale: string;
};

/** Stands for an amount that cannot exist until the collector picks a base currency. */
const NO_AMOUNT = "—";

/**
 * The collection in four figures, each opening the list that adds up to it. The debt is the open
 * balance only: what is already at home without a recorded payment is named by its own notice.
 */
export default async function DashboardTotals({ data, locale }: DashboardTotalsProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const { cashObligations, paidVsOutstanding, collection, baseCurrencyCode } = data;
  const money = (minor: number): string =>
    baseCurrencyCode ? formatDashboardMoney(minor, baseCurrencyCode, locale) : NO_AMOUNT;

  const boughtHref = dashboardListHref(locale, { views: [...BOUGHT_VIEWS] });
  // One row per product in every list, so products are counted as rows, never as units.
  const toArriveCount = collection.statusDistribution.reduce(
    (sum, entry) => (entry.status === "COMPLETED" ? sum : sum + entry.count),
    0,
  );
  const productCount = collection.totalOrders.toLocaleString("en");

  const tiles = [
    {
      key: "owed",
      icon: Wallet,
      accent: "var(--accent)",
      value: money(cashObligations.totalOutstanding.totalMinor),
      label: t("totals.owed"),
      href: dashboardListHref(locale, { balance: true }),
    },
    {
      key: "paid",
      icon: CircleDollarSign,
      accent: "var(--success)",
      value: money(paidVsOutstanding.paidMinor),
      label: t("totals.paid"),
      href: boughtHref,
    },
    {
      key: "value",
      icon: FolderOpen,
      accent: "var(--accent-warm)",
      value: money(paidVsOutstanding.committedMinor),
      label: t("totals.value"),
      href: boughtHref,
    },
    {
      key: "products",
      icon: Boxes,
      accent: "var(--accent-cool)",
      value: productCount,
      label: t("totals.products"),
      href: boughtHref,
    },
  ];

  return (
    <div>
      <ul role="list" className="grid grid-cols-1 gap-2.5 min-[360px]:grid-cols-2 lg:grid-cols-4">
        {tiles.map(({ key, icon: TileIcon, accent, value, label, href }) => (
          <li
            key={key}
            className="relative flex min-w-0 items-center gap-[11px] rounded-[12px] px-3.5 py-3 transition-colors [background:var(--surface-elevated)] [border:1px_solid_var(--border)] hover:[background:color-mix(in_oklab,var(--text-primary)_4%,var(--surface-elevated))]"
            style={{ borderTop: `3px solid ${accent}` }}
          >
            {/* Hidden where four tiles share a narrow row, so a long amount keeps the room. */}
            <span
              aria-hidden
              className="grid size-[34px] shrink-0 place-items-center rounded-[10px] max-sm:hidden lg:hidden xl:grid"
              style={{ color: accent, background: `color-mix(in oklch, ${accent} 14%, transparent)` }}
            >
              <TileIcon size={18} />
            </span>
            <span className="flex min-w-0 flex-col gap-px">
              <Link
                href={href}
                aria-label={t("totals.linkLabel", { label, value })}
                {...figureLinkAnalytics(key)}
                className={cn(
                  "[font-size:clamp(15px,4.6vw,19px)] [font-weight:var(--font-weight-display)] [letter-spacing:-0.02em] [overflow-wrap:anywhere] [color:var(--text-primary)] tabular-nums",
                  "after:absolute after:inset-0 after:rounded-[12px] after:content-['']",
                  "focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:[outline-color:var(--focus-ring)]",
                )}
              >
                {value}
              </Link>
              <span className="[font-size:12px] [line-height:1.25] [color:var(--text-muted)]">
                {key === "products"
                  ? t.rich("totals.productsWithArrivals", {
                      count: toArriveCount,
                      toArrive: (chunks) => (
                        <Link
                          href={dashboardListHref(locale)}
                          {...figureLinkAnalytics("to_arrive")}
                          className="relative z-10 -my-[15px] inline-block py-[15px] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:[outline-color:var(--focus-ring)]"
                        >
                          {chunks}
                        </Link>
                      ),
                    })
                  : label}
              </span>
            </span>
          </li>
        ))}
      </ul>

      {!baseCurrencyCode && (
        <p className="mt-2.5 [font-size:var(--text-body)] [color:var(--text-secondary)]">
          {t("totals.noBaseCurrency")}{" "}
          <Link
            href={`/${locale}${ROUTES.settings}?${SETTINGS_TAB_PARAM}=preferences`}
            className="[font-weight:var(--font-weight-title)] [color:var(--accent)] hover:underline"
          >
            {t("totals.chooseCurrency")}
          </Link>
        </p>
      )}

      {paidVsOutstanding.isPartial && paidVsOutstanding.excludedOrderCount > 0 && (
        <DashboardFxPartialNotice
          message={t("totals.partialWarning", { count: paidVsOutstanding.excludedOrderCount })}
          reconcileLabel={t("totals.reconcileLink")}
          reconcileHref={dashboardListHref(locale, { views: [...BOUGHT_VIEWS], fx: true })}
        />
      )}
    </div>
  );
}
