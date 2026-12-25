import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { buildPageMetadata } from "@/lib/seo";
import { getSession } from "@/lib/auth/auth-server";
import {
  getArrivalPaymentsByProduct,
  getDeliveryDetail,
  getEligibleProductsForStore,
} from "@/lib/data/deliveries/deliveryQueries";
import { safeRelativeReturnTo, withRelativeReturnTo } from "@/lib/navigation/safeRelativeReturnTo";
import { ROUTES } from "@/lib/constants";
import { getUserCurrencyContext } from "@/lib/data/user-settings/userSettingsQueries";
import SetHeaderTitle from "@/app/[locale]/(app)/_components/AppLayout/SetHeaderTitle";
import DeliveryForm from "../../_components/share/DeliveryForm";
import { correctArrivalAction } from "./_actions/correctArrivalAction";
import { editDeliveryAction } from "./_actions/editDeliveryAction";

type DeliveryEditPageProps = {
  params: Promise<{ locale: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: DeliveryEditPageProps): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata({
    locale,
    namespace: "deliveries",
    pathSegment: "deliveries",
    titleKey: "edit.metaTitle",
  });
}

export default async function DeliveryEditPage({ params, searchParams }: DeliveryEditPageProps) {
  const { locale, id } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const userId = session.user.id;
  const { returnTo } = await searchParams;
  const detailHref = withRelativeReturnTo(`/${locale}${ROUTES.deliveries}/${id}`, safeRelativeReturnTo(returnTo));

  const [delivery, user] = await Promise.all([getDeliveryDetail(id, userId), getUserCurrencyContext(userId)]);

  if (!delivery) notFound();

  // What is on its way is edited and what already arrived is corrected. A cancelled delivery is
  // neither: its detail explains what can still be done with it.
  if (delivery.status === "CANCELLED") {
    redirect(detailHref);
  }
  const receivedDate = delivery.status === "DELIVERED" ? delivery.receivedDate : null;

  // Eligible products for the store, re-including this delivery's own items.
  const [products, payments] = await Promise.all([
    getEligibleProductsForStore(delivery.store.id, userId, delivery.id),
    receivedDate ? getArrivalPaymentsByProduct(delivery.id, userId) : {},
  ]);
  const currentProductIds = delivery.sourceOrders.flatMap((group) => group.items.map((item) => item.id));

  return (
    <>
      <SetHeaderTitle title={delivery.humanReadableId} />
      <DeliveryForm
        action={receivedDate ? correctArrivalAction : editDeliveryAction}
        detailHref={detailHref}
        initialDelivery={{
          id: delivery.id,
          humanReadableId: delivery.humanReadableId,
          storeName: delivery.store.name,
          deliveryDate: delivery.deliveryDate,
          expectedArrivalFrom: delivery.expectedArrivalFrom,
          expectedArrivalTo: delivery.expectedArrivalTo,
          cost: delivery.cost,
          currencyCode: delivery.currencyCode,
          exchangeRate: delivery.exchangeRate,
          needsExchangeRateUpdate: delivery.needsExchangeRateUpdate,
          currentProductIds,
          ...(receivedDate ? { arrival: { receivedDate, payments } } : {}),
        }}
        products={products}
        baseCurrencyCode={user?.baseCurrencyCode ?? null}
      />
    </>
  );
}
