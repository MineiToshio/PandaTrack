import { Suspense } from "react";
import { useTranslations } from "next-intl";
import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SearchX, Store as StoreIcon } from "lucide-react";
import Button from "@/components/core/Button/Button";
import EmptyState from "@/components/modules/EmptyState";
import { getIsAdmin, getSession } from "@/lib/auth/auth-server";
import { getPendingProductsByStore, getProductListingFacets } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { getOrdersHeadingCounts, listOrdersPendingFxReconciliation } from "@/lib/data/orders/orderQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getImageIntakeQuotaSnapshotCached } from "@/lib/data/imageIntake/imageIntakeQuotaQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { ROUTES } from "@/lib/constants";
import { buildPageMetadata } from "@/lib/seo";
import { parseStoreViewSort, sortStoreGroups } from "@/lib/orders/storeViewSort";
import { filterStoreGroups } from "@/lib/orders/storeViewSearch";
import FxAnnouncer from "./_components/FxAnnouncer";
import StoreGroupedView from "./_components/StoreGroupedView";
import StoreGroupedViewLoadingSkeleton from "./_components/StoreGroupedViewLoadingSkeleton";
import StoreViewFilterChips from "./_components/StoreViewFilterChips";
import StoreViewToolbar from "./_components/StoreViewToolbar";
import ProductDetailProvider from "./_components/ProductDetail/ProductDetailProvider";
import {
  countProductListingFilters,
  PRODUCT_DETAIL_PARAM,
  parseProductListing,
  productListingHref,
} from "./_utils/productListing";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return buildPageMetadata({
    locale: (await params).locale,
    namespace: "orderListing",
    pathSegment: "orders",
    titleKey: "meta.title",
    descriptionKey: "meta.description",
  });
}

export default async function OrdersPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const [rawParams, photoCounter, facets, tTypes] = await Promise.all([
    searchParams,
    getImageIntakeQuotaSnapshotCached(userId, getIsAdmin(session)),
    getProductListingFacets(userId),
    getTranslations({ locale, namespace: "storeProductTypes" }),
  ]);
  const filters = parseProductListing(rawParams);
  const storeSort = parseStoreViewSort(rawParams.sort);
  const returnTo = productListingHref(locale, filters, storeSort);
  const productParam = rawParams[PRODUCT_DETAIL_PARAM];
  const initialProductId = typeof productParam === "string" && productParam ? productParam : null;
  const storeOptions = facets.stores.map((store) => ({ value: store.id, label: store.name }));
  const productTypeOptions = facets.productTypeKeys.map((key) => ({
    value: key,
    label: tTypes.has(key) ? tTypes(key) : key,
  }));

  return (
    <div className="text-foreground">
      <div className="space-y-5">
        <div className="hidden flex-wrap items-baseline gap-2.5 lg:flex">
          <OrdersHeading />
          <Suspense
            fallback={
              <span
                className="skeleton rounded-[6px]"
                style={{ width: 120, height: 16, display: "inline-block" }}
                aria-hidden
              />
            }
          >
            <OrdersHeadingCount locale={locale} userId={userId} />
          </Suspense>
        </div>
        <StoreViewToolbar
          locale={locale}
          photoCounter={photoCounter}
          storeSort={storeSort}
          storeQuery={filters.query}
          filters={filters}
          storeOptions={storeOptions}
          productTypeOptions={productTypeOptions}
        />
        <div className="flex items-center gap-3 empty:hidden">
          <StoreViewFilterChips
            locale={locale}
            filters={filters}
            storeSort={storeSort}
            storeOptions={storeOptions}
            productTypeOptions={productTypeOptions}
          />
        </div>
        <Suspense key={returnTo} fallback={<StoreViewFallback />}>
          <StoreViewDataSection
            locale={locale}
            userId={userId}
            filters={filters}
            storeSort={storeSort}
            returnTo={returnTo}
            initialProductId={initialProductId}
          />
        </Suspense>
      </div>
    </div>
  );
}

