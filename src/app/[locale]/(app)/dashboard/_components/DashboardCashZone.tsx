import { getTranslations } from "next-intl/server";
import { PiggyBank, Wallet } from "lucide-react";
import EmptyState from "@/components/modules/EmptyState";
import { POSTHOG_EVENTS } from "@/lib/constants";
import type { DashboardData, MonthKey } from "@/lib/data/dashboard/dashboardTypes";
import { formatPaymentDueAfter, formatPaymentDueMonth } from "@/lib/orders/paymentDue";
import { dashboardListHref } from "../_utils/dashboardLinks";
import { formatDashboardMoney } from "../_utils/dashboardMoney";
import DashboardFigureLink from "./DashboardFigureLink";
import DashboardMiniBarChart, { type DashboardMiniBarChartMonth } from "./DashboardMiniBarChart";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneLink from "./DashboardZoneLink";

export type DashboardCashZoneProps = {
  data: DashboardData;
  locale: string;
};

const CASH_ZONE_TITLE_ID = "dashboard-cash-title";

function formatMonthLabel({ year, month }: MonthKey, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString(locale, { ...options, timeZone: "UTC" });
}

/** What to have ready this month and ahead. Each amount opens the list that adds up to it. */
export default async function DashboardCashZone({ data, locale }: DashboardCashZoneProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const { cashObligations, cashSummary, collection, lostOnCancelled, baseCurrencyCode } = data;
  const money = (minor: number): string => formatDashboardMoney(minor, baseCurrencyCode, locale);

  const trailing = (
    <DashboardZoneLink
      href={dashboardListHref(locale, { balance: true })}
      label={t("cash.seeOrders")}
      posthogEvent={POSTHOG_EVENTS.DASHBOARD.OBLIGATION_ORDERS_CTA_CLICKED}
      posthogProps={{ source: "cash_zone_header" }}
    />
  );

  const cardProps = {
    titleId: CASH_ZONE_TITLE_ID,
    eyebrow: t("cash.eyebrow"),
    eyebrowIcon: Wallet,
    title: t("cash.title"),
    tone: "accent" as const,
  };

  if (collection.totalOrders === 0) {
    return (
      <DashboardZoneCard {...cardProps}>
        <div className="flex flex-1 flex-col gap-4">
          <div>
            <p className="mb-2 [font-size:12px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase">
              {t("cash.currentMonthLabel")}
            </p>
            <p className="[font-size:clamp(28px,4.4vw,38px)] [line-height:1] [font-weight:var(--font-weight-display)] [letter-spacing:-0.03em] [color:var(--text-muted)] tabular-nums">
              {money(0)}
            </p>
          </div>
          <EmptyState
            appearance="card"
            iconTone="accent"
            icon={<PiggyBank size={28} aria-hidden="true" />}
            title={t("cash.empty.title")}
            subtitle={t("cash.empty.body")}
          />
        </div>
      </DashboardZoneCard>
    );
  }

  const chartMonths: DashboardMiniBarChartMonth[] = cashObligations.upcomingMonths.map((month) => ({
    label: formatMonthLabel(month, locale, { month: "short" }),
    value: month.totalMinor,
    formatted: money(month.totalMinor),
    href: month.totalMinor > 0 ? dashboardListHref(locale, { due: formatPaymentDueMonth(month) }) : undefined,
    linkLabel: t("links.dueMonth", {
      month: formatMonthLabel(month, locale, { month: "long", year: "numeric" }),
      amount: money(month.totalMinor),
    }),
  }));
  const chartSummary = chartMonths.map((month) => `${month.label} ${money(month.value)}`).join(", ");
  const currentMonth = money(cashObligations.currentMonth.totalMinor);
  const overdue = money(cashObligations.overdue.totalMinor);
  const lastMonth = cashObligations.upcomingMonths.at(-1);
  const later = money(cashObligations.laterOutstanding.totalMinor);
  const noDate = money(cashObligations.noDateOutstanding.totalMinor);

  return (
    <DashboardZoneCard {...cardProps} trailing={trailing}>
      <div className="flex flex-1 flex-col gap-[18px]">
        <div>
          <p className="mb-2 [font-size:12px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase">
            {t("cash.currentMonthLabel")}
          </p>
          <p className="[font-size:clamp(28px,4.4vw,38px)] [line-height:1] [font-weight:var(--font-weight-display)] [letter-spacing:-0.03em] [overflow-wrap:anywhere] [color:var(--text-primary)] tabular-nums">
            {cashObligations.currentMonth.totalMinor > 0 ? (
              <DashboardFigureLink
                href={dashboardListHref(locale, { due: cashSummary.currentMonthDue })}
                figure="due_this_month"
                label={t("links.dueThisMonth", { amount: currentMonth })}
              >
                {currentMonth}
              </DashboardFigureLink>
            ) : (
              currentMonth
            )}
          </p>
          {cashObligations.overdue.totalMinor > 0 && (
            <p className="mt-2 [font-size:var(--text-body)] [color:var(--text-secondary)]">
              {t.rich("cash.overdueNote", {
                amount: overdue,
                link: (chunks) => (
                  <DashboardFigureLink
                    href={dashboardListHref(locale, { due: "overdue" })}
                    figure="overdue"
                    label={t("links.overdue", { amount: overdue })}
                  >
                    {chunks}
                  </DashboardFigureLink>
                ),
              })}
            </p>
          )}
        </div>

        <div>
          <p className="[font-size:12px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase">
            {t("cash.upcomingMonthsLabel")}
          </p>
          <p className="mt-1 mb-3 [font-size:var(--text-body)] [color:var(--text-secondary)]">
            {t("cash.upcomingMonthsHelper")}
          </p>
          <DashboardMiniBarChart
            months={chartMonths}
            ariaLabel={t("cash.upcomingMonthsChartLabel", { summary: chartSummary })}
            emptyLabel={t("cash.upcomingMonthsEmpty", { count: chartMonths.length })}
          />
        </div>

        {lastMonth && cashObligations.laterOutstanding.totalMinor > 0 && (
          <p className="[font-size:var(--text-body)] [color:var(--text-secondary)]">
            {t.rich("cash.laterNote", {
              amount: later,
              month: formatMonthLabel(lastMonth, locale, { month: "long", year: "numeric" }),
              link: (chunks) => (
                <DashboardFigureLink
                  href={dashboardListHref(locale, { due: formatPaymentDueAfter(lastMonth) })}
                  figure="due_later"
                  label={t("links.dueLater", { amount: later })}
                >
                  {chunks}
                </DashboardFigureLink>
              ),
            })}
          </p>
        )}

        {cashObligations.noDateOutstanding.totalMinor > 0 && (
          <p className="[font-size:var(--text-body)] [color:var(--text-secondary)]">
            {t.rich("cash.noDateNote", {
              amount: noDate,
              link: (chunks) => (
                <DashboardFigureLink
                  href={dashboardListHref(locale, { due: "none" })}
                  figure="no_date"
                  label={t("links.noDate", { amount: noDate })}
                >
                  {chunks}
                </DashboardFigureLink>
              ),
            })}
          </p>
        )}
        {/*
          Money sunk on cancelled orders (`BR-06-10`). A quiet line rather than its own zone: the
          paid figure in the totals leaves cancelled products out, so this is what is missing there.
        */}
        {lostOnCancelled.totalMinor > 0 && (
          <p className="[font-size:var(--text-body)] [color:var(--text-secondary)]">
            {lostOnCancelled.isPartial && lostOnCancelled.excludedOrderCount > 0
              ? t("cash.cancelledNotePartial", {
                  amount: money(lostOnCancelled.totalMinor),
                  count: lostOnCancelled.excludedOrderCount,
                })
              : t("cash.cancelledNote", { amount: money(lostOnCancelled.totalMinor) })}{" "}
            <DashboardFigureLink
              href={dashboardListHref(locale, { views: ["cancelled"] })}
              figure="lost_on_cancelled"
              label={t("cash.cancelledLink")}
              className="[font-weight:var(--font-weight-title)] whitespace-nowrap [color:var(--accent)]"
            >
              {t("cash.cancelledLink")}
            </DashboardFigureLink>
          </p>
        )}
      </div>
    </DashboardZoneCard>
  );
}
