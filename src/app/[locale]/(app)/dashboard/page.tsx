import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import Heading from "@/components/core/Heading";
import { buildStoresNavHref } from "@/app/[locale]/(app)/_utils/storesNavHref";
import { getSession } from "@/lib/auth/auth-server";
import { getDashboardData } from "@/lib/data/dashboard/dashboardQueries";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { cn } from "@/lib/styles";
import { buildPageMetadata } from "@/lib/seo";
import { listCountryCodesCached } from "@/lib/data/catalog/countryQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getMedalShowcase } from "@/lib/data/progression/medalQueries";
import { getProgressSummary, getProgressionVisibility } from "@/lib/data/progression/progressionQueries";
import DashboardActivityZone from "./_components/DashboardActivityZone";
import DashboardBudgetZone from "./_components/DashboardBudgetZone";
import DashboardCashZone from "./_components/DashboardCashZone";
import DashboardCollectionZone from "./_components/DashboardCollectionZone";
import AddPurchaseButton from "../_components/AddPurchaseButton";
import DashboardKpiStrip from "./_components/DashboardKpiStrip";
import DashboardProgressWidget from "./_components/DashboardProgressWidget";
import DashboardPunctualityZone from "./_components/DashboardPunctualityZone";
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

  const [t, data, collectorPrefs, catalogCountryCodes, catalogProductTypeKeys, progressionVisibility] =
    await Promise.all([
      getTranslations({ locale, namespace: "dashboard" }),
      getDashboardData(session.user.id, rangeSelection),
      getCollectorPreferencesSnapshot(session.user.id),
      listCountryCodesCached(),
      listActiveStoreProductTypeKeysCached(),
      getProgressionVisibility(session.user.id),
    ]);

  // Read server-side and only when the layer is on, so a collector who switched it off never pays
  // for the query and never sees the widget flash in (`FR-12-38`).
  const showProgression = !progressionVisibility.hideProgression;
  const [progressSummary, progressMedals] = showProgression
    ? await Promise.all([
        getProgressSummary(session.user.id),
        getMedalShowcase(session.user.id, DASHBOARD_PROGRESS_MEDAL_COUNT),
      ])
    : [null, null];
  const showProgressWidget = progressSummary !== null && progressMedals !== null;

  // Links into the public store listing must be preference-driven, like the shell nav.
  const storesHref = buildStoresNavHref(
    locale,
    {
      preferredCountryCode: collectorPrefs?.preferredCountryCode ?? null,
      preferredProductTypeKeys: collectorPrefs?.preferredProductTypeKeys ?? [],
    },
    {
      activeCountryCodes: new Set(catalogCountryCodes.map((row) => row.code)),
      activeProductTypeKeys: new Set(catalogProductTypeKeys.map((row) => row.key)),
    },
  );

  const displayName = session.user.name?.trim();
  const greeting = displayName ? t("page.greeting", { name: displayName }) : t("page.greetingGuest");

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

  return (
    <div className="flex flex-col gap-6">
      <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.CASH_ZONE_VIEWED} />

      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <Heading as="h1" size="sm">
            {greeting}
          </Heading>
          <span className="[font-size:13px] whitespace-nowrap [color:var(--text-muted)]">{headingMeta}</span>
        </div>
        {/* Desktop-only primary CTA: the FAB (`CreateOrderFab`) only covers viewports below
            `1024px`, so `≥1024px` needs its own entry point into the same method selector. */}
        <AddPurchaseButton locale={locale} source="dashboard_header" className="hidden lg:inline-flex" />
      </header>

      <div className="grid grid-cols-1 gap-[18px] lg:grid-cols-12 lg:items-start lg:gap-5">
        <div className="lg:col-span-12">
          <DashboardKpiStrip data={data} locale={locale} />
        </div>
        {/* The top block is two rows of cards that share each row's height, never a tall stack
            beside a short card: a stack's height is the sum of three data-driven cards, so it could
            never line up with Caja. Punctuality pairs with Caja because its donut flexes to absorb
            Caja's variable height; budget and rank are both "progress toward a target" and pair as
            halves, with budget taking the whole row while the progression layer is switched off. */}
        <div className="lg:col-span-8 lg:self-stretch">
          <DashboardCashZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-4 lg:self-stretch">
          <DashboardPunctualityZone data={data} locale={locale} />
        </div>
        <div className={cn("lg:self-stretch", showProgressWidget ? "lg:col-span-6" : "lg:col-span-12")}>
          <DashboardBudgetZone data={data} locale={locale} />
        </div>
        {showProgressWidget && (
          <div className="lg:col-span-6 lg:self-stretch">
            <DashboardProgressWidget locale={locale} summary={progressSummary} medals={progressMedals} />
          </div>
        )}
        <div className="lg:col-span-12">
          <DashboardTrendsSection data={data} locale={locale} selection={rangeSelection} />
        </div>
        <div className="lg:col-span-6">
          <DashboardActivityZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-6">
          <DashboardUpcomingPaymentsZone data={data} locale={locale} />
        </div>
        <div className="lg:col-span-12">
          <DashboardCollectionZone data={data} locale={locale} storesHref={storesHref} />
        </div>
      </div>
    </div>
  );
}
