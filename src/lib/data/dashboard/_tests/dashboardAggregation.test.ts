import { describe, expect, it } from "vitest";
import { buildDashboardData } from "../dashboardAggregation";
import type { BuildDashboardDataInput, DashboardDeliveryInput, DashboardOrderInput } from "../dashboardTypes";

const NOW = new Date("2026-07-15T12:00:00Z");
const utc = (year: number, monthIndex: number, day: number): Date => new Date(Date.UTC(year, monthIndex, day));

function makeOrder(overrides: Partial<DashboardOrderInput> & { id: string }): DashboardOrderInput {
  const base: DashboardOrderInput = {
    id: overrides.id,
    humanReadableId: `PT-${overrides.id}`,
    orderDate: utc(2026, 6, 1),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: "USD",
    totalCost: 0,
    status: "OPEN",
    store: { id: "store-1", name: "Store One", slug: "store-one", logoUrl: null },
    items: [],
    payments: [],
    openBalanceMinor: 0,
  };
  const merged = { ...base, ...overrides };
  if (overrides.openBalanceMinor === undefined) {
    const paidMinor = merged.payments.reduce((sum, payment) => sum + payment.amount, 0);
    merged.openBalanceMinor = merged.totalCost - paidMinor;
  }
  return merged;
}

function makeDelivery(overrides: Partial<DashboardDeliveryInput> & { id: string }): DashboardDeliveryInput {
  const base: DashboardDeliveryInput = {
    id: overrides.id,
    cost: 0,
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: "USD",
    deliveryDate: utc(2026, 6, 1),
    status: "IN_TRANSIT",
  };
  return { ...base, ...overrides };
}

function build(orders: DashboardOrderInput[], overrides: Partial<BuildDashboardDataInput> = {}) {
  return buildDashboardData({
    orders,
    deliveries: [],
    now: NOW,
    timezone: "UTC",
    baseCurrencyCode: "USD",
    budgetAmountMinor: null,
    budgetResetDayOfMonth: null,
    ...overrides,
  });
}

describe("buildDashboardData - cash obligations", () => {
  it("folds overdue balances into a pagar este mes (AC-06-01)", () => {
    const data = build([
      makeOrder({ id: "current", expectedDeliveryFrom: utc(2026, 6, 20), totalCost: 10000 }),
      makeOrder({ id: "overdue", expectedDeliveryFrom: utc(2026, 4, 10), totalCost: 5000 }),
    ]);
    expect(data.cashObligations.currentMonth).toEqual({
      totalMinor: 15000,
      isPartial: false,
      excludedOrderCount: 0,
    });
    // The overdue slice names only the already-past balance.
    expect(data.cashObligations.overdue.totalMinor).toBe(5000);
  });

  it("excludes no-date orders from dated obligations and surfaces them separately (AC-06-02)", () => {
    const data = build([
      makeOrder({ id: "noDate", expectedDeliveryFrom: null, totalCost: 3000 }),
      makeOrder({ id: "current", expectedDeliveryFrom: utc(2026, 6, 10), totalCost: 2000 }),
    ]);
    expect(data.cashObligations.currentMonth.totalMinor).toBe(2000);
    expect(data.cashObligations.noDateOutstanding.totalMinor).toBe(3000);
    expect(data.cashObligations.upcomingMonths.every((month) => month.totalMinor === 0)).toBe(true);
  });

  it("buckets forward obligations by expected-arrival month", () => {
    const data = build([
      makeOrder({ id: "aug", expectedDeliveryFrom: utc(2026, 7, 5), totalCost: 4000 }),
      makeOrder({ id: "sep", expectedDeliveryFrom: utc(2026, 8, 1), totalCost: 6000 }),
    ]);
    expect(data.cashObligations.upcomingMonths).toEqual([
      { year: 2026, month: 8, totalMinor: 4000 },
      { year: 2026, month: 9, totalMinor: 6000 },
      { year: 2026, month: 10, totalMinor: 0 },
    ]);
  });

  it("lists per-order upcoming payments sorted by due date", () => {
    const data = build([
      makeOrder({ id: "later", expectedDeliveryFrom: utc(2026, 7, 20), totalCost: 4000 }),
      makeOrder({
        id: "sooner",
        expectedDeliveryFrom: utc(2026, 6, 5),
        totalCost: 2000,
        payments: [{ amount: 500, paymentDate: utc(2026, 6, 3) }],
      }),
    ]);
    const list = data.cashObligations.upcomingPayments;
    expect(list.map((payment) => payment.orderId)).toEqual(["sooner", "later"]);
    expect(list[0]).toMatchObject({ outstandingMinor: 1500, baseOutstandingMinor: 1500, isFxPending: false });
  });

  /**
   * A delivered pedido that still owes money is not "upcoming": its arrival date is in the past,
   * so ascending by that date it would sit at the top of the list forever and push out everything
   * the collector actually has coming. That is exactly how five rows of years-old delivered
   * pedidos once filled this widget. Since `ADR 0033`/`WO-07` (`FR-06-27`), it also leaves every
   * OTHER obligation total: a fully delivered order with a lingering balance is a registration gap,
   * not live debt, so it moves into the "pagos que no registraste" diagnostic instead
   * (superseding this test's earlier "keeps ... inside the obligation totals" assertion).
   */
  it("keeps completed orders out of the upcoming payments list and out of the obligation totals (AC-06-10)", () => {
    const data = build([
      makeOrder({
        id: "deliveredLongAgo",
        status: "COMPLETED",
        expectedDeliveryFrom: utc(2022, 2, 1),
        totalCost: 8000,
      }),
      makeOrder({ id: "stillComing", expectedDeliveryFrom: utc(2026, 7, 20), totalCost: 2000 }),
    ]);

    expect(data.cashObligations.upcomingPayments.map((payment) => payment.orderId)).toEqual(["stillComing"]);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(2000);
    expect(data.cashObligations.overdue.totalMinor).toBe(0);
    expect(data.unrecordedPayments.totalMinor).toBe(8000);
  });

  it("derives each row's due state from its own date, not from its position in the list", () => {
    // The old widget labelled row 0 "vence pronto" whatever its date was, so the topmost row could
    // claim a payment was near while being months past due.
    const data = build([
      makeOrder({ id: "past", expectedDeliveryFrom: utc(2026, 0, 1), totalCost: 1000 }),
      makeOrder({ id: "withinWindow", expectedDeliveryFrom: utc(2026, 6, 30), totalCost: 1000 }),
      makeOrder({ id: "farOut", expectedDeliveryFrom: utc(2026, 9, 1), totalCost: 1000 }),
    ]);

    expect(data.cashObligations.upcomingPayments.map((payment) => [payment.orderId, payment.dueState])).toEqual([
      ["past", "overdue"],
      ["withinWindow", "soon"],
      ["farOut", "scheduled"],
    ]);
  });
});

