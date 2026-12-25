import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { UnrecordedReceivedNotice } from "@/components/modules/UnrecordedReceivedNotice";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS, ROUTES, SETTINGS_TAB_PARAM } from "@/lib/constants";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { getCashSummary } from "@/lib/data/dashboard/dashboardQueries";
import type { BaseCurrencyTotal } from "@/lib/data/dashboard/dashboardTypes";
import { getUnrecordedReceived } from "@/lib/data/orders/unrecordedReceivedQueries";
import type { StoreViewSort } from "@/lib/orders/storeViewSort";
import { cn } from "@/lib/styles";
import { parseProductListing, productListingHref, type ProductListingFilters } from "../_utils/productListing";
import CashStripFilters from "./CashStripFilters";

type CashStripProps = {
  locale: string;
  userId: string;
  filters: ProductListingFilters;
  storeSort: StoreViewSort;
};

const FOCUS =
  "rounded-[var(--radius-md)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]";
const INLINE_LINK = cn("inline-flex min-h-11 items-center underline underline-offset-2 [color:var(--accent)]", FOCUS);
const EYEBROW = "block [font-size:12px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase";
const NOTE = "mt-1.5 [font-size:var(--text-body)] [color:var(--text-secondary)]";

function figureEvent(target: "total" | "month" | "fx" | "currency") {
  return getPosthogDataAttributes(POSTHOG_EVENTS.ORDER.CASH_STRIP_CLICKED, { target, active: false });
}

/**
 * What the collector owes, above the Orders list: the total, what this month asks for, and three
 * shortcuts into the list. The figures are the Summary screen's own, and each one opens the list
 * that adds up to it.
 */
export default async function CashStrip({ locale, userId, filters, storeSort }: CashStripProps) {
  const [t, summary, unrecorded] = await Promise.all([
    getTranslations({ locale, namespace: "cashStrip" }),
    getCashSummary(userId),
    getUnrecordedReceived(userId),
  ]);
  if (!summary.hasProducts) return null;

  const { baseCurrencyCode, totalOutstanding, currentMonth } = summary;
  // A figure's list ignores the current search and filters: they would stop it adding up.
  const listHref = (change: Partial<ProductListingFilters>) =>
    productListingHref(locale, { ...parseProductListing({}), ...change }, storeSort);
  const isPartial = totalOutstanding.isPartial || currentMonth.isPartial;

  function renderFigures(currencyCode: string) {
    // Nothing converted is not zero owed.
    const money = ({ totalMinor, isPartial }: BaseCurrencyTotal) =>
      isPartial && totalMinor === 0 ? "—" : formatAmountSymbolOnly(totalMinor, currencyCode, locale);
    if (summary.withBalanceCount === 0) {
      return (
        <p className="[font-size:24px] [line-height:1.2] [font-weight:var(--font-weight-title)] [color:var(--text-primary)]">
          {t("noDebt")}
        </p>
      );
    }
    return (
      <>
        <Link href={listHref({ balance: true })} className={cn("group block w-fit", FOCUS)} {...figureEvent("total")}>
          <span className={EYEBROW}>{t("totalLabel")}</span>
          <span className="mt-1.5 block [font-size:clamp(28px,4.4vw,38px)] [line-height:1] [font-weight:var(--font-weight-display)] [letter-spacing:-0.03em] [color:var(--text-primary)] tabular-nums group-hover:underline">
            {money(totalOutstanding)}
          </span>
        </Link>
        <Link
          href={listHref({ due: summary.currentMonthDue })}
          className={cn(
            "flex min-h-11 w-fit items-center [font-size:var(--text-body)] [color:var(--text-secondary)] hover:underline",
            FOCUS,
          )}
          {...figureEvent("month")}
        >
          <span>
            {t.rich("currentMonth", {
              amount: money(currentMonth),
              strong: (chunks) => (
                <strong className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
                  {chunks}
                </strong>
              ),
            })}
          </span>
        </Link>
      </>
    );
  }

  return (
    <section
      aria-label={t("label")}
      className="flex flex-col gap-4 rounded-[var(--radius-xl)] p-[18px] [background:var(--surface)] [border:1px_solid_var(--border)] md:p-[22px] lg:flex-row lg:items-center lg:justify-between lg:gap-8"
    >
      <div className="min-w-0">
        {baseCurrencyCode ? (
          <>
            {renderFigures(baseCurrencyCode)}
            {isPartial && (
              <p className="[font-size:var(--text-caption)] [color:var(--text-secondary)]">
                {t("partial")}{" "}
                <Link href={listHref({ fx: true })} className={INLINE_LINK} {...figureEvent("fx")}>
                  {t("partialLink")}
                </Link>
              </p>
            )}
          </>
        ) : (
          <>
            <p className={EYEBROW}>{t("totalLabel")}</p>
            <p className={NOTE}>{t("noBaseCurrency")}</p>
            <Link
              href={`/${locale}${ROUTES.settings}?${SETTINGS_TAB_PARAM}=preferences`}
              className={INLINE_LINK}
              {...figureEvent("currency")}
            >
              {t("chooseCurrency")}
            </Link>
          </>
        )}
        {unrecorded.length > 0 && (
          <div className="mt-2">
            <UnrecordedReceivedNotice stores={unrecorded} locale={locale} surface="orders" />
          </div>
        )}
      </div>
      <CashStripFilters
        locale={locale}
        filters={filters}
        storeSort={storeSort}
        counts={{ ready: summary.readyCount, late: summary.lateCount, balance: summary.withBalanceCount }}
      />
    </section>
  );
}
