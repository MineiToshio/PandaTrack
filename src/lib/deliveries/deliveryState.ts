import { OrderItemDeliveryState } from "@/types/productStatus";
import type { ItemDeliveryState } from "@/lib/orders/orderState";

export function mapToItemDeliveryState(state: OrderItemDeliveryState): ItemDeliveryState {
  switch (state) {
    case OrderItemDeliveryState.IN_TRANSIT:
      return "in_transit";
    case OrderItemDeliveryState.DELIVERED:
      return "delivered";
    case OrderItemDeliveryState.NONE:
    case OrderItemDeliveryState.ARRIVED_AT_STORE:
      return "open";
  }
}

/**
 * Returns the set of item states that are eligible for delivery selection.
 * Eligible: NONE or ARRIVED_AT_STORE.
 * Ineligible (excluded from selection, not shown as disabled): IN_TRANSIT, DELIVERED.
 */
export function isEligibleForDelivery(state: OrderItemDeliveryState): boolean {
  return state === OrderItemDeliveryState.NONE || state === OrderItemDeliveryState.ARRIVED_AT_STORE;
}