describe("buildDashboardData - the last day decides what is overdue", () => {
  const windowed = (now: string) =>
    build(
      [
        makeOrder({
          id: "window",
          expectedDeliveryFrom: utc(2026, 6, 1),
          expectedDeliveryTo: utc(2026, 6, 20),
          totalCost: 1000,
        }),
      ],
      { now: new Date(`${now}T12:00:00Z`) },
    ).cashObligations;

  it.each([
    ["2026-07-15", 0, "soon"],
    ["2026-07-20", 0, "soon"],
    ["2026-07-21", 1000, "overdue"],
  ])("a July 1 to 20 window read on %s", (now, overdueMinor, dueState) => {
    const obligations = windowed(now);
    expect(obligations.overdue.totalMinor).toBe(overdueMinor);
    expect(obligations.currentMonth.totalMinor).toBe(1000);
    // Once the window is open the date that matters is the one that would make it late.
    expect(obligations.upcomingPayments[0]).toMatchObject({ dueState, dueDate: utc(2026, 6, 20) });
  });

  it("shows the first day while the window has not started", () => {
    expect(windowed("2026-06-25").upcomingPayments[0]).toMatchObject({ dueState: "soon", dueDate: utc(2026, 6, 1) });
  });

  it("lists what is overdue before a longer window that started earlier", () => {
    const data = build([
      makeOrder({
        id: "stillOpen",
        expectedDeliveryFrom: utc(2026, 5, 1),
        expectedDeliveryTo: utc(2026, 8, 30),
        totalCost: 1000,
      }),
      makeOrder({ id: "late", expectedDeliveryFrom: utc(2026, 6, 10), totalCost: 1000 }),
    ]);
    expect(data.cashObligations.upcomingPayments.map((payment) => payment.orderId)).toEqual(["late", "stillOpen"]);
  });
});

describe("buildDashboardData - free deliveries", () => {
  const abroad = (cost: number) =>
    build([], {
      budgetAmountMinor: 10000,
      budgetResetDayOfMonth: 1,
      deliveries: [makeDelivery({ id: "d", cost, currencyCode: "EUR", deliveryDate: utc(2026, 6, 10) })],
    });

  it("needs no exchange rate for a delivery that cost nothing", () => {
    const data = abroad(0);
    expect(data.spend.currentMonthIsPartial).toBe(false);
    expect(data.spend.monthlySeriesIsPartial).toBe(false);
    expect(data.budget.consumedIsPartial).toBe(false);
  });

  it("still flags one with a cost", () => {
    const data = abroad(1);
    expect(data.spend.currentMonthIsPartial).toBe(true);
    expect(data.spend.monthlySeriesIsPartial).toBe(true);
    expect(data.budget.consumedIsPartial).toBe(true);
  });
});

describe("buildDashboardData - debt by store", () => {
  it("keeps a store without debt, flags one that cannot be converted and leaves cancelled products out", () => {
    const at = (id: string) => ({ id, name: id, slug: id, logoUrl: null });
    const { stores } = build([
      makeOrder({ id: "paid", store: at("clear"), status: "COMPLETED", totalCost: 900 }),
      makeOrder({ id: "euro", store: at("euros"), currencyCode: "EUR", exchangeRateBaseCode: null, totalCost: 500 }),
      makeOrder({ id: "a", store: at("dollars"), totalCost: 300 }),
      makeOrder({ id: "b", store: at("dollars"), totalCost: 200 }),
      makeOrder({ id: "c", store: at("cancelled"), status: "CANCELLED", totalCost: 200 }),
    ]);
    expect(stores.map((s) => [s.storeId, s.outstandingMinor, s.isPartial, s.productCount])).toEqual([
      ["dollars", 500, false, 2],
      ["clear", 0, false, 1],
      ["euros", 0, true, 1],
    ]);
  });
});

