import { useTranslations } from "next-intl";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import Button from "@/components/core/Button/Button";
import Input from "@/components/core/Input";
import { getIsAdmin, getSession } from "@/lib/auth/auth-server";
import { getProductsByStore } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { listOrdersPendingFxReconciliation } from "@/lib/data/orders/orderQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getImageIntakeQuotaSnapshotCached } from "@/lib/data/imageIntake/imageIntakeQuotaQueries";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { buildPageMetadata } from "@/lib/seo";
import AddPurchaseButton from "../_components/AddPurchaseButton";
import FxAnnouncer from "./_components/FxAnnouncer";
import StoreGroupedView from "./_components/StoreGroupedView";
import { parseProductListing, productListingHref, PRODUCT_VIEWS } from "./_utils/productListing";

type Props = {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return buildPageMetadata({
    locale: (await params).locale,
    namespace: "orders",
    pathSegment: "orders",
    titleKey: "products.title",
  });
}

export default async function OrdersPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const filters = parseProductListing(await searchParams);
  const [groups, preferences, photoCounter] = await Promise.all([
    getProductsByStore(userId, filters.view, filters.query),
    getCollectorPreferencesSnapshot(userId),
    getImageIntakeQuotaSnapshotCached(userId, getIsAdmin(session)),
  ]);
  const baseCurrencyCode = preferences?.baseCurrencyCode ?? null;
  const today = getTodayStart(new Date(), preferences?.timezone);
  const fxProducts =
    filters.fx && baseCurrencyCode ? await listOrdersPendingFxReconciliation(userId, baseCurrencyCode) : [];
  const pendingFxIds = new Set(fxProducts.map((product) => product.id));
  const visibleGroups = groups
    .filter(({ store }) => !filters.store || filters.store === store.id)
    .map(({ store, debts, products, credits }) => ({
      credits,
      store,
      debts,
      products: products
        .map((p) => ({
          ...p,
          isParcelWindow: p.deliveryState === "IN_TRANSIT",
          deliveryState:
            p.deliveryState === "ARRIVED_AT_STORE"
              ? ("arrived_at_store" as const)
              : mapToItemDeliveryState(p.deliveryState),
          expectedDeliveryFrom:
            p.deliveryState === "IN_TRANSIT" ? (p.delivery?.expectedArrivalFrom ?? null) : p.expectedDeliveryFrom,
          expectedDeliveryTo:
            p.deliveryState === "IN_TRANSIT" ? (p.delivery?.expectedArrivalTo ?? null) : p.expectedDeliveryTo,
        }))
        .filter(
          (p) =>
            (!filters.balance || p.balance > 0) &&
            (!filters.overdue || resolveArrivalState(p, today) === "overdue") &&
            (!filters.fx || pendingFxIds.has(p.id)) &&
            (!filters.productType || p.productTypeKey === filters.productType),
        )
        .map(
          ({
            id,
            name,
            quantity,
            purchaseDate,
            expectedDeliveryFrom,
            expectedDeliveryTo,
            currencyCode,
            paid,
            balance,
            isEstimated,
            delivery,
            deliveryState,
            readyAtStore,
            cancellationDisposition,
          }) => ({
            id,
            name,
            quantity,
            purchaseDate,
            expectedDeliveryFrom,
            expectedDeliveryTo,
            currencyCode,
            paid,
            balance,
            isEstimated,
            deliveryId: delivery?.id,
            isParcelWindow: deliveryState === "in_transit",
            deliveryState,
            readyAtStore: Boolean(readyAtStore),
            cancellationDisposition,
          }),
        ),
    }))
    .filter(({ products }) => products.length > 0);
  const returnTo = productListingHref(locale, filters);
  return (
    <section className="space-y-5">
      <ListingControls locale={locale} filters={filters}>
        <AddPurchaseButton
          locale={locale}
          source="products"
          photoCounter={photoCounter}
          className="hidden lg:inline-flex"
        />
      </ListingControls>
      <FxAnnouncer count={fxProducts.length} baseCurrencyCode={baseCurrencyCode} orders={fxProducts} />
      <StoreGroupedView
        key={returnTo}
        groups={visibleGroups}
        view={filters.view}
        matching={Boolean(
          filters.query || filters.store || filters.balance || filters.overdue || filters.fx || filters.productType,
        )}
        returnTo={returnTo}
        locale={locale}
        today={today}
        baseCurrencyCode={baseCurrencyCode}
      />
    </section>
  );
}

function ListingControls({
  locale,
  filters,
  children,
}: {
  locale: string;
  filters: ReturnType<typeof parseProductListing>;
  children: React.ReactNode;
}) {
  const t = useTranslations("orders.products");
  const action = `/${locale}${ROUTES.orders}`;
  const scope = { ...filters, balance: false, overdue: false, fx: false };
  const scoped = Boolean(filters.store || filters.balance || filters.overdue || filters.fx || filters.productType);
  const searchParams = new URLSearchParams(productListingHref(locale, { ...filters, query: "" }).split("?")[1]);
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-title [font-size:var(--text-display)] [font-weight:var(--font-weight-title)]">
          {t("title")}
        </h1>
        {children}
      </header>
      <nav aria-label={t("status")} className="flex flex-wrap gap-1">
        {PRODUCT_VIEWS.map((view) => (
          <Button
            key={view}
            as="a"
            href={productListingHref(locale, view === filters.view ? filters : { ...scope, view })}
            aria-current={filters.view === view ? "page" : undefined}
            variant={filters.view === view ? "secondary" : "ghost"}
            size="sm"
            data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_VIEW_SELECTED}
            data-ph-props={JSON.stringify({ view })}
          >
            {t(view)}
          </Button>
        ))}
      </nav>
      <form action={action} className="flex flex-wrap items-end gap-2">
        {[...searchParams].map(([key, value]) => (
          <input key={key} type="hidden" name={key} value={value} />
        ))}
        <div className="min-w-48 flex-1 sm:max-w-sm">
          <Input
            name="q"
            type="search"
            aria-label={t("search")}
            placeholder={t("search")}
            defaultValue={filters.query}
            maxLength={150}
          />
        </div>
        <Button type="submit" variant="secondary" data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_SEARCHED}>
          {t("searchButton")}
        </Button>
        {(scoped || filters.query) && (
          <Button
            as="a"
            href={productListingHref(locale, { ...parseProductListing({}), view: filters.view })}
            variant="ghost"
          >
            {t("clear")}
          </Button>
        )}
      </form>
    </>
  );
}
