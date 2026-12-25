import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import { OrderItemDeliveryState } from "@/types/productStatus";
import type { ItemDeliveryState } from "./orderState";

export type ParcelWindow = { expectedArrivalFrom: Date | null; expectedArrivalTo: Date | null };

type ProductArrivalInput = {
  deliveryState: OrderItemDeliveryState;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  /** The live delivery's own dates, when there is one. */
  parcel?: ParcelWindow | null;
};

/**
 * What `resolveArrivalState` needs to say whether a product is late: once it is on its way the
 * parcel's dates replace the store's forecast. Shared by the Orders list and the late count, so the
 * number and the rows behind it cannot disagree.
 */
export function resolveProductArrival(product: ProductArrivalInput): {
  deliveryState: ItemDeliveryState;
  isParcelWindow: boolean;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
} {
  const isParcelWindow = product.deliveryState === OrderItemDeliveryState.IN_TRANSIT;
  return {
    deliveryState:
      product.deliveryState === OrderItemDeliveryState.ARRIVED_AT_STORE
        ? "arrived_at_store"
        : mapToItemDeliveryState(product.deliveryState),
    isParcelWindow,
    expectedDeliveryFrom: isParcelWindow ? (product.parcel?.expectedArrivalFrom ?? null) : product.expectedDeliveryFrom,
    expectedDeliveryTo: isParcelWindow ? (product.parcel?.expectedArrivalTo ?? null) : product.expectedDeliveryTo,
  };
}