describe("buildDashboardData - spend and budget", () => {
  it("counts partial payments in the current-month disbursed total (AC-06-04)", () => {
    const data = build([
      makeOrder({ id: "current", totalCost: 10000, payments: [{ amount: 2500, paymentDate: utc(2026, 6, 5) }] }),
      makeOrder({ id: "otherMonth", totalCost: 10000, payments: [{ amount: 9999, paymentDate: utc(2026, 5, 5) }] }),
    ]);
    expect(data.spend.currentMonthMinor).toBe(2500);
  });

  it("keeps current-period metrics independent of the trend range", () => {
    const rangeExcludingJuly = { start: utc(2026, 0, 1), end: utc(2026, 3, 1) };
    const data = build(
      [makeOrder({ id: "current", totalCost: 10000, payments: [{ amount: 2500, paymentDate: utc(2026, 6, 5) }] })],
      { range: rangeExcludingJuly },
    );
    // Current-month disbursed still reflects July even though the range is Jan-Mar.
    expect(data.spend.currentMonthMinor).toBe(2500);
    expect(data.spend.monthlySeries).toHaveLength(3);
    expect(data.spend.monthlySeries.every((month) => month.totalMinor === 0)).toBe(true);
  });

  it("merges non-cancelled delivery shipping cost into the current-month disbursed total (FR-06-07, BR-06-04)", () => {
    const data = build(
      [makeOrder({ id: "current", totalCost: 10000, payments: [{ amount: 2500, paymentDate: utc(2026, 6, 5) }] })],
      {
        deliveries: [
          makeDelivery({ id: "shipped", cost: 800, deliveryDate: utc(2026, 6, 10) }),
          makeDelivery({ id: "otherMonth", cost: 500, deliveryDate: utc(2026, 5, 10) }),
          makeDelivery({ id: "cancelled", cost: 999, deliveryDate: utc(2026, 6, 12), status: "CANCELLED" }),
        ],
      },
    );
    expect(data.spend.currentMonthMinor).toBe(3300);
  });

  it("buckets delivery shipping cost by deliveryDate month in the spend chart (FR-06-08, BR-06-04)", () => {
    const range = { start: utc(2026, 4, 1), end: utc(2026, 7, 1) }; // May, Jun, Jul 2026
    const data = build([], {
      deliveries: [
        makeDelivery({ id: "may", cost: 600, deliveryDate: utc(2026, 4, 15) }),
        makeDelivery({ id: "jul", cost: 900, deliveryDate: utc(2026, 6, 1) }),
      ],
      range,
    });
    expect(data.spend.monthlySeries).toEqual([
      { year: 2026, month: 5, totalMinor: 600 },
      { year: 2026, month: 6, totalMinor: 0 },
      { year: 2026, month: 7, totalMinor: 900 },
    ]);
  });

  it("never plots delivery cost as its own series — it is only ever summed into the combined spend total (BR-06-09)", () => {
    const withOnlyOrder = build([
      makeOrder({ id: "o", totalCost: 10000, payments: [{ amount: 1000, paymentDate: utc(2026, 6, 5) }] }),
    ]);
    const withOrderAndDelivery = build(
      [makeOrder({ id: "o", totalCost: 10000, payments: [{ amount: 1000, paymentDate: utc(2026, 6, 5) }] })],
      { deliveries: [makeDelivery({ id: "d", cost: 500, deliveryDate: utc(2026, 6, 5) })] },
    );
    // Adding a delivery only raises the one combined total — no parallel field appears.
    expect(Object.keys(withOrderAndDelivery.spend)).toEqual(Object.keys(withOnlyOrder.spend));
    expect(withOrderAndDelivery.spend.currentMonthMinor).toBe(withOnlyOrder.spend.currentMonthMinor + 500);
  });

  it("excludes an FX-pending delivery from the spend total and marks it partial, like an FX-pending order", () => {
    const data = build([], {
      deliveries: [
        makeDelivery({
          id: "fx",
          cost: 5000,
          currencyCode: "EUR",
          exchangeRate: 1.1,
          exchangeRateBaseCode: null,
          deliveryDate: utc(2026, 6, 10),
        }),
        makeDelivery({ id: "usd", cost: 300, deliveryDate: utc(2026, 6, 10) }),
      ],
    });
    expect(data.spend.currentMonthMinor).toBe(300);
    expect(data.spend.currentMonthIsPartial).toBe(true);
  });

  it("resolves budget status thresholds over the current cycle (AC-06-03)", () => {
    const warningData = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 8500, paymentDate: utc(2026, 6, 10) }] })],
      { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
    );
    expect(warningData.budget.percentage).toBe(85);
    expect(warningData.budget.status).toBe("warning");

    const overData = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 12000, paymentDate: utc(2026, 6, 10) }] })],
      { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
    );
    expect(overData.budget.status).toBe("over");

    const underData = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 5000, paymentDate: utc(2026, 6, 10) }] })],
      { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
    );
    expect(underData.budget.status).toBe("under");
  });

  it("counts non-cancelled delivery shipping cost paid in the cycle toward budget consumption (FR-06-06, BR-06-04)", () => {
    const data = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 5000, paymentDate: utc(2026, 6, 10) }] })],
      {
        budgetAmountMinor: 10000,
        budgetResetDayOfMonth: 1,
        deliveries: [
          makeDelivery({ id: "inCycle", cost: 800, deliveryDate: utc(2026, 6, 10) }),
          makeDelivery({ id: "otherCycle", cost: 500, deliveryDate: utc(2026, 5, 10) }),
          makeDelivery({ id: "cancelled", cost: 999, deliveryDate: utc(2026, 6, 12), status: "CANCELLED" }),
        ],
      },
    );
    expect(data.budget.consumedMinor).toBe(5800);
  });

  it("lets shipping cost alone move the budget band, so the meter cannot read under while cash-out is over", () => {
    const paymentsOnly = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 9500, paymentDate: utc(2026, 6, 10) }] })],
      { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
    );
    expect(paymentsOnly.budget.status).toBe("warning");

    const withShipping = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 9500, paymentDate: utc(2026, 6, 10) }] })],
      {
        budgetAmountMinor: 10000,
        budgetResetDayOfMonth: 1,
        deliveries: [makeDelivery({ id: "d", cost: 800, deliveryDate: utc(2026, 6, 10) })],
      },
    );
    expect(withShipping.budget.consumedMinor).toBe(10300);
    expect(withShipping.budget.status).toBe("over");
  });

  it("buckets shipping cost by the budget cycle, not the calendar month (BR-06-03)", () => {
    // Reset day 20 puts the cycle at 20 Jun - 20 Jul, so a 25 Jun delivery is in the cycle while
    // sitting in the *previous* calendar month; a 5 Jun one is in neither.
    const data = build([], {
      budgetAmountMinor: 10000,
      budgetResetDayOfMonth: 20,
      deliveries: [
        makeDelivery({ id: "inCycle", cost: 700, deliveryDate: utc(2026, 5, 25) }),
        makeDelivery({ id: "beforeCycle", cost: 400, deliveryDate: utc(2026, 5, 5) }),
      ],
    });
    expect(data.budget.cycleStart).toEqual(utc(2026, 5, 20));
    expect(data.budget.consumedMinor).toBe(700);
  });

  it("excludes an FX-pending delivery from budget consumption and marks it partial", () => {
    const data = build([], {
      budgetAmountMinor: 10000,
      budgetResetDayOfMonth: 1,
      deliveries: [
        makeDelivery({
          id: "fx",
          cost: 5000,
          currencyCode: "EUR",
          exchangeRate: 1.1,
          exchangeRateBaseCode: null,
          deliveryDate: utc(2026, 6, 10),
        }),
        makeDelivery({ id: "usd", cost: 300, deliveryDate: utc(2026, 6, 10) }),
      ],
    });
    expect(data.budget.consumedMinor).toBe(300);
    expect(data.budget.consumedIsPartial).toBe(true);
  });

  it("resolves budget thresholds at their exact boundaries", () => {
    const budgetWith = (paidMinor: number) =>
      build(
        [makeOrder({ id: "o", totalCost: 100000, payments: [{ amount: paidMinor, paymentDate: utc(2026, 6, 10) }] })],
        {
          budgetAmountMinor: 10000,
          budgetResetDayOfMonth: 1,
        },
      ).budget;

    // Just below the amber band.
    expect(budgetWith(7999).status).toBe("under");
    // Exactly 80% is amber (inclusive lower bound).
    expect(budgetWith(8000).status).toBe("warning");
    // Exactly 100% is still amber (inclusive upper bound), not red.
    expect(budgetWith(10000).status).toBe("warning");
    // A single minor unit above budget is red, even though the display percentage floors to 100.
    const justOver = budgetWith(10040);
    expect(justOver.percentage).toBe(100);
    expect(justOver.status).toBe("over");
  });

  it("counts the days left in the cycle with today included, and spreads what is left over them", () => {
    // NOW is 15 July; a cycle resetting on the 1st ends (exclusive) on 1 August: 15..31 July = 17 days.
    const budget = build(
      [makeOrder({ id: "o", totalCost: 20000, payments: [{ amount: 4990, paymentDate: utc(2026, 6, 10) }] })],
      { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
    ).budget;
    expect(budget.daysLeftInCycle).toBe(17);
    // 5010 left over 17 days is 294.7: floored, not rounded (295 × 17 would end the cycle 5 over).
    expect(budget.dailyAllowanceMinor).toBe(294);
  });

  it("floors the daily pace to a whole unit in a zero-decimal currency", () => {
    // Money is stored ×100 even for JPY. ¥200 over 3 days (15..17 July, resetting on the 18th) is
    // 6666 minor, which would DISPLAY as ¥67, and ¥67 × 3 = ¥201 overspends. The pace is ¥66.
    const budget = build([], {
      baseCurrencyCode: "JPY",
      budgetAmountMinor: 20000,
      budgetResetDayOfMonth: 18,
    }).budget;
    expect(budget.daysLeftInCycle).toBe(3);
    expect(budget.dailyAllowanceMinor).toBe(6600);
    expect(budget.dailyAllowanceMinor! * budget.daysLeftInCycle).toBeLessThanOrEqual(20000);
  });

  it("withholds the daily pace while part of the cycle's spend waits on an FX rate", () => {
    const fxPending = makeDelivery({
      id: "fx",
      cost: 10000,
      currencyCode: "EUR",
      exchangeRate: 1.1,
      exchangeRateBaseCode: null,
      deliveryDate: utc(2026, 6, 10),
    });
    const converted = makeDelivery({ id: "usd", cost: 300, deliveryDate: utc(2026, 6, 10) });
    const budgetWith = (deliveries: DashboardDeliveryInput[]) =>
      build([], { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1, deliveries }).budget;

    // Control: with only converted spend, the same cycle does get a pace.
    expect(budgetWith([converted]).dailyAllowanceMinor).toBe(570);
    // The unconverted EUR 100 could already exceed the 97 that look left, so no pace is given.
    const partial = budgetWith([converted, fxPending]);
    expect(partial.consumedIsPartial).toBe(true);
    expect(partial.dailyAllowanceMinor).toBeNull();
    expect(partial.daysLeftInCycle).toBe(17);
  });

  it("reports one day left on the cycle's last day", () => {
    // Resetting on the 16th, 15 July is the last day of the cycle that started on 16 June.
    const budget = build([], { budgetAmountMinor: 10000, budgetResetDayOfMonth: 16 }).budget;
    expect(budget.daysLeftInCycle).toBe(1);
    expect(budget.dailyAllowanceMinor).toBe(10000);
  });

  it("counts days left on the collector's civil day, not the UTC one", () => {
    // 1 July 02:00 UTC is still 30 June in Los Angeles. Resetting on the 2nd, that leaves 30 June
    // and 1 July; reading the UTC day instead would report only one.
    const budget = build([], {
      now: new Date("2026-07-01T02:00:00Z"),
      timezone: "America/Los_Angeles",
      budgetAmountMinor: 10000,
      budgetResetDayOfMonth: 2,
    }).budget;
    expect(budget.daysLeftInCycle).toBe(2);
  });

  it("gives no daily pace once nothing is left, or when no budget is configured", () => {
    const budgetWith = (paidMinor: number) =>
      build(
        [makeOrder({ id: "o", totalCost: 100000, payments: [{ amount: paidMinor, paymentDate: utc(2026, 6, 10) }] })],
        { budgetAmountMinor: 10000, budgetResetDayOfMonth: 1 },
      ).budget;
    expect(budgetWith(10000).dailyAllowanceMinor).toBeNull();
    expect(budgetWith(12000).dailyAllowanceMinor).toBeNull();
    // The days left are still known (the foot names the reset), only the pace is withheld.
    expect(budgetWith(12000).daysLeftInCycle).toBe(17);

    const unset = build([], { budgetAmountMinor: null, budgetResetDayOfMonth: 1 }).budget;
    expect(unset.dailyAllowanceMinor).toBeNull();
  });

  it("reports the configured reset day, not the current cycle's clamped start day", () => {
    // Reset day 31 in a cycle that started on 30 June (a 30-day month) still reads back as 31.
    const data = build([makeOrder({ id: "o", totalCost: 10000 })], {
      budgetAmountMinor: 10000,
      budgetResetDayOfMonth: 31,
    });
    expect(data.budget.cycleStart.getUTCDate()).toBe(30);
    expect(data.budget.resetDayOfMonth).toBe(31);
  });

  it("reports a null reset day as the last-day-of-month setting", () => {
    const data = build([makeOrder({ id: "o", totalCost: 10000 })], { budgetAmountMinor: 10000 });
    expect(data.budget.resetDayOfMonth).toBeNull();
  });

  it("marks the budget as not configured when no amount is set", () => {
    const data = build([makeOrder({ id: "o", totalCost: 10000 })]);
    expect(data.budget.isConfigured).toBe(false);
    expect(data.budget.percentage).toBeNull();
    expect(data.budget.status).toBeNull();
  });
});

