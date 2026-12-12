import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/auth-server";
import { ROUTES } from "@/lib/constants";
import { readProducts } from "@/lib/data/orders/productQueries";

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
  const query = back ? `?${new URLSearchParams({ returnTo: back })}` : "";
  if (product) redirect(`${base}/product/${product.id}${query}`);
  const store = products[0]?.storeId;
  if (store) {
    const view = products.every((row) => row.cancelledAt)
      ? "cancelled"
      : products.every((row) => row.cancelledAt || row.deliveryState === "DELIVERED")
        ? "received"
        : "pending";
    redirect(`${base}?store=${encodeURIComponent(store)}&view=${view}`);
  }
  if (back === base || back.startsWith(`${base}?`)) redirect(back);
  redirect(base);
}
