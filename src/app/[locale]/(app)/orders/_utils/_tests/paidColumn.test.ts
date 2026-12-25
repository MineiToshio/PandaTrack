import { describe, expect, it } from "vitest";
import {
  fillPaidColumn,
  isPaidColumnExact,
  paidShare,
  parsePaidPercent,
  resolvePaidRows,
  splitDatedPayments,
} from "../paidColumn";

const rows = (...amounts: number[]) =>
  amounts.map((lineTotalMinor, index) => ({ id: `row-${index + 1}`, lineTotalMinor }));
const sum = (cells: Record<string, number>) => Object.values(cells).reduce((total, cell) => total + cell, 0);

describe("fillPaidColumn", () => {
  it("splits 20 % so the column adds up to exactly what was paid", () => {
    const cells = fillPaidColumn(rows(14499, 1999, 10000), { kind: "percent", value: 20 }, "PEN");
    expect(cells).toEqual({ "row-1": 2900, "row-2": 400, "row-3": 2000 });
    expect(sum(cells)).toBe(5300);
  });

  it.each([
    ["PEN", [3333, 3333, 3334], 33.33, 3333],
    ["JPY", [33300, 33300, 33500], 33.33, 33400],
    ["KRW", [100100, 200300, 5000], 12.5, 38200],
  ])("keeps the exact sum in %s", (currency, amounts, value, paid) => {
    const cells = fillPaidColumn(rows(...amounts), { kind: "percent", value }, currency);
    expect(sum(cells)).toBe(paid);
    amounts.forEach((amount, index) => expect(cells[`row-${index + 1}`]).toBeLessThanOrEqual(amount));
    if (currency !== "PEN") for (const cell of Object.values(cells)) expect(cell % 100).toBe(0);
  });

  it("pays every product in full with 100 % and nothing with 0 %", () => {
    expect(fillPaidColumn(rows(1001, 0, 333), { kind: "percent", value: 100 }, "PEN")).toEqual({
      "row-1": 1001,
      "row-2": 0,
      "row-3": 333,
    });
    expect(sum(fillPaidColumn(rows(1001, 333), { kind: "percent", value: 0 }, "PEN"))).toBe(0);
  });

  it("splits a loose amount and fills nothing when it is above the total", () => {
    expect(sum(fillPaidColumn(rows(1000, 1000, 1000), { kind: "amount", amountMinor: 1000 }, "PEN"))).toBe(1000);
    expect(sum(fillPaidColumn(rows(1000), { kind: "amount", amountMinor: 1001 }, "PEN"))).toBe(0);
  });

  it("never writes over a hand-made column", () => {
    expect(fillPaidColumn(rows(1000, 2000), { kind: "custom" }, "PEN")).toEqual({});
  });
});

describe("resolvePaidRows", () => {
  it("shares a discounted total and a missing price the way the purchase will store them", () => {
    const products = [
      { key: "a", unitPrice: 10000, quantity: 1 },
      { key: "b", unitPrice: 10000, quantity: 1 },
    ];
    expect(resolvePaidRows(products, 18000, "PEN").map((row) => row.lineTotalMinor)).toEqual([9000, 9000]);
    expect(
      resolvePaidRows([products[0], { ...products[1], unitPrice: null }], 18000, "PEN").map(
        (row) => row.lineTotalMinor,
      ),
    ).toEqual([10000, 8000]);
  });

  it("falls back to each own price while the form is incomplete", () => {
    expect(resolvePaidRows([{ key: "a", unitPrice: 500, quantity: 0 }], 0, "PEN")).toEqual([
      { id: "a", lineTotalMinor: 0 },
    ]);
  });
});

it("reads percentages with a comma or a dot, from 0 to 100", () => {
  expect(["0", "12,5", "33.33", "100", "20,"].map(parsePaidPercent)).toEqual([0, 12.5, 33.33, 100, 20]);
  expect(["", "101", "100.01", "1.234", "-5", "abc"].map(parsePaidPercent)).toEqual(Array(6).fill(null));
});

it("says 100 only when the product is fully paid", () => {
  expect([paidShare(99999, 100000), paidShare(1, 100000), paidShare(100, 100), paidShare(0, 100)]).toEqual([
    99.9,
    0.1,
    100,
    null,
  ]);
});

it("states the split of everything but a loose amount over several products", () => {
  const several = rows(1000, 2000);
  expect(isPaidColumnExact({ kind: "percent", value: 20 }, several, 600)).toBe(true);
  expect(isPaidColumnExact({ kind: "custom" }, several, 600)).toBe(true);
  expect(isPaidColumnExact({ kind: "amount", amountMinor: 600 }, several, 600)).toBe(false);
  expect(isPaidColumnExact({ kind: "amount", amountMinor: 3000 }, several, 3000)).toBe(true);
  expect(isPaidColumnExact({ kind: "amount", amountMinor: 600 }, rows(1000), 600)).toBe(true);
});

describe("splitDatedPayments", () => {
  const paid = (amountMinor: number, dateIso: string) => ({ amountMinor, dateIso });

  it("gives each payment its own lines, which add up to it and to the column", () => {
    const split = splitDatedPayments([paid(5000, "2026-07-21"), paid(3000, "2026-07-25")], rows(10000, 5000), "PEN");
    expect(split?.lines.map((lines) => lines.reduce((total, line) => total + line.amountMinor, 0))).toEqual([
      5000, 3000,
    ]);
    expect(sum(split?.cells ?? {})).toBe(8000);
    for (const id of ["row-1", "row-2"])
      expect(
        split?.lines
          .flat()
          .filter((line) => line.id === id)
          .reduce((total, line) => total + line.amountMinor, 0),
      ).toBe(split?.cells[id]);
  });

  it("moves whole units where the currency has no cents", () => {
    const split = splitDatedPayments([paid(10000, "a"), paid(5000, "b")], rows(10000, 10000, 10000), "JPY");
    expect(split?.lines.flat().every(({ amountMinor }) => amountMinor % 100 === 0)).toBe(true);
  });

  it("offers nothing when the payments do not fit in the purchase", () => {
    expect(splitDatedPayments([paid(9000, "a"), paid(7000, "b")], rows(10000, 5000), "PEN")).toBeNull();
    expect(splitDatedPayments([paid(1, "a")], [], "PEN")).toBeNull();
  });
});
