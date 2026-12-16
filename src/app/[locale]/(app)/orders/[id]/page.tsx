import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/auth-server";
import { ROUTES } from "@/lib/constants";
import { readProducts } from "@/lib/data/orders/productQueries";
import { productDetailView } from "../_types/productDetail";
import { productDetailHref, withProductDetail } from "../_utils/productListing";

type Props = { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ returnTo?: string }> };

export default async function LegacyOrderRedirect({ params, searchParams }: Props) {
  const { locale, id } = await params;
  const session = await getSession();
  if (!session?.user?.id) redirect(`/${locale}/sign-in`);
  const base = `/${locale}${ROUTES.orders}`;
  const products = await readProducts(session.user.id, { OR: [{ id }, { batchId: id }] });
  const product = products.find((row) => row.id === id) ?? (products.length === 1 ? products[0] : undefined);
  const { returnTo } = await searchParams;
  const back =
    typeof returnTo === "string"
      ? returnTo.startsWith("/") && !returnTo.startsWith(`/${locale}/`)
        ? `/${locale}${returnTo}`
        : returnTo
      : "";
  const backIsList = back === base || back.startsWith(`${base}?`);
  if (product) {
    redirect(
      backIsList
        ? withProductDetail(back, product.id)
        : productDetailHref(locale, { id: product.id, storeId: product.storeId, view: productDetailView(product) }),
    );
  }
  const store = products[0]?.storeId;
  if (store) {
    const view = products.every((row) => row.cancelledAt)
      ? "cancelled"
      : products.every((row) => row.cancelledAt || row.deliveryState === "DELIVERED")
        ? "received"
        : "pending";
    redirect(`${base}?store=${encodeURIComponent(store)}&view=${view}`);
  }
  if (backIsList) redirect(back);
  redirect(base);
}
