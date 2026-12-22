import { describe, expect, it } from "vitest";
import { isOrderArrivalObserved } from "../orderDerivedState";
describe("isOrderArrivalObserved", () => {
  it("is false for an order with no products at all", () => {
    // An empty `every` is `true`, and answering `true` here would clear the overdue flag on the
    // emptiest orders there are rather than on the ones whose products were seen arriving.
    expect(isOrderArrivalObserved([])).toBe(false);
  });

  it("is true only once every product has left `open`", () => {
    expect(isOrderArrivalObserved([{ deliveryState: "arrived_at_store" }, { deliveryState: "open" }])).toBe(false);
    expect(isOrderArrivalObserved([{ deliveryState: "arrived_at_store" }, { deliveryState: "in_transit" }])).toBe(true);
  });
});
