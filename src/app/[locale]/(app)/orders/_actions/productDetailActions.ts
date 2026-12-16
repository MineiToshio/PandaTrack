"use server";

import * as Sentry from "@sentry/nextjs";
import { getSession } from "@/lib/auth/auth-server";
import { readProducts } from "@/lib/data/orders/productQueries";
import { getAvailableStoreCredits } from "@/lib/data/orders/storePaymentQueries";
import { orderReactivateSchema } from "@/lib/orders/orderValidation";
import type { ProductDetail } from "../_types/productDetail";
import { toProductDetail } from "../_utils/productDetail";

type ProductDetailResult =
  | { ok: true; product: ProductDetail }
  | { ok: false; error: "unauthorized" | "validation" | "not_found" | "server_error" };

/**
 * Read-only: the product the Orders modal opens. Uses the same ledger read the full-page detail
 * used, plus the dated store credit the "Pagué el saldo" flow may apply first.
 */
export async function getProductDetailAction(productId: string): Promise<ProductDetailResult> {
  const session = await getSession();
  if (!session?.user?.id) return { ok: false, error: "unauthorized" };
  const userId = session.user.id;

  const parsed = orderReactivateSchema.shape.orderId.safeParse(productId);
  if (!parsed.success) return { ok: false, error: "validation" };

  try {
    const [product] = await readProducts(userId, { id: parsed.data });
    if (!product) return { ok: false, error: "not_found" };
    const credits =
      !product.cancelledAt && product.balance > 0
        ? await getAvailableStoreCredits(userId, product.storeId, product.currencyCode)
        : [];
    return { ok: true, product: toProductDetail(product, credits) };
  } catch (error) {
    Sentry.captureException(error);
    return { ok: false, error: "server_error" };
  }
}
