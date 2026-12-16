import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { getSession } from "@/lib/auth/auth-server";
import { ROUTES } from "@/lib/constants";
import { readProducts } from "@/lib/data/orders/productQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { buildPageMetadata } from "@/lib/seo";
import { editOrderAction } from "../../_actions/orderActions";
import ProductForm from "../../_components/share/ProductForm";
import { productDetailView } from "../../_types/productDetail";
import { productDetailHref } from "../../_utils/productListing";
import LegacyOrderRedirect from "../page";

type Props = { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ returnTo?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return buildPageMetadata({
    locale: (await params).locale,
    namespace: "orders",
    pathSegment: "orders",
    titleKey: "products.editTitle",
  });
}

/**
 * The full-page edit form of one product, opened from the product modal. A product protected by a
 * delivery or a cancellation has nothing to edit, and an id that is not a product (an old order or
 * batch link) goes through the legacy redirect instead.
 */
export default async function ProductEditPage({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const [[product], types, preferences, query] = await Promise.all([
    readProducts(userId, { id }),
    listActiveStoreProductTypeKeysCached(),
    getCollectorPreferencesSnapshot(userId),
    searchParams,
  ]);
  if (!product) {
    await LegacyOrderRedirect({ params, searchParams });
    return null;
  }

  const tTypes = await getTranslations({ locale, namespace: "storeProductTypes" });
  const detailHref = productDetailHref(locale, {
    id: product.id,
    storeId: product.storeId,
    view: productDetailView(product),
  });
  const ordersBase = `/${locale}${ROUTES.orders}`;
  const requested = typeof query.returnTo === "string" ? query.returnTo : "";
  const back = requested === ordersBase || requested.startsWith(`${ordersBase}?`) ? requested : detailHref;
  if (product.delivery || product.cancelledAt) redirect(back);

  return (
    <ProductForm
      key={`${userId}:${id}`}
      userId={userId}
      returnTo={back}
      stores={[{ id: product.store.id, name: product.store.name, logoUrl: product.store.logoUrl }]}
      productTypes={types.map(({ key }) => ({ value: key, label: tTypes.has(key) ? tTypes(key) : key }))}
      today={getTodayStart(new Date(), preferences?.timezone)}
      baseCurrencyCode={preferences?.baseCurrencyCode ?? null}
      product={{
        id: product.id,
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
        paid: product.paid,
      }}
      action={editOrderAction.bind(null, id)}
    />
  );
}
