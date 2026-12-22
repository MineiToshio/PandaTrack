import { describe, it, expect } from "vitest";
import { computeOrderEligibility } from "../orderLifecycle";
import type { ItemDeliveryState } from "../orderState";

function makeItems(states: ItemDeliveryState[]) {
  return states.map((deliveryState) => ({ deliveryState }));
}

describe("computeOrderEligibility", () => {
  it("returns no blockReason when eligible", () => {
    const result = computeOrderEligibility(makeItems(["open"]));
    expect(result.blockReason).toBeUndefined();
  });

  it("returns ITEMS_LINKED_TO_DELIVERY blockReason when blocked", () => {
    const result = computeOrderEligibility(makeItems(["in_transit"]));
    expect(result.blockReason).toBe("ITEMS_LINKED_TO_DELIVERY");
  });
});
