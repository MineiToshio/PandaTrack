import type { Product } from "@/lib/data/orders/productQueries";
import type { StorePaymentRemainder } from "@/lib/data/orders/storePaymentQueries";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import type { LatestProduct } from "@/lib/orders/payProductsSeed";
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
      status: product.store.status,
      removalReason: product.store.removalReason,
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
          expectedArrivalFrom: product.delivery.expectedArrivalFrom,
          expectedArrivalTo: product.delivery.expectedArrivalTo,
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
        shared: allocation.payment.amount !== allocation.amountMinor,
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

/** The open product as the payment screen lists it, by the rules of `getPayableProducts`. */
export function toLatestProduct(product: ProductDetail): LatestProduct {
  const isUnpriced = product.unitPrice === null && product.isEstimated && product.lineTotal === 0;
  const parcel = product.deliveryState === "IN_TRANSIT" ? product.delivery : null;
  return {
    // The detail brings the credits in the currency of the product.
    unassignedMinor: product.credits.reduce((total, { remainderMinor }) => total + remainderMinor, 0),
    product: {
      id: product.id,
      name: product.name,
      quantity: product.quantity,
      currencyCode: product.currencyCode,
      lineTotalMinor: isUnpriced ? null : product.lineTotal,
      paidMinor: product.paid,
      isEstimated: product.isEstimated,
      canEditPrice: !product.delivery,
      isReceived: product.deliveryState === "DELIVERED",
      deliveryState:
        product.deliveryState === "ARRIVED_AT_STORE"
          ? "arrived_at_store"
          : mapToItemDeliveryState(product.deliveryState),
      purchaseDate: product.purchaseDate,
      expectedDeliveryFrom: parcel ? parcel.expectedArrivalFrom : product.expectedDeliveryFrom,
      expectedDeliveryTo: parcel ? parcel.expectedArrivalTo : product.expectedDeliveryTo,
    },
  };
}
