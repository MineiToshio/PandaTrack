import { getTranslations } from "next-intl/server";
import { AlarmClock, Calendar, CalendarCheck, CalendarClock } from "lucide-react";
import Chip from "@/components/core/Chip";
import StoreAvatar from "@/components/core/StoreAvatar";
import ViewTransitionLink from "@/components/core/ViewTransitionLink";
import EmptyState from "@/components/modules/EmptyState";
import StoreTombstoneNotice from "@/components/modules/StoreTombstoneNotice";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { formatDomainShortDate } from "@/lib/domainDate";
import { DASHBOARD_ACTIVITY_LIST_LIMIT } from "@/lib/data/dashboard/dashboardConstants";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/styles";
import type { DashboardData } from "@/lib/data/dashboard/dashboardTypes";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneLink from "./DashboardZoneLink";

export type DashboardUpcomingPaymentsZoneProps = {
  data: DashboardData;
  locale: string;
};

const UPCOMING_PAYMENTS_TITLE_ID = "dashboard-upcoming-payments-title";

/**
 * "Próximos pagos": per-order outstanding + due date, sorted by due date.
 *
 * Each row's chip states a fact about its own date (`dueState`, resolved in the aggregation layer),
 * never about its position in the list. Delivered pedidos that still owe money are excluded
 * upstream and reachable through the orders list "Con saldo pendiente" filter instead.
 */
export default async function DashboardUpcomingPaymentsZone({ data, locale }: DashboardUpcomingPaymentsZoneProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const payments = data.cashObligations.upcomingPayments.slice(0, DASHBOARD_ACTIVITY_LIST_LIMIT);
  const ordersHref = `/${locale}${ROUTES.ordersPending}`;

  const cardProps = {
    titleId: UPCOMING_PAYMENTS_TITLE_ID,
    eyebrow: t("upcomingPayments.eyebrow"),
    eyebrowIcon: AlarmClock,
    title: t("upcomingPayments.title"),
    tone: "warning" as const,
  };

  if (payments.length === 0) {
    return (
      <DashboardZoneCard {...cardProps}>
        <div className="flex flex-1 items-center">
          <EmptyState
            appearance="card"
            iconTone="neutral"
            icon={<CalendarCheck size={28} aria-hidden="true" />}
            title={t("upcomingPayments.empty.title")}
            subtitle={t("upcomingPayments.empty.body")}
            className="w-full"
          />
        </div>
      </DashboardZoneCard>
    );
  }

  return (
    <DashboardZoneCard {...cardProps}>
      <div className="flex flex-1 flex-col">
        <ul role="list" className="flex flex-col">
          {payments.map((payment) => {
            const amount =
              payment.baseOutstandingMinor != null && data.baseCurrencyCode
                ? formatAmountSymbolOnly(payment.baseOutstandingMinor, data.baseCurrencyCode, locale)
                : formatAmountSymbolOnly(payment.outstandingMinor, payment.currencyCode, locale);
            const dueDateLabel = formatDomainShortDate(payment.dueDate, locale);
            const chipLabel =
              payment.dueState === "overdue"
                ? t("upcomingPayments.overdueOn", { date: dueDateLabel })
                : payment.dueState === "soon"
                  ? t("upcomingPayments.dueSoonOn", { date: dueDateLabel })
                  : t("upcomingPayments.dueOn", { date: dueDateLabel });
            const ChipIcon =
              payment.dueState === "overdue" ? AlarmClock : payment.dueState === "soon" ? CalendarClock : Calendar;
            const chipVariant = payment.dueState === "scheduled" ? "info" : "warning";
            const tombstoneId = `dashboard-payment-removed-${payment.orderId}`;
            const detailHref = `${ordersHref}&${new URLSearchParams({ q: payment.humanReadableId, balance: "true" })}`;

            return (
              <li key={payment.orderId} className="[&:not(:first-child)]:[border-top:1px_solid_var(--border)]">
                <ViewTransitionLink
                  href={detailHref}
                  viewTransitionEntity="order"
                  aria-label={t("upcomingPayments.rowLabel", {
                    store: payment.storeName,
                    code: payment.humanReadableId,
                    amount,
                  })}
                  aria-describedby={payment.storeTombstone.isRemoved ? tombstoneId : undefined}
                  style={{ viewTransitionName: `order-${payment.orderId}` }}
                  className={cn(
                    "flex items-center gap-3 rounded-[var(--radius-md)] px-1 py-2.5 transition-colors",
                    "hover:[background:color-mix(in_oklab,var(--text-primary)_4%,transparent)]",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
                    payment.storeTombstone.isRemoved && "flex-wrap gap-y-0.5",
                  )}
                >
                  {payment.storeLogoUrl ? (
                    <StoreAvatar
                      store={{ name: payment.storeName, logo: { src: payment.storeLogoUrl, aspect: "square" } }}
                      size={32}
                    />
                  ) : (
                    <StoreAvatar store={{ name: payment.storeName }} size={32} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate [font-size:13.5px] [font-weight:var(--font-weight-title)] [color:var(--text-primary)]">
                      {payment.storeName}
                    </p>
                    <p className="truncate [font-family:var(--font-mono)] [font-size:11.5px] [color:var(--text-muted)]">
                      {payment.humanReadableId}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5 text-right">
                    <span className="[font-size:13.5px] [font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
                      {amount}
                    </span>
                    <Chip variant={chipVariant} size="sm" icon={<ChipIcon width={12} height={12} aria-hidden="true" />}>
                      {chipLabel}
                    </Chip>
                  </div>
                  {/* A few words for the same reason as in the activity rows, but on a line of their
                      own: the date chip leaves a phone's name column narrower than one of the words.
                      The padding is the avatar and its gap, so the line starts under the name. */}
                  {payment.storeTombstone.isRemoved && (
                    <StoreTombstoneNotice
                      id={tombstoneId}
                      tone={payment.storeTombstone.tone}
                      isCompact
                      className="basis-full pl-11"
                    />
                  )}
                </ViewTransitionLink>
              </li>
            );
          })}
        </ul>
        <div className="mt-2.5">
          <DashboardZoneLink href={`${ordersHref}&balance=true`} label={t("upcomingPayments.seeOrders")} />
        </div>
      </div>
    </DashboardZoneCard>
  );
}
