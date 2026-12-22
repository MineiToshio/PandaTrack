/** Computed from the product and its current delivery membership. */
export const OrderStatus = {
  OPEN: "OPEN",
  IN_TRANSIT: "IN_TRANSIT",
  COMPLETED: "COMPLETED",
  CANCELLED: "CANCELLED",
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const OrderItemDeliveryState = {
  NONE: "NONE",
  ARRIVED_AT_STORE: "ARRIVED_AT_STORE",
  IN_TRANSIT: "IN_TRANSIT",
  DELIVERED: "DELIVERED",
} as const;
export type OrderItemDeliveryState = (typeof OrderItemDeliveryState)[keyof typeof OrderItemDeliveryState];
