import { getTranslations } from "next-intl/server";
import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/seo";
import { getSession } from "@/lib/auth/auth-server";
import { redirect } from "next/navigation";
import { getOrderableStores } from "@/lib/data/stores/storeQueries";
import { listActiveStoreProductTypeKeysCached } from "@/lib/data/catalog/storeProductTypeQueries";
import { getUserCurrencyContext } from "@/lib/data/user-settings/userSettingsQueries";
import { createOrderAction } from "../_actions/orderActions";
import OrderCreateEmptyStores from "../_components/share/OrderCreateEmptyStores";
import OrderForm from "../_components/share/OrderForm";

type Props = {
  params: Promise<{ locale: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata({
    locale,
    namespace: "orders",
    pathSegment: "orders",
    titleKey: "create.title",
  });
}

export default async function OrdersNewPage({ params }: Props) {
  const { locale } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;

  await getTranslations({ locale, namespace: "orders" });

  const [stores, productTypeRows, user] = await Promise.all([
    getOrderableStores(userId),
    listActiveStoreProductTypeKeysCached(),
    getUserCurrencyContext(userId),
  ]);

  const productTypeKeys = productTypeRows.map((r) => r.key);

  if (stores.length === 0) {
    return <OrderCreateEmptyStores />;
  }

  return (
    <OrderForm
      key={userId}
      mode="create"
      userId={userId}
      stores={stores}
      productTypeKeys={productTypeKeys}
      baseCurrencyCode={user?.baseCurrencyCode ?? null}
      action={createOrderAction}
    />
  );
}
