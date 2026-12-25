import * as Sentry from "@sentry/nextjs";
import { getExpectedUserId } from "@/lib/auth/expectedUser";
import { getPayableProducts } from "@/lib/data/orders/productPaymentQueries";
import { EXPECTED_ACCOUNT_HEADER } from "@/lib/orders/payableProductsRequest";
import type { PayableProductsResult } from "@/lib/orders/payProducts.types";
import { paymentStoreIdSchema } from "@/lib/orders/payProductsValidation";

function answer(result: PayableProductsResult, status = 200): Response {
  return Response.json(result, { status, headers: { "Cache-Control": "private, no-store" } });
}

/**
 * What the signed-in collector can pay in one store.
 *
 * Not a Server Action because it runs underneath a screen that can already send a payment. The
 * router queues Server Actions, so the payment would wait for this read, and an abandoned read could
 * not be aborted. A store with nothing of the collector's answers `null`, whoever else has it.
 */
export async function GET(request: Request, { params }: { params: Promise<{ storeId: string }> }): Promise<Response> {
  try {
    const userId = await getExpectedUserId(request.headers.get(EXPECTED_ACCOUNT_HEADER));
    if (!userId) return answer({ ok: false, error: "unauthorized" }, 401);
    const storeId = paymentStoreIdSchema.safeParse((await params).storeId);
    if (!storeId.success) return answer({ ok: false, error: "server_error" }, 400);
    return answer({ ok: true, store: await getPayableProducts(userId, storeId.data) });
  } catch (error) {
    Sentry.captureException(error, { tags: { feature: "product_payment", action: "read" } });
    return answer({ ok: false, error: "server_error" }, 500);
  }
}