describe("buildDashboardData - committed trend", () => {
  const range = { start: utc(2026, 0, 1), end: utc(2026, 3, 1) }; // Jan, Feb, Mar 2026

  it("books an order's full value in the month it was placed, not when it is paid", () => {
    const data = build(
      [
        makeOrder({
          id: "jan",
          orderDate: utc(2026, 0, 10),
          totalCost: 10000,
          // Paid across February and March; none of that moves the committed series.
          payments: [
            { amount: 4000, paymentDate: utc(2026, 1, 5) },
            { amount: 6000, paymentDate: utc(2026, 2, 5) },
          ],
        }),
      ],
      { range },
    );
    expect(data.committedTrend.series).toEqual([
      { year: 2026, month: 1, totalMinor: 10000 },
      { year: 2026, month: 2, totalMinor: 0 },
      { year: 2026, month: 3, totalMinor: 0 },
    ]);
  });

  it("sums every order placed in the same month", () => {
    const data = build(
      [
        makeOrder({ id: "a", orderDate: utc(2026, 1, 3), totalCost: 2500 }),
        makeOrder({ id: "b", orderDate: utc(2026, 1, 27), totalCost: 1500 }),
      ],
      { range },
    );
    expect(data.committedTrend.series.map((month) => month.totalMinor)).toEqual([0, 4000, 0]);
  });

  it("excludes cancelled orders and flags FX-pending exclusions as partial", () => {
    const data = build(
      [
        makeOrder({ id: "cancelled", orderDate: utc(2026, 0, 2), status: "CANCELLED", totalCost: 9999 }),
        makeOrder({
          id: "fx",
          orderDate: utc(2026, 0, 2),
          currencyCode: "EUR",
          exchangeRate: 1.1,
          exchangeRateBaseCode: null,
          totalCost: 5000,
        }),
        makeOrder({ id: "usd", orderDate: utc(2026, 0, 2), totalCost: 3000 }),
      ],
      { range },
    );
    expect(data.committedTrend.series[0]).toEqual({ year: 2026, month: 1, totalMinor: 3000 });
    expect(data.committedTrend.isPartial).toBe(true);
  });
});

describe("buildDashboardData - deuda viva trend", () => {
  const range = { start: utc(2026, 0, 1), end: utc(2026, 3, 1) }; // Jan, Feb, Mar 2026

  it("reconstructs the outstanding balance at each month-end", () => {
    const data = build(
      [
        makeOrder({
          id: "jan",
          orderDate: utc(2026, 0, 10),
          totalCost: 10000,
          payments: [{ amount: 4000, paymentDate: utc(2026, 1, 5) }],
        }),
      ],
      { range },
    );
    // Placed in January and unpaid at its close; the February payment only reduces it from Feb on.
    expect(data.outstandingTrend.series).toEqual([
      { year: 2026, month: 1, totalMinor: 10000 },
      { year: 2026, month: 2, totalMinor: 6000 },
      { year: 2026, month: 3, totalMinor: 6000 },
    ]);
  });

  it("excludes orders that had not been placed yet at a given month-end", () => {
    const data = build([makeOrder({ id: "mar", orderDate: utc(2026, 2, 3), totalCost: 5000 })], { range });
    expect(data.outstandingTrend.series.map((month) => month.totalMinor)).toEqual([0, 0, 5000]);
  });

  it("excludes cancelled orders and flags FX-pending exclusions as partial", () => {
    const data = build(
      [
        makeOrder({ id: "cancelled", orderDate: utc(2026, 0, 2), status: "CANCELLED", totalCost: 9999 }),
        makeOrder({
          id: "fx",
          orderDate: utc(2026, 0, 2),
          currencyCode: "EUR",
          exchangeRate: 1.1,
          exchangeRateBaseCode: null,
          totalCost: 5000,
        }),
        makeOrder({ id: "usd", orderDate: utc(2026, 0, 2), totalCost: 3000 }),
      ],
      { range },
    );
    expect(data.outstandingTrend.series[0]).toEqual({ year: 2026, month: 1, totalMinor: 3000 });
    expect(data.outstandingTrend.isPartial).toBe(true);
  });
});

