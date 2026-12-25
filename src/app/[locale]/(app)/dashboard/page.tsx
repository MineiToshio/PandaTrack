import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { PackagePlus } from "lucide-react";
import Heading from "@/components/core/Heading";
import EmptyState from "@/components/modules/EmptyState";
import { UnrecordedReceivedNotice } from "@/components/modules/UnrecordedReceivedNotice";
import { getSession } from "@/lib/auth/auth-server";
import { getDashboardData } from "@/lib/data/dashboard/dashboardQueries";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { cn } from "@/lib/styles";
import { buildPageMetadata } from "@/lib/seo";
import { getUnrecordedReceived } from "@/lib/data/orders/unrecordedReceivedQueries";
import { getMedalShowcase } from "@/lib/data/progression/medalQueries";
import { getProgressSummary, getProgressionVisibility } from "@/lib/data/progression/progressionQueries";
import DashboardActivityZone from "./_components/DashboardActivityZone";
import DashboardBudgetZone from "./_components/DashboardBudgetZone";
import DashboardCashZone from "./_components/DashboardCashZone";
import DashboardByStoreZone from "./_components/DashboardByStoreZone";
import AddPurchaseButton from "../_components/AddPurchaseButton";
import DashboardProgressWidget from "./_components/DashboardProgressWidget";
import DashboardPunctualityZone from "./_components/DashboardPunctualityZone";
import DashboardTotals from "./_components/DashboardTotals";
import DashboardTrendsSection from "./_components/DashboardTrendsSection";
import DashboardUpcomingPaymentsZone from "./_components/DashboardUpcomingPaymentsZone";
import DashboardZoneView from "./_components/DashboardZoneView";
import { parseDashboardRangeSelection, type DashboardSearchParams } from "./_utils/dashboardRangeParams";

/** Medal ticks the dashboard strip shows. Five on desktop; the widget itself trims to four below. */
const DASHBOARD_PROGRESS_MEDAL_COUNT = 5;

type DashboardPageProps = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<DashboardSearchParams>;
};

export async function generateMetadata({ params }: DashboardPageProps): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata({
    locale,
    namespace: "dashboard",
    pathSegment: "dashboard",
    titleKey: "meta.title",
    descriptionKey: "meta.description",
  });
}

export default async function DashboardPage({ params, searchParams }: DashboardPageProps) {
  const [{ locale }, resolvedSearchParams, session] = await Promise.all([params, searchParams, getSession()]);

  // The (app) layout guarantees an authenticated session before this renders; narrow for types.
  if (!session) {
    return null;
  }

  // The range control writes its selection to the URL, so the trend series are resolved server-side.
  const rangeSelection = parseDashboardRangeSelection(resolvedSearchParams);

  const [t, data, unrecordedStores, progressionVisibility] = await Promise.all([
    getTranslations({ locale, namespace: "dashboard" }),
    getDashboardData(session.user.id, rangeSelection),
    getUnrecordedReceived(session.user.id),
    getProgressionVisibility(session.user.id),
  ]);
  // An account with nothing recorded has no figures to read: it gets one way forward.
  const isEmptyAccount = !data.cashSummary.hasProducts;

  // Read server-side and only when the layer is on, so a collector who switched it off never pays
  // for the query and never sees the widget flash in (`FR-12-38`).
  const showProgression = !isEmptyAccount && !progressionVisibility.hideProgression;
  const [progressSummary, progressMedals] = showProgression
    ? await Promise.all([
        getProgressSummary(session.user.id),
        getMedalShowcase(session.user.id, DASHBOARD_PROGRESS_MEDAL_COUNT),
      ])
    : [null, null];
  const showProgressWidget = progressSummary !== null && progressMedals !== null;

  // `generatedAt` is a real instant rather than a domain date, so it renders in the collector's zone.
  const todayLabel = data.generatedAt.toLocaleDateString(locale, {
    timeZone: data.timezone,
    weekday: "long",
    day: "numeric",
    month: "short",
  });
  const headingMeta = data.baseCurrencyCode
    ? t("page.headingMeta", { date: todayLabel, currency: data.baseCurrencyCode })
    : todayLabel;

  const header = (
    <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Heading as="h1" size="sm">
          {t("title")}
        </Heading>
        <span className="[font-size:13px] whitespace-nowrap [color:var(--text-muted)]">{headingMeta}</span>
      </div>
      {/* Desktop-only primary CTA: the FAB (`CreateOrderFab`) only covers viewports below
          `1024px`, so `≥1024px` needs its own entry point. The empty state carries its own. */}
      {!isEmptyAccount && (
        <AddPurchaseButton locale={locale} source="dashboard_header" className="hidden lg:inline-flex" />
      )}
    </header>
  );

  if (isEmptyAccount) {
    return (
      <div className="flex flex-col gap-6">
        <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.CASH_ZONE_VIEWED} />
        {header}
        <EmptyState
          appearance="card"
          iconTone="accent"
          icon={<PackagePlus size={28} aria-hidden="true" />}
          title={t("empty.title")}
          subtitle={t("empty.body")}
          actions={<AddPurchaseButton locale={locale} source="dashboard_empty_state" />}
        />
      </div>
    );
  }

  // Punctuality and budget share the last row with the progress widget, and split it without it.
  const lastRowSpan = cn("lg:col-span-6 lg:self-stretch", showProgressWidget && "xl:col-span-4");

  return (
    <div className="flex flex-col gap-6">
      <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.CASH_ZONE_VIEWED} />

      {header}

      <div className="grid grid-cols-1 gap-[18px] lg:grid-cols-12 lg:items-start lg:gap-5">
        <div className="flex flex-col gap-3 lg:col-span-12">
          <DashboardTotals data={data} locale={locale} />
          <UnrecordedReceivedNotice stores={unrecordedStores} locale={locale} surface="dashboard" />
        </div>
        <div className="lg:col-span-6 lg:self-stretch">
          <DashboardCashZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-6 lg:self-stretch">
          <DashboardUpcomingPaymentsZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-6 lg:self-stretch">
          <DashboardActivityZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-6 lg:self-stretch">
          <DashboardByStoreZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-12">
          <DashboardTrendsSection data={data} locale={locale} selection={rangeSelection} />
        </div>
        <div className={lastRowSpan}>
          <DashboardPunctualityZone data={data} locale={locale} />
        </div>
        <div className={lastRowSpan}>
          <DashboardBudgetZone data={data} locale={locale} />
        </div>
        {showProgressWidget && (
          <div className="lg:col-span-12 lg:self-stretch xl:col-span-4">
            <DashboardProgressWidget locale={locale} summary={progressSummary} medals={progressMedals} />
          </div>
        )}
      </div>
    </div>
  );
}
