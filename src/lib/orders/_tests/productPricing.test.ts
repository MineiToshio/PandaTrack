import { describe, expect, it } from "vitest";
import { allocateProducts } from "../productAllocation";
import { describeUnpricedShare, findUncoveredLines } from "../productPricing";

type Line = [unitPrice: number | null, quantity?: number];

/** Amounts are written in major units, the way a collector reads them. */
function toLines(lines: Line[]) {
  return lines.map(([unitPrice, quantity = 1]) => ({
    unitPrice: unitPrice === null ? null : unitPrice * 100,
    quantity,
  }));
}

const minor = (major: number) => Math.round(major * 100);

describe("findUncoveredLines", () => {
  it.each<[currency: string, total: number, lines: Line[], stored: number[]]>([
    ["PEN", 100, [[80], [null]], [80, 20]],
    ["PEN", 100, [[null], [null]], [50, 50]],
    ["PEN", 100, [[0], [null]], [0, 100]],
    [
      "PEN",
      100,
      [
        [30, 2],
        [null, 3],
      ],
      [60, 40],
    ],
    ["JPY", 2, [[null], [null]], [1, 1]],
    ["PEN", 80, [[100], [0]], [80, 0]],
  ])("accepts %s %d for %j and stores %j", (currency, total, rows, stored) => {
    const lines = toLines(rows);
    expect(findUncoveredLines(minor(total), currency, lines)).toEqual([]);
    const { totals } = allocateProducts(
      minor(total),
      currency,
      lines.map((line, index) => ({ ...line, id: String(index) })),
      [],
    );
    expect(totals).toEqual(stored.map(minor));
  });

  it.each<[currency: string, total: number, lines: Line[], uncovered: number[]]>([
    ["PEN", 100, [[100], [null]], [1]],
    ["PEN", 100, [[120], [null]], [1]],
    ["PEN", 0, [[null]], [0]],
    ["PEN", 0.01, [[null], [null]], [0, 1]],
    ["JPY", 1, [[null], [null]], [0, 1]],
    ["PEN", 100, [[null], [60, 2], [null]], [0, 2]],
  ])("refuses %s %d for %j and names lines %j", (currency, total, rows, uncovered) => {
    expect(findUncoveredLines(minor(total), currency, toLines(rows))).toEqual(uncovered);
  });

  it("reads an omitted price as a missing one", () => {
    expect(findUncoveredLines(0, "PEN", [{ quantity: 1 }])).toEqual([0]);
  });
});

describe("describeUnpricedShare", () => {
  it("states what is left and how many products share it", () => {
    expect(describeUnpricedShare(10000, "PEN", toLines([[80], [null]]))).toEqual({ amountMinor: 2000, count: 1 });
    expect(describeUnpricedShare(10000, "PEN", toLines([[null], [null]]))).toEqual({ amountMinor: 10000, count: 2 });
  });

  it("states nothing when every price is known or the total falls short", () => {
    expect(describeUnpricedShare(10000, "PEN", toLines([[80], [20]]))).toBeNull();
    expect(describeUnpricedShare(10000, "PEN", toLines([[100], [null]]))).toBeNull();
  });
});
