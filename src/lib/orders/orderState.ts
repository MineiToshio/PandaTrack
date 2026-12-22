/**
 * Product-level delivery milestone used for display purposes.
 * "arrived_at_store" and "open" both map to "open" for order-status derivation
 * — see mapToItemDeliveryState in src/lib/deliveries/deliveryState.ts.
 */
export type ItemDeliveryState = "open" | "arrived_at_store" | "in_transit" | "delivered";

/**
 * Products a new delivery could still take. The delivery domain expresses the same rule over the
 * persisted enum (`isEligibleForDelivery` in `src/lib/deliveries/deliveryState.ts`); this is its
 * counterpart for the display-level state the order surfaces carry, so no screen has to spell the
 * pair of literals out again and drift from it.
 */
export function isItemEligibleForDelivery(state: ItemDeliveryState): boolean {
  return state === "open" || state === "arrived_at_store";
}

/**
 * Derives hasUnpaidBalance from order totals and payment records.
 * Never persisted — computed at query time.
 */
export function deriveHasUnpaidBalance(totalCost: number, paymentsSum: number): boolean {
  return totalCost > paymentsSum;
}
