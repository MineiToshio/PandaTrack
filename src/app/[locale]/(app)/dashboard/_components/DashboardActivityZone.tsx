import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import { AlertCircle, List, PackagePlus, Truck } from "lucide-react";
import Chip from "@/components/core/Chip";
import EmptyState from "@/components/modules/EmptyState";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { formatDomainShortDate } from "@/lib/domainDate";
import { DASHBOARD_ACTIVITY_LIST_LIMIT } from "@/lib/data/dashboard/dashboardConstants";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import type { ArrivalOrderSummary, DashboardData, OrderSummary } from "@/lib/data/dashboard/dashboardTypes";
import DashboardActivityQuickArrival from "./DashboardActivityQuickArrival";
import DashboardActivityRow from "./DashboardActivityRow";
import DashboardActivityTabs, { type DashboardActivityTab } from "./DashboardActivityTabs";
import AddPurchaseButton from "../../_components/AddPurchaseButton";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneLink from "./DashboardZoneLink";
import DashboardZoneView from "./DashboardZoneView";

export type DashboardActivityZoneProps = {
  data: DashboardData;
  locale: string;
};

const ACTIVITY_TITLE_ID = "dashboard-activity-title";
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** Whole days an unfulfilled arrival is past its expected window close. */
function countOverdueDays(order: OrderSummary, todayStart: Date): number {
  const dueDate = order.expectedDeliveryTo ?? order.expectedDeliveryFrom;
  if (!dueDate) {
    return 0;
  }
  return Math.max(0, Math.floor((todayStart.getTime() - dueDate.getTime()) / MILLISECONDS_PER_DAY));
}

