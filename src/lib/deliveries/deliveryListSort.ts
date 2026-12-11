export const DELIVERY_LIST_SORT_VALUES = ["oldest", "recent", "eta-asc", "store-asc", "store-desc"] as const;

export type DeliveryListSort = (typeof DELIVERY_LIST_SORT_VALUES)[number];

/** Most recently received deliveries first. */
export const DEFAULT_DELIVERY_LIST_SORT: DeliveryListSort = "recent";