function OrdersHeading() {
  const t = useTranslations("orderListing");
  return (
    <h1 className="[font-size:var(--text-display)] [font-weight:var(--font-weight-title)] [color:var(--text-primary)]">
      {t("hero.title")}
    </h1>
  );
}

async function OrdersHeadingCount({ locale, userId }: { locale: string; userId: string }) {
  const [t, { activeCount, closedCount }] = await Promise.all([
    getTranslations({ locale, namespace: "orderListing" }),
    getOrdersHeadingCounts(userId),
  ]);
  return (
    <span className="[font-size:var(--text-caption)] [color:var(--text-muted)] tabular-nums">
      {t("heading.meta", { active: activeCount, closed: closedCount })}
    </span>
  );
}

function StoreViewFallback() {
  const t = useTranslations("components");
  return <StoreGroupedViewLoadingSkeleton loadingLabel={t("skeleton.loading")} />;
}

async function StoreViewDataSection({
  locale,
  userId,
  filters,
  storeSort,
  returnTo,
  initialProductId,
}: {
  locale: string;
  userId: string;
  filters: ReturnType<typeof parseProductListing>;
  storeSort: ReturnType<typeof parseStoreViewSort>;
  returnTo: string;
  initialProductId: string | null;
}) {
  const preferences = await getCollectorPreferencesSnapshot(userId);
  const baseCurrencyCode = preferences?.baseCurrencyCode ?? null;
  const today = getTodayStart(new Date(), preferences?.timezone);
  const fxProducts =
    filters.fx && baseCurrencyCode ? await listOrdersPendingFxReconciliation(userId, baseCurrencyCode) : [];
  const groupsRaw = await getPendingProductsByStore(userId, {
    ...filters,
    today,
    pendingFxIds: new Set(fxProducts.map((product) => product.id)),
  });
  const matched = filterStoreGroups(groupsRaw, filters.query);
  const scoped = countProductListingFilters(filters) > 0;
  const resetHref = filters.query
    ? productListingHref(locale, { ...filters, query: "" }, storeSort)
    : `/${locale}${ROUTES.orders}`;

  // The provider wraps the empty state too: a link from another screen can open a product that the
  // current scope does not list, and the modal still has to appear.
  return (
    <ProductDetailProvider initialProductId={initialProductId} locale={locale} today={today}>
      {filters.fx && <FxAnnouncer count={fxProducts.length} baseCurrencyCode={baseCurrencyCode} orders={fxProducts} />}
      {matched.length > 0 ? (
        <StoreGroupedView
          groups={sortStoreGroups(matched, storeSort)}
          locale={locale}
          returnTo={returnTo}
          baseCurrencyCode={baseCurrencyCode}
          today={today}
          storeSort={storeSort}
        />
      ) : (
        <StoreViewEmpty matching={Boolean(scoped || (groupsRaw.length && filters.query))} resetHref={resetHref} />
      )}
    </ProductDetailProvider>
  );
}

function StoreViewEmpty({ matching, resetHref }: { matching: boolean; resetHref: string }) {
  const t = useTranslations("orderListing");
  if (!matching) {
    return (
      <EmptyState
        appearance="card"
        headingAs="h2"
        icon={<StoreIcon width={28} height={28} />}
        iconTone="accent"
        title={t("storeView.empty.title")}
        subtitle={t("storeView.empty.description")}
      />
    );
  }
  return (
    <EmptyState
      appearance="card"
      headingAs="h2"
      icon={<SearchX width={28} height={28} />}
      iconTone="neutral"
      title={t("storeView.noResults.title")}
      subtitle={t("storeView.noResults.description")}
      actions={
        <Button as="a" href={resetHref} variant="ghost" size="md">
          {t("storeView.noResults.cta")}
        </Button>
      }
    />
  );
}
