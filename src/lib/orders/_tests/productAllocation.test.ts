import { describe, expect, it } from "vitest";
import { allocateConvertedMinor, allocateProducts, apportion } from "../productAllocation";

const product = (id: string, unitPrice: number | null, quantity = 1) => ({ id, unitPrice, quantity });
const payment = (id: string, amountMinor: number, orderItemId: string | null = null) => ({
  id,
  amountMinor,
  orderItemId,
});

describe("product allocation", () => {
  it("assigns only the largest remainders and breaks ties in position order", () => {
    expect(apportion(5, [1, 2, 3])).toEqual([1, 2, 2]);
    expect(apportion(2, [1, 1, 1])).toEqual([1, 1, 0]);
    expect(apportion(2000000001, [2000000000, 2000000001])).toEqual([1000000000, 1000000001]);
  });

  it("rounds FX once for the period and distributes the residual in position order", () => {
    expect(allocateConvertedMinor([1, 1, 1], 3.5)).toEqual([4, 4, 3]);
    expect(allocateConvertedMinor([0, 0], 3.5)).toEqual([0, 0]);
  });

  it("uses quantity and spreads shared charges without changing the original prices", () => {
    expect(allocateProducts(101, "PEN", [product("a", 10, 2), product("b", 10)], []).totals).toEqual([67, 34]);
  });

  it("divides unknown weights equally by line, including only the residual when some prices exist", () => {
    const items = [product("a", null, 2), product("b", null)];
    expect(allocateProducts(7, "USD", items, []).totals).toEqual([4, 3]);
    expect(allocateProducts(12, "PEN", [...items, product("c", 5)], []).totals).toEqual([4, 3, 5]);
    expect(allocateProducts(5, "PEN", [...items, product("c", 5)], []).totals).toEqual([2, 2, 1]);
  });

  it.each(["CLP", "JPY", "KRW"])("keeps both cost and payments in whole %s", (code) => {
    const items = [product("a", null), product("b", null)];
    const result = allocateProducts(500, code, items, [payment("p", 300)]);
    expect(result.totals).toEqual([300, 200]);
    expect(result.remaining).toEqual([100, 100]);
    expect(() => allocateProducts(501, code, items, [])).toThrow();
    expect(() => allocateProducts(500, code, items, [payment("p", 1)])).toThrow();
  });

  it("reserves explicit money first, then recomputes capacity after each rounded payment", () => {
    const result = allocateProducts(
      6,
      "PEN",
      [product("a", 3), product("b", 3)],
      [payment("first", 1), payment("second", 1), payment("third", 2), payment("explicit", 2, "a")],
    );
    expect(result.destinations.map((row) => [row.allocationId, row.purchasedProductId, row.amountMinor])).toEqual([
      ["explicit", "a", 2],
      ["first", "b", 1],
      ["second", "b", 1],
      ["third", "a", 1],
      ["third", "b", 1],
    ]);
    expect(result.remaining).toEqual([0, 0]);
  });

  it("leaves the received product's own debt in place even if the pending product is paid", () => {
    const items = [product("received", 100), product("pending", 100)];
    const result = allocateProducts(200, "PEN", items, [payment("p", 100, "pending")]);
    expect(result.totals).toEqual([100, 100]);
    expect(result.remaining).toEqual([100, 0]);
    expect(() => allocateProducts(200, "PEN", items, [payment("p", 101, "pending")])).toThrow();
  });

  it("refuses empty batches, foreign destinations and overpayment", () => {
    const items = [product("a", 10)];
    expect(() => allocateProducts(10, "PEN", [], [])).toThrow();
    expect(() => allocateProducts(10, "PEN", items, [payment("p", 3, "b")])).toThrow();
    expect(() => allocateProducts(10, "PEN", items, [payment("p", 11)])).toThrow();
  });
});
