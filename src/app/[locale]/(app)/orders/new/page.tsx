import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/auth-server";
import { getOrderableStores } from "@/lib/data/stores/storeQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { ROUTES } from "@/lib/constants";
import { buildPageMetadata } from "@/lib/seo";
import { createOrderAction } from "../_actions/orderActions";
import ProductForm from "../_components/share/ProductForm";

type Props = { params: Promise<{ locale: string }>; searchParams: Promise<{ store?: string }> };

export async function generateMetadata({ params }: Props) {
  return buildPageMetadata({
    locale: (await params).locale,
    namespace: "orders",
    pathSegment: "orders",
    titleKey: "products.manualTitle",
  });
}

export default async function NewProductsPage({ params, searchParams }: Props) {
  const { locale } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const [stores, types, preferences, tTypes, query] = await Promise.all([
    getOrderableStores(userId),
    listActiveStoreProductTypeKeysCached(),
    getCollectorPreferencesSnapshot(userId),
    getTranslations({ locale, namespace: "storeProductTypes" }),
    searchParams,
  ]);
  return (
    <ProductForm
      key={userId}
      userId={userId}
      stores={stores}
      initialStoreId={stores.find((store) => store.id === query.store)?.id}
      baseCurrencyCode={preferences?.baseCurrencyCode ?? null}
      today={getTodayStart(new Date(), preferences?.timezone)}
      productTypes={types.map(({ key }) => ({ value: key, label: tTypes.has(key) ? tTypes(key) : key }))}
      returnTo={`/${locale}${ROUTES.ordersPending}`}
      action={createOrderAction}
    />
  );
}