describe("buildDashboardData - exclusions and FX", () => {
  it("excludes CANCELLED orders from every rollup", () => {
    const data = build([
      makeOrder({ id: "open", totalCost: 10000, expectedDeliveryFrom: utc(2026, 6, 10) }),
      makeOrder({ id: "cancelled", status: "CANCELLED", totalCost: 9999, expectedDeliveryFrom: utc(2026, 6, 10) }),
    ]);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(10000);
    expect(data.collection.totalOrders).toBe(1);
  });

  it("excludes FX-pending orders and flags partial totals (AC-06-05)", () => {
    const data = build([
      makeOrder({ id: "usd", totalCost: 10000 }),
      makeOrder({ id: "eur", currencyCode: "EUR", exchangeRate: 1.1, exchangeRateBaseCode: null, totalCost: 5000 }),
    ]);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(10000);
    expect(data.cashObligations.totalOutstanding.isPartial).toBe(true);
    expect(data.cashObligations.totalOutstanding.excludedOrderCount).toBe(1);
  });

  it("converts reconciled foreign orders via their stored rate", () => {
    const data = build([
      makeOrder({ id: "usd", totalCost: 5000 }),
      makeOrder({ id: "eur", currencyCode: "EUR", exchangeRate: 1.1, totalCost: 10000 }),
    ]);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(16000);
    expect(data.cashObligations.totalOutstanding.isPartial).toBe(false);
  });

  it("reports base currency as not configured when unset", () => {
    const data = build([makeOrder({ id: "o", totalCost: 10000 })], { baseCurrencyCode: null });
    expect(data.baseCurrencyConfigured).toBe(false);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(0);
  });
});

describe("buildDashboardData - lost on cancelled (BR-06-10)", () => {
  it("sums payments retained on a cancelled order as lost money", () => {
    const data = build([
      makeOrder({
        id: "cancelledWithPayments",
        status: "CANCELLED",
        totalCost: 20000,
        payments: [
          { amount: 12000, paymentDate: utc(2026, 5, 10) },
          { amount: 4000, paymentDate: utc(2026, 5, 20) },
        ],
      }),
    ]);
    expect(data.lostOnCancelled.totalMinor).toBe(16000);
    expect(data.lostOnCancelled.totalMinor).toBeGreaterThan(0);
    // The retained payments never leak into the disbursed-spend series or any live rollup.
    expect(data.spend.currentMonthMinor).toBe(0);
    expect(data.paidVsOutstanding.paidMinor).toBe(0);
    expect(data.collection.totalOrders).toBe(0);
  });

  it("reports zero when the cancelled order has no payments", () => {
    const data = build([makeOrder({ id: "cancelledClean", status: "CANCELLED", totalCost: 9999 })]);
    expect(data.lostOnCancelled.totalMinor).toBe(0);
    expect(data.lostOnCancelled.isPartial).toBe(false);
  });

  it("ignores payments on non-cancelled orders", () => {
    const data = build([
      makeOrder({ id: "open", totalCost: 10000, payments: [{ amount: 5000, paymentDate: utc(2026, 5, 5) }] }),
    ]);
    expect(data.lostOnCancelled.totalMinor).toBe(0);
  });

  it("excludes an FX-unreconciled cancelled order and flags the figure partial", () => {
    const data = build([
      makeOrder({
        id: "fxCancelled",
        status: "CANCELLED",
        currencyCode: "EUR",
        exchangeRate: 1.1,
        exchangeRateBaseCode: null,
        totalCost: 10000,
        payments: [{ amount: 8000, paymentDate: utc(2026, 5, 5) }],
      }),
      makeOrder({
        id: "usdCancelled",
        status: "CANCELLED",
        totalCost: 10000,
        payments: [{ amount: 3000, paymentDate: utc(2026, 5, 5) }],
      }),
    ]);
    // Only the reconciled cancelled order contributes; the FX-pending one is dropped and flagged.
    expect(data.lostOnCancelled.totalMinor).toBe(3000);
    expect(data.lostOnCancelled.isPartial).toBe(true);
    expect(data.lostOnCancelled.excludedOrderCount).toBe(1);
  });

  it("converts a reconciled foreign cancelled order via its stored rate", () => {
    const data = build([
      makeOrder({
        id: "eurCancelled",
        status: "CANCELLED",
        currencyCode: "EUR",
        exchangeRate: 1.1,
        totalCost: 10000,
        payments: [{ amount: 5000, paymentDate: utc(2026, 5, 5) }],
      }),
    ]);
    expect(data.lostOnCancelled.totalMinor).toBe(5500);
  });

  it("reports zero when no base currency is configured", () => {
    const data = build(
      [
        makeOrder({
          id: "cancelledWithPayments",
          status: "CANCELLED",
          totalCost: 20000,
          payments: [{ amount: 12000, paymentDate: utc(2026, 5, 10) }],
        }),
      ],
      { baseCurrencyCode: null },
    );
    expect(data.lostOnCancelled.totalMinor).toBe(0);
  });
});

