import type { Product } from "@/lib/data/orders/productQueries";
import type { StorePaymentRemainder } from "@/lib/data/orders/storePaymentQueries";
import type { ProductDetail } from "../_types/productDetail";

/**
 * Projects a ledger `Product` into the serializable shape the product modal renders. Payments are
 * listed newest first, which is the order the collector reads a history in.
 */
export function toProductDetail(product: Product, credits: StorePaymentRemainder[]): ProductDetail {
  return {
    id: product.id,
    name: product.name,
    quantity: product.quantity,
    productTypeKey: product.productTypeKey,
    store: {
      id: product.store.id,
      slug: product.store.slug,
      name: product.store.name,
      logoUrl: product.store.logoUrl,
    },
    currencyCode: product.currencyCode,
    lineTotal: product.lineTotal,
    unitPrice: product.unitPrice,
    paid: product.paid,
    balance: product.balance,
    isEstimated: product.isEstimated,
    purchaseDate: product.purchaseDate,
    expectedDeliveryFrom: product.expectedDeliveryFrom,
    expectedDeliveryTo: product.expectedDeliveryTo,
    deliveryState: product.deliveryState,
    delivery: product.delivery
      ? {
          id: product.delivery.id,
          status: product.delivery.status,
          deliveryDate: product.delivery.deliveryDate,
          receivedDate: product.delivery.receivedDate,
        }
      : null,
    cancelledAt: product.cancelledAt,
    cancellationReason: product.cancellationReason,
    cancellationDisposition: product.cancellationDisposition,
    note: product.note,
    payments: product.allocations
      .map((allocation) => ({
        id: allocation.id,
        paymentDate: allocation.payment.paymentDate,
        amountMinor: allocation.amountMinor,
        sourceAmountMinor: allocation.payment.amount,
        shared: allocation.split || allocation.payment.amount !== allocation.amountMinor,
        settledOnArrival: Boolean(allocation.payment.settledByDeliveryId),
      }))
      .sort((a, b) => b.paymentDate.getTime() - a.paymentDate.getTime()),
    credits: credits.map(({ currencyCode, paymentDate, remainderMinor }) => ({
      currencyCode,
      paymentDate,
      remainderMinor,
    })),
  };
}
