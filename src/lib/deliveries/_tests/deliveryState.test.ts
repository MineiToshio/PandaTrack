import { describe, expect, it } from "vitest";
import { OrderItemDeliveryState } from "@/types/productStatus";
import { isEligibleForDelivery, mapToItemDeliveryState } from "../deliveryState";

describe("mapToItemDeliveryState", () => {
  it("maps NONE to 'open'", () => {
    expect(mapToItemDeliveryState(OrderItemDeliveryState.NONE)).toBe("open");
  });

  it("maps ARRIVED_AT_STORE to 'open'", () => {
    expect(mapToItemDeliveryState(OrderItemDeliveryState.ARRIVED_AT_STORE)).toBe("open");
  });

  it("maps IN_TRANSIT to 'in_transit'", () => {
    expect(mapToItemDeliveryState(OrderItemDeliveryState.IN_TRANSIT)).toBe("in_transit");
  });

  it("maps DELIVERED to 'delivered'", () => {
    expect(mapToItemDeliveryState(OrderItemDeliveryState.DELIVERED)).toBe("delivered");
  });
});

describe("isEligibleForDelivery", () => {
  it("returns true for NONE", () => {
    expect(isEligibleForDelivery(OrderItemDeliveryState.NONE)).toBe(true);
  });

  it("returns true for ARRIVED_AT_STORE", () => {
    expect(isEligibleForDelivery(OrderItemDeliveryState.ARRIVED_AT_STORE)).toBe(true);
  });

  it("returns false for IN_TRANSIT", () => {
    expect(isEligibleForDelivery(OrderItemDeliveryState.IN_TRANSIT)).toBe(false);
  });

  it("returns false for DELIVERED", () => {
    expect(isEligibleForDelivery(OrderItemDeliveryState.DELIVERED)).toBe(false);
  });
});