describe("buildDashboardData - arrival punctuality", () => {
  const arrivedItem = (deliveryDates: Date[]) => [
    {
      id: "item-1",
      name: "Producto 1",
      quantity: 1,
      productTypeKey: null,
      unitPrice: null,
      deliveryState: "DELIVERED" as const,
      deliveryDates,
    },
  ];

  it("counts an order that shipped within its window as on time", () => {
    const data = build([
      makeOrder({
        id: "onTime",
        expectedDeliveryFrom: utc(2026, 0, 1),
        expectedDeliveryTo: utc(2026, 0, 10),
        items: arrivedItem([utc(2026, 0, 8)]),
      }),
    ]);
    expect(data.activity.punctuality).toEqual({ onTimeCount: 1, lateCount: 0, unknownCount: 0 });
  });

  it("counts an order that shipped after its window as late", () => {
    const data = build([
      makeOrder({
        id: "late",
        expectedDeliveryFrom: utc(2026, 0, 1),
        expectedDeliveryTo: utc(2026, 0, 10),
        items: arrivedItem([utc(2026, 0, 20)]),
      }),
    ]);
    expect(data.activity.punctuality).toEqual({ onTimeCount: 0, lateCount: 1, unknownCount: 0 });
  });

  it("keeps a long-past on-time arrival on time no matter how much later the dashboard is read", () => {
    // Regression: judging the window against `now` would reclassify every historical arrival as late.
    const data = build([
      makeOrder({
        id: "lastJanuary",
        expectedDeliveryFrom: utc(2026, 0, 1),
        expectedDeliveryTo: utc(2026, 0, 10),
        items: arrivedItem([utc(2026, 0, 5)]),
      }),
    ]);
    expect(data.generatedAt.getTime()).toBeGreaterThan(utc(2026, 0, 10).getTime());
    expect(data.activity.punctuality.lateCount).toBe(0);
    expect(data.activity.punctuality.onTimeCount).toBe(1);
  });

  it("cannot judge an arrival with no dated evidence, or one with no expected window", () => {
    const data = build([
      // Flagged arrived by hand: no delivery, so no arrival date exists.
      makeOrder({
        id: "noEvidence",
        expectedDeliveryFrom: utc(2026, 0, 1),
        expectedDeliveryTo: utc(2026, 0, 10),
        items: [
          {
            id: "item-2",
            name: "Producto 2",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "ARRIVED_AT_STORE",
            deliveryDates: [],
          },
        ],
      }),
      // Delivered, but the collector never estimated a window to judge it against.
      makeOrder({ id: "noWindow", items: arrivedItem([utc(2026, 0, 5)]) }),
    ]);
    expect(data.activity.punctuality).toEqual({ onTimeCount: 0, lateCount: 0, unknownCount: 2 });
  });

  it("ignores orders that have not arrived at all", () => {
    const data = build([
      makeOrder({
        id: "pending",
        expectedDeliveryFrom: utc(2026, 0, 1),
        expectedDeliveryTo: utc(2026, 0, 10),
        items: [
          {
            id: "item-3",
            name: "Producto 3",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.activity.punctuality).toEqual({ onTimeCount: 0, lateCount: 0, unknownCount: 0 });
  });
});

describe("buildDashboardData - activity and collection", () => {
  it("counts an order as arrived once any item leaves NONE (AC-06-07)", () => {
    const data = build([
      makeOrder({
        id: "arrived",
        orderDate: utc(2026, 6, 1),
        expectedDeliveryFrom: utc(2026, 6, 1),
        items: [
          {
            id: "item-4",
            name: "Producto 4",
            quantity: 1,
            productTypeKey: "figure",
            unitPrice: 1000,
            deliveryState: "ARRIVED_AT_STORE",
            deliveryDates: [],
          },
        ],
      }),
      makeOrder({
        id: "notArrived",
        orderDate: utc(2026, 6, 1),
        expectedDeliveryFrom: utc(2026, 6, 1),
        items: [
          {
            id: "item-5",
            name: "Producto 5",
            quantity: 1,
            productTypeKey: "figure",
            unitPrice: 1000,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    const july = data.activity.placedVsArrived.find((month) => month.month === 7 && month.year === 2026);
    expect(july).toMatchObject({ placedCount: 2, arrivedCount: 1 });
  });

  it("buckets an arrived order by its dated delivery evidence, not its expected window", () => {
    const data = build(
      [
        makeOrder({
          id: "arrived",
          orderDate: utc(2026, 0, 5),
          expectedDeliveryFrom: utc(2026, 0, 20),
          // Dispatched in March, so the arrival belongs to March, not to the January window.
          items: [
            {
              id: "item-6",
              name: "Producto 6",
              quantity: 1,
              productTypeKey: null,
              unitPrice: null,
              deliveryState: "DELIVERED",
              deliveryDates: [utc(2026, 2, 4)],
            },
          ],
        }),
      ],
      { range: { start: utc(2026, 0, 1), end: utc(2026, 3, 1) } },
    );
    expect(data.activity.placedVsArrived).toEqual([
      { year: 2026, month: 1, placedCount: 1, arrivedCount: 0 },
      { year: 2026, month: 2, placedCount: 0, arrivedCount: 0 },
      { year: 2026, month: 3, placedCount: 0, arrivedCount: 1 },
    ]);
  });

  it("splits upcoming and overdue arrivals by their expected window", () => {
    const data = build([
      makeOrder({
        id: "soon",
        expectedDeliveryFrom: utc(2026, 6, 20),
        items: [
          {
            id: "item-7",
            name: "Producto 7",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
      makeOrder({
        id: "late",
        expectedDeliveryFrom: utc(2026, 4, 1),
        expectedDeliveryTo: utc(2026, 4, 10),
        items: [
          {
            id: "item-8",
            name: "Producto 8",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.activity.upcomingArrivals.map((order) => order.orderId)).toEqual(["soon"]);
    expect(data.activity.overdueArrivals.map((order) => order.orderId)).toEqual(["late"]);
  });

  it("carries the row's products as quick-arrival items, so the dashboard modal needs no extra round trip", () => {
    const data = build([
      makeOrder({
        id: "late",
        expectedDeliveryFrom: utc(2026, 4, 1),
        expectedDeliveryTo: utc(2026, 4, 10),
        items: [
          {
            id: "first-item",
            name: "Primer producto",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
          {
            id: "second-item",
            name: "Segundo producto",
            quantity: 3,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);

    expect(data.activity.overdueArrivals[0].quickArrivalItems).toEqual([
      { id: "first-item", name: "Primer producto", quantity: 1 },
      { id: "second-item", name: "Segundo producto", quantity: 3 },
    ]);
    expect(data.activity.upcomingArrivals).toEqual([]);
  });

  // `hasOrderArrived` treats an order as arrived the moment ANY product leaves `NONE`
  // (dashboardRollup.ts), so an order with a product already at the store never reaches these
  // lists at all. The eligibility filter on the summary is therefore defensive: it keeps the
  // dashboard honest if that definition ever widens, and it can never offer the modal a product
  // the delivery domain would reject.
  it("keeps an order with a product already at the store out of the arrival lists entirely", () => {
    const data = build([
      makeOrder({
        id: "late",
        expectedDeliveryFrom: utc(2026, 4, 1),
        expectedDeliveryTo: utc(2026, 4, 10),
        items: [
          {
            id: "at-store-item",
            name: "Listo en tienda",
            quantity: 1,
            productTypeKey: null,
            unitPrice: null,
            deliveryState: "ARRIVED_AT_STORE",
            deliveryDates: [],
          },
        ],
      }),
    ]);

    expect(data.activity.overdueArrivals).toEqual([]);
  });

  it("aggregates collection totals, product counts, and committed spend by type", () => {
    const data = build([
      makeOrder({
        id: "o1",
        totalCost: 3000,
        store: { id: "store-a", name: "Store A", slug: "store-a", logoUrl: null },
        items: [
          {
            id: "item-9",
            name: "Producto 9",
            quantity: 2,
            productTypeKey: "figure",
            unitPrice: 1000,
            deliveryState: "NONE",
            deliveryDates: [],
          },
          {
            id: "item-10",
            name: "Producto 10",
            quantity: 1,
            productTypeKey: "manga",
            unitPrice: 1000,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.collection.totalOrders).toBe(1);
    expect(data.collection.totalProducts).toBe(3);
    expect(data.collection.productCountByType).toContainEqual({ productTypeKey: "figure", quantity: 2 });
    expect(data.collection.spendByType).toContainEqual({ productTypeKey: "figure", committedMinor: 2000 });
    expect(data.collection.topStores[0]).toMatchObject({
      storeId: "store-a",
      storeSlug: "store-a",
      committedMinor: 3000,
      orderCount: 1,
    });
  });

  it("splits product quantity by item delivery state, ranked by quantity", () => {
    const data = build([
      makeOrder({
        id: "states",
        totalCost: 3000,
        items: [
          {
            id: "item-11",
            name: "Producto 11",
            quantity: 3,
            productTypeKey: "figure",
            unitPrice: 1000,
            deliveryState: "DELIVERED",
            deliveryDates: [],
          },
          {
            id: "item-12",
            name: "Producto 12",
            quantity: 2,
            productTypeKey: "manga",
            unitPrice: 1000,
            deliveryState: "IN_TRANSIT",
            deliveryDates: [],
          },
          {
            id: "item-13",
            name: "Producto 13",
            quantity: 1,
            productTypeKey: "book",
            unitPrice: 1000,
            deliveryState: "DELIVERED",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.collection.itemDeliveryStates).toEqual([
      { state: "DELIVERED", quantity: 4 },
      { state: "IN_TRANSIT", quantity: 2 },
    ]);
  });

  it("distributes an order's committed value across its items by line value", () => {
    const data = build([
      makeOrder({
        id: "priced",
        totalCost: 3000,
        items: [
          {
            id: "item-14",
            name: "Producto 14",
            quantity: 2,
            productTypeKey: "figures",
            unitPrice: 1000,
            deliveryState: "NONE",
            deliveryDates: [],
          },
          {
            id: "item-15",
            name: "Producto 15",
            quantity: 1,
            productTypeKey: "manga",
            unitPrice: 1000,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.collection.spendByType).toEqual([
      { productTypeKey: "figures", committedMinor: 2000 },
      { productTypeKey: "manga", committedMinor: 1000 },
    ]);
  });

  it("falls back to quantity when no item carries a unit price, instead of reporting zero", () => {
    // Regression: summing `unitPrice × quantity` reported nothing for orders priced only at order level.
    const data = build([
      makeOrder({
        id: "unpriced",
        totalCost: 4000,
        items: [
          {
            id: "item-16",
            name: "Producto 16",
            quantity: 3,
            productTypeKey: "figures",
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
          {
            id: "item-17",
            name: "Producto 17",
            quantity: 1,
            productTypeKey: "manga",
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    expect(data.collection.spendByType).toEqual([
      { productTypeKey: "figures", committedMinor: 3000 },
      { productTypeKey: "manga", committedMinor: 1000 },
    ]);
  });

  it("keeps the by-type split summing to the committed total it is drawn from", () => {
    const data = build([
      makeOrder({
        id: "a",
        totalCost: 1000,
        items: [
          {
            id: "item-18",
            name: "Producto 18",
            quantity: 3,
            productTypeKey: "figures",
            unitPrice: null,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
      makeOrder({
        id: "b",
        totalCost: 2500,
        items: [
          {
            id: "item-19",
            name: "Producto 19",
            quantity: 1,
            productTypeKey: "manga",
            unitPrice: 500,
            deliveryState: "NONE",
            deliveryDates: [],
          },
          {
            id: "item-20",
            name: "Producto 20",
            quantity: 1,
            productTypeKey: "books",
            unitPrice: 500,
            deliveryState: "NONE",
            deliveryDates: [],
          },
        ],
      }),
    ]);
    const byTypeTotal = data.collection.spendByType.reduce((sum, entry) => sum + entry.committedMinor, 0);
    expect(byTypeTotal).toBe(data.paidVsOutstanding.committedMinor);
  });

  it("skips an order with no items rather than dropping its committed value into an unknown bucket", () => {
    const data = build([makeOrder({ id: "noItems", totalCost: 5000, items: [] })]);
    expect(data.collection.spendByType).toEqual([]);
  });

  it("counts distinct stores and excludes cancelled orders from the collection totals", () => {
    const item = {
      id: "item-21",
      name: "Producto 21",
      quantity: 2,
      productTypeKey: "figure",
      unitPrice: 1000,
      deliveryState: "NONE" as const,
      deliveryDates: [],
    };
    const data = build([
      makeOrder({
        id: "a1",
        store: { id: "store-a", name: "Store A", slug: "store-a", logoUrl: null },
        totalCost: 2000,
        items: [item],
      }),
      makeOrder({
        id: "a2",
        store: { id: "store-a", name: "Store A", slug: "store-a", logoUrl: null },
        totalCost: 2000,
        items: [item],
      }),
      makeOrder({
        id: "b1",
        store: { id: "store-b", name: "Store B", slug: "store-b", logoUrl: null },
        totalCost: 2000,
        items: [item],
      }),
      makeOrder({
        id: "cancelled",
        status: "CANCELLED",
        store: { id: "store-c", name: "Store C", slug: "store-c", logoUrl: null },
        totalCost: 9999,
        items: [item],
      }),
    ]);
    // The cancelled order contributes neither its store, nor its products, nor its count.
    expect(data.collection.totalOrders).toBe(3);
    expect(data.collection.totalProducts).toBe(6);
    expect(data.collection.totalStores).toBe(2);
    expect(data.collection.topStores.map((store) => store.storeId)).toEqual(["store-a", "store-b"]);
  });

  it("ranks top stores by committed value, then by order count", () => {
    const data = build([
      makeOrder({
        id: "small",
        store: { id: "store-a", name: "Store A", slug: "store-a", logoUrl: null },
        totalCost: 1000,
      }),
      makeOrder({
        id: "big",
        store: { id: "store-b", name: "Store B", slug: "store-b", logoUrl: null },
        totalCost: 9000,
      }),
    ]);
    expect(data.collection.topStores.map((store) => store.storeId)).toEqual(["store-b", "store-a"]);
  });

  it("splits committed value into paid and outstanding", () => {
    const data = build([
      makeOrder({ id: "o", totalCost: 10000, payments: [{ amount: 4000, paymentDate: utc(2026, 6, 5) }] }),
    ]);
    expect(data.paidVsOutstanding).toMatchObject({
      committedMinor: 10000,
      paidMinor: 4000,
      outstandingMinor: 6000,
      isPartial: false,
    });
  });
});

describe("buildDashboardData - order summaries carry a base-currency amount", () => {
  it("converts a foreign order whose exchange rate is reconciled", () => {
    const data = build([makeOrder({ id: "a", currencyCode: "PEN", exchangeRate: 0.27, totalCost: 10_000 })], {
      baseCurrencyCode: "USD",
    });

    const [summary] = data.activity.recentOrders;
    expect(summary.baseTotalCostMinor).toBe(2_700);
    expect(summary.isFxPending).toBe(false);
  });

  it("leaves the base amount null for an FX-pending order, so it reads in its own currency", () => {
    const data = build(
      [
        makeOrder({
          id: "a",
          currencyCode: "JPY",
          exchangeRate: 0.0067,
          exchangeRateBaseCode: null,
          totalCost: 980_000,
        }),
      ],
      { baseCurrencyCode: "USD" },
    );

    const [summary] = data.activity.recentOrders;
    expect(summary.baseTotalCostMinor).toBeNull();
    expect(summary.isFxPending).toBe(true);
    expect(summary.currencyCode).toBe("JPY");
  });
});

describe("buildDashboardData - open order debt and unrecorded payments (WO-07, ADR 0033/0034)", () => {
  it("excludes a COMPLETED order's balance from a pagar este mes, próximos meses, deuda viva total, deuda sin fecha, and the deuda viva trend", () => {
    const range = { start: utc(2026, 6, 1), end: utc(2026, 8, 1) }; // Jul, Aug 2026
    const data = build(
      [
        makeOrder({
          id: "deliveredWithBalance",
          status: "COMPLETED",
          orderDate: utc(2026, 5, 1),
          expectedDeliveryFrom: utc(2026, 6, 10),
          totalCost: 9000,
        }),
        makeOrder({ id: "stillOpen", expectedDeliveryFrom: utc(2026, 6, 15), totalCost: 1000 }),
      ],
      { range },
    );

    expect(data.cashObligations.currentMonth.totalMinor).toBe(1000);
    expect(data.cashObligations.overdue.totalMinor).toBe(0);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(1000);
    expect(data.cashObligations.noDateOutstanding.totalMinor).toBe(0);
    expect(data.outstandingTrend.series.map((month) => month.totalMinor)).toEqual([1000, 1000]);
  });

  it("excludes a no-date COMPLETED order's balance from deuda sin fecha", () => {
    const data = build([
      makeOrder({ id: "deliveredNoDate", status: "COMPLETED", expectedDeliveryFrom: null, totalCost: 4000 }),
    ]);
    expect(data.cashObligations.noDateOutstanding.totalMinor).toBe(0);
  });

  it("contributes a COMPLETED order's balance to pagos que no registraste, and to nothing else (AC-06-10)", () => {
    const data = build([
      makeOrder({
        id: "delivered",
        status: "COMPLETED",
        expectedDeliveryFrom: utc(2026, 6, 1),
        totalCost: 9000,
      }),
    ]);

    expect(data.unrecordedPayments.totalMinor).toBe(9000);
    expect(data.cashObligations.currentMonth.totalMinor).toBe(0);
    expect(data.cashObligations.totalOutstanding.totalMinor).toBe(0);
    expect(data.cashObligations.noDateOutstanding.totalMinor).toBe(0);
    expect(data.cashObligations.upcomingPayments).toEqual([]);
  });

  it("sums pagos que no registraste to 0 when no COMPLETED order carries a balance", () => {
    const data = build([
      makeOrder({
        id: "deliveredPaid",
        status: "COMPLETED",
        totalCost: 5000,
        payments: [{ amount: 5000, paymentDate: utc(2026, 5, 1) }],
      }),
      makeOrder({ id: "open", totalCost: 3000 }),
    ]);
    expect(data.unrecordedPayments.totalMinor).toBe(0);
  });

  it("keeps pagado vs pendiente reading the gross balance of a COMPLETED order (regression guard, FR-06-19)", () => {
    const data = build([
      makeOrder({
        id: "delivered",
        status: "COMPLETED",
        totalCost: 9000,
        payments: [{ amount: 1000, paymentDate: utc(2026, 5, 1) }],
      }),
    ]);
    // Committed 9000, paid 1000: the identity paid + pendiente = committed must still hold, and the
    // pendiente leg must still be the gross 8000 — never scoped away, never netted of adjustments.
    expect(data.paidVsOutstanding).toMatchObject({ committedMinor: 9000, paidMinor: 1000, outstandingMinor: 8000 });
  });

  it("respects the FX-reconciliation exclusion on pagos que no registraste (FR-06-13)", () => {
    const data = build([
      makeOrder({
        id: "fxPendingDelivered",
        status: "COMPLETED",
        currencyCode: "EUR",
        exchangeRate: 1.1,
        exchangeRateBaseCode: null,
        totalCost: 10000,
      }),
      makeOrder({ id: "usdDelivered", status: "COMPLETED", totalCost: 3000 }),
    ]);
    expect(data.unrecordedPayments.totalMinor).toBe(3000);
    expect(data.unrecordedPayments.isPartial).toBe(true);
    expect(data.unrecordedPayments.excludedOrderCount).toBe(1);
  });

  it("reduces outstanding only in the month each product allocation was paid", () => {
    const data = build(
      [
        makeOrder({
          id: "product",
          orderDate: utc(2026, 5, 1),
          totalCost: 5000,
          payments: [
            { amount: 1000, paymentDate: utc(2026, 5, 15) },
            { amount: 2000, paymentDate: utc(2026, 6, 1) },
          ],
        }),
      ],
      { range: { start: utc(2026, 5, 1), end: utc(2026, 7, 1) } },
    );
    expect(data.outstandingTrend.series.slice(-2).map((m) => m.totalMinor)).toEqual([4000, 2000]);
  });
});

it("keeps the category and store breakdowns equal to the rounded source cost", () => {
  const products = ["a", "b"].map((id) =>
    makeOrder({
      id,
      batchId: "batch",
      currencyCode: "PEN",
      exchangeRate: 0.5,
      exchangeRateBaseCode: "USD",
      totalCost: 1,
      items: [
        { id, name: id, productTypeKey: id, quantity: 1, unitPrice: 1, deliveryState: "NONE", deliveryDates: [] },
      ],
    }),
  );
  const { collection } = build(products);
  expect(collection.topStores[0].committedMinor).toBe(1);
  expect(collection.spendByType).toMatchObject([{ productTypeKey: "a", committedMinor: 1 }]);
});
it("distributes PEN 7.07 across two USD 1.01 rows at 3.5", () => {
  const orders = ["z", "a"].map((id) =>
    makeOrder({
      id,
      batchId: "pair",
      totalCost: 101,
      exchangeRate: 3.5,
      exchangeRateBaseCode: "PEN",
      expectedDeliveryFrom: utc(2026, 6, 20),
    }),
  );
  const result = build(orders, { baseCurrencyCode: "PEN" }).cashObligations;
  expect(result.currentMonth.totalMinor).toBe(707);
  expect(result.upcomingPayments.map((row) => row.baseOutstandingMinor)).toEqual([354, 353]);
});
it("counts both excluded products of one batch without FX", () => {
  const orders = ["z", "a"].map((id) =>
    makeOrder({ id, batchId: "pair", totalCost: 101, expectedDeliveryFrom: utc(2026, 6, 20) }),
  );
  expect(build(orders, { baseCurrencyCode: "PEN" }).cashObligations.currentMonth.excludedOrderCount).toBe(2);
});
