import { getTranslations } from "next-intl/server";
import { notFound, redirect } from "next/navigation";
import BackNavLink from "@/components/core/BackNavLink";
import Chip from "@/components/core/Chip";
import { getSession } from "@/lib/auth/auth-server";
import { ROUTES } from "@/lib/constants";
import { formatAmountWithSymbol } from "@/lib/currency";
import { getAvailableStoreCredits } from "@/lib/data/orders/storePaymentQueries";
import { readProducts } from "@/lib/data/orders/productQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { formatDomainShortDate } from "@/lib/domainDate";
import ProductForm from "../../_components/share/ProductForm";
import ProductDetailActions from "./_components/ProductDetailActions";
import { editOrderAction } from "../../_actions/orderActions";

type Props = { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ returnTo?: string }> };

export default async function ProductPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const [[product], types, preferences, t, tTypes, query] = await Promise.all([
    readProducts(userId, { id }),
    listActiveStoreProductTypeKeysCached(),
    getCollectorPreferencesSnapshot(userId),
    getTranslations({ locale, namespace: "orders.products" }),
    getTranslations({ locale, namespace: "storeProductTypes" }),
    searchParams,
  ]);
  if (!product) notFound();
  const today = getTodayStart(new Date(), preferences?.timezone);
  const credits = !product.cancelledAt && product.balance > 0
    ? await getAvailableStoreCredits(userId, product.storeId, product.currencyCode)
    : [];
  const base = `/${locale}${ROUTES.orders}`;
  const requested = typeof query.returnTo === "string" ? query.returnTo : "";
  const dashboard = `/${locale}${ROUTES.dashboard}`;
  const view = product.cancelledAt ? "cancelled" : product.deliveryState === "DELIVERED" ? "received" : "pending";
  const back =
    requested === base || requested.startsWith(`${base}?`) || requested === dashboard
      ? requested
      : `${base}?view=${view}&store=${encodeURIComponent(product.storeId)}`;
  const money = (value: number) => formatAmountWithSymbol(value, product.currencyCode, locale);
  const from = product.expectedDeliveryFrom ? formatDomainShortDate(product.expectedDeliveryFrom, locale) : null;
  const to = product.expectedDeliveryTo ? formatDomainShortDate(product.expectedDeliveryTo, locale) : null;
  const arrival = from && to && from !== to ? t("arrivalRange", { from, to }) : from || to || t("unspecified");

  return (
    <section className="mx-auto max-w-3xl space-y-5">
      <BackNavLink href={back}>{t(back === dashboard ? "backToDashboard" : "backToOrders")}</BackNavLink>
      <header>
        <h1 className="text-title [font-size:var(--text-display)] [font-weight:var(--font-weight-title)] break-words">
          {product.name}
        </h1>
        <p className="text-text-muted">{product.store.name}</p>
      </header>
      <div className="border-border space-y-3 rounded-[var(--radius-xl)] border bg-[var(--surface)] p-4">
        <div className="flex flex-wrap gap-2">
          <Chip>{t(view)}</Chip>
          {product.isEstimated && <Chip>{t("estimated")}</Chip>}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
          <div>
            <dt className="text-text-muted">{t("purchaseDate")}</dt>
            <dd>{formatDomainShortDate(product.purchaseDate, locale)}</dd>
          </div>
          <div>
            <dt className="text-text-muted">{t("arrivalWindow")}</dt>
            <dd>{arrival}</dd>
          </div>
          <div>
            <dt className="text-text-muted">{t("total")}</dt>
            <dd>{money(product.lineTotal)}</dd>
          </div>
          <div>
            <dt className="text-text-muted">{t("paid")}</dt>
            <dd>{money(product.paid)}</dd>
          </div>
          {view !== "cancelled" && (
            <div>
              <dt className="text-text-muted">{t("balance")}</dt>
              <dd>{money(product.balance)}</dd>
            </div>
          )}
          {product.cancellationDisposition && (
            <div>
              <dt className="text-text-muted">{t("disposition")}</dt>
              <dd>{t(product.cancellationDisposition === "LOST" ? "lost" : "credit")}</dd>
            </div>
          )}
        </dl>
        {product.cancelledAt && product.cancellationReason && <p>{product.cancellationReason}</p>}
        {product.delivery && (
          <a
            className="text-link inline-block hover:underline"
            href={`/${locale}${ROUTES.deliveries}/${product.delivery.id}`}
          >
            {t("viewDelivery")}
          </a>
        )}
        {(product.delivery || product.cancelledAt) && product.note && (
          <p className="break-words whitespace-pre-wrap">{product.note}</p>
        )}
      </div>
      <ProductDetailActions
        key={product.id}
        product={{
          id: product.id,
          storeId: product.storeId,
          name: product.name,
          purchaseDate: product.purchaseDate,
          currencyCode: product.currencyCode,
          paid: product.paid,
          balance: product.balance,
          isEstimated: product.isEstimated,
          cancelled: Boolean(product.cancelledAt),
          hasDelivery: Boolean(product.delivery),
        }}
        credits={credits}
        today={today}
        locale={locale}
      />
      {!product.delivery && !product.cancelledAt && (
        <ProductForm
          key={`${userId}:${id}`}
          userId={userId}
          returnTo={back}
          stores={[product.store]}
          productTypes={types.map(({ key }) => ({ value: key, label: tTypes.has(key) ? tTypes(key) : key }))}
          today={today}
          baseCurrencyCode={preferences?.baseCurrencyCode ?? null}
          product={{
            id,
            name: product.name,
            purchaseDate: product.purchaseDate,
            storeId: product.storeId,
            expectedDeliveryFrom: product.expectedDeliveryFrom,
            expectedDeliveryTo: product.expectedDeliveryTo,
            currencyCode: product.currencyCode,
            exchangeRate:
              product.exchangeRate == null || product.exchangeRateBaseCode !== preferences?.baseCurrencyCode
                ? null
                : Number(product.exchangeRate),
            lineTotal: product.lineTotal,
            quantity: product.quantity,
            unitPrice: product.unitPrice,
            productTypeKey: product.productTypeKey,
            note: product.note,
          }}
          action={editOrderAction.bind(null, id)}
        />
      )}
    </section>
  );
}