/** "Movimiento de pedidos": recent, upcoming arrivals, and overdue arrivals. */
export default async function DashboardActivityZone({ data, locale }: DashboardActivityZoneProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const { activity, collection } = data;

  const ordersHref = `/${locale}${ROUTES.orders}`;
  const rowLabel = (product: { storeName: string; humanReadableId: string }) =>
    t("activity.rowLabel", { store: product.storeName, code: product.humanReadableId });
  const productHref = (product: { humanReadableId: string; status: string }, overdue = false) => {
    const params = new URLSearchParams({ q: product.humanReadableId, view: overdue ? "pending" : "all" });
    if (product.status === "COMPLETED") params.set("view", "received");
    if (product.status === "CANCELLED") params.set("view", "cancelled");
    if (overdue) params.set("delLate", "true");
    return `${ordersHref}?${params}`;
  };

  // The heading promises every figure in the base currency, so an order reads in its own currency
  // only when it cannot be converted — the same fallback the upcoming-payments list applies.
  const rowAmount = (order: OrderSummary): string =>
    order.baseTotalCostMinor !== null && data.baseCurrencyCode
      ? formatAmountSymbolOnly(order.baseTotalCostMinor, data.baseCurrencyCode, locale)
      : formatAmountSymbolOnly(order.totalCostMinor, order.currencyCode, locale);

  // Arrival rows carry the action that closes the loop the reminders open; an order with nothing
  // left to receive (every product already in transit or delivered) shows no control.
  const quickArrivalAction = (order: ArrivalOrderSummary, listKey: string) =>
    order.quickArrivalItems.length > 0 ? (
      <DashboardActivityQuickArrival
        orderId={order.orderId}
        humanReadableId={order.humanReadableId}
        storeName={order.storeName}
        items={order.quickArrivalItems}
        locale={locale}
        listKey={listKey}
      />
    ) : undefined;

  const cardProps = {
    titleId: ACTIVITY_TITLE_ID,
    eyebrow: t("activity.eyebrow"),
    eyebrowIcon: List,
    title: t("activity.title"),
    tone: "cool" as const,
  };

  if (collection.totalOrders === 0) {
    return (
      <>
        <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.ACTIVITY_ZONE_VIEWED} props={{ state: "empty" }} />
        <DashboardZoneCard {...cardProps}>
          <EmptyState
            appearance="card"
            iconTone="accent"
            icon={<PackagePlus size={28} aria-hidden="true" />}
            title={t("activity.empty.title")}
            subtitle={t("activity.empty.body")}
            className="flex-1"
            actions={
              <AddPurchaseButton
                locale={locale}
                source="dashboard_empty_state"
                label={t("activity.empty.cta")}
                posthogProps={{ list: "empty" }}
              />
            }
          />
        </DashboardZoneCard>
      </>
    );
  }

  const todayStart = getTodayStart(data.generatedAt, data.timezone);

  const emptyPane = (message: string) => (
    <p className="py-6 text-center [font-size:var(--text-body)] [color:var(--text-muted)]">{message}</p>
  );

  const recentPane =
    activity.recentOrders.length === 0 ? (
      emptyPane(t("activity.emptyRecent"))
    ) : (
      <ul role="list" className="flex flex-col">
        {activity.recentOrders.map((order) => (
          <DashboardActivityRow
            key={order.orderId}
            orderId={order.orderId}
            humanReadableId={order.humanReadableId}
            storeName={order.storeName}
            storeLogoUrl={order.storeLogoUrl}
            storeTombstone={order.storeTombstone}
            href={productHref(order)}
            ariaLabel={rowLabel(order)}
            listKey="recent"
            meta={
              <>
                <span className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
                  {rowAmount(order)}
                </span>
                <span className="[color:var(--text-muted)]">
                  {formatDomainShortDate(order.orderDate, locale)}
                  {order.isFxPending && ` · ${t("activity.fxPending")}`}
                </span>
              </>
            }
          />
        ))}
      </ul>
    );

  const upcomingPane =
    activity.upcomingArrivals.length === 0 ? (
      emptyPane(t("activity.emptyUpcoming"))
    ) : (
      <ul role="list" className="flex flex-col">
        {activity.upcomingArrivals.map((order) => (
          <DashboardActivityRow
            key={order.orderId}
            orderId={order.orderId}
            humanReadableId={order.humanReadableId}
            storeName={order.storeName}
            storeLogoUrl={order.storeLogoUrl}
            storeTombstone={order.storeTombstone}
            href={productHref(order)}
            ariaLabel={rowLabel(order)}
            listKey="upcoming"
            action={quickArrivalAction(order, "upcoming")}
            meta={
              <Chip variant="info" size="sm" icon={<Truck width={12} height={12} aria-hidden="true" />}>
                {t("activity.arrivesOn", {
                  date: formatDomainShortDate(order.expectedDeliveryFrom!, locale),
                })}
              </Chip>
            }
          />
        ))}
      </ul>
    );

  const overduePane =
    activity.overdueArrivals.length === 0 ? (
      emptyPane(t("activity.emptyOverdue"))
    ) : (
      <ul role="list" className="flex flex-col">
        {activity.overdueArrivals.slice(0, DASHBOARD_ACTIVITY_LIST_LIMIT).map((order) => (
          <DashboardActivityRow
            key={order.orderId}
            orderId={order.orderId}
            humanReadableId={order.humanReadableId}
            storeName={order.storeName}
            storeLogoUrl={order.storeLogoUrl}
            storeTombstone={order.storeTombstone}
            href={productHref(order, true)}
            ariaLabel={rowLabel(order)}
            listKey="overdue"
            action={quickArrivalAction(order, "overdue")}
            meta={
              <Chip variant="warning" size="sm" icon={<AlertCircle width={12} height={12} aria-hidden="true" />}>
                {t("activity.overdueDays", { days: countOverdueDays(order, todayStart) })}
              </Chip>
            }
          />
        ))}
      </ul>
    );

  const withFooter = (pane: ReactNode, href: string, label: string) => (
    <div className="flex flex-1 flex-col">
      <div className="flex-1">{pane}</div>
      <div className="mt-2.5">
        <DashboardZoneLink href={href} label={label} />
      </div>
    </div>
  );

  const tabs: DashboardActivityTab[] = [
    {
      key: "recent",
      label: t("activity.tabs.recent"),
      panel: withFooter(recentPane, `/${locale}${ROUTES.ordersPending}`, t("activity.seeAllOrders")),
    },
    {
      key: "upcoming",
      label: t("activity.tabs.upcoming"),
      panel: withFooter(upcomingPane, `/${locale}${ROUTES.deliveriesInTransit}`, t("activity.goToDeliveries")),
    },
    {
      key: "overdue",
      label: t("activity.tabs.overdue"),
      count: activity.overdueArrivals.length,
      panel: withFooter(overduePane, `/${locale}${ROUTES.ordersPending}&delLate=true`, t("activity.reviewOverdue")),
    },
  ];

  return (
    <>
      <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.ACTIVITY_ZONE_VIEWED} props={{ state: "populated" }} />
      <DashboardZoneCard {...cardProps}>
        <DashboardActivityTabs tabs={tabs} tablistLabel={t("activity.tablistLabel")} />
      </DashboardZoneCard>
    </>
  );
}
