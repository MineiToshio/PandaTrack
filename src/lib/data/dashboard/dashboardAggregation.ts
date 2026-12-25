import { getCurrencyDecimals, MINOR_UNITS_PER_MAJOR } from "@/lib/currency";
import { allocateConvertedMinor } from "@/lib/orders/productAllocation";
import {
  BUDGET_WARNING_THRESHOLD_PERCENT,
  DASHBOARD_ACTIVITY_LIST_LIMIT,
  DASHBOARD_TOP_STORES_LIMIT,
  DASHBOARD_UPCOMING_ARRIVAL_DAYS,
  DASHBOARD_UPCOMING_MONTHS,
} from "./dashboardConstants";
import {
  enumerateMonthKeys,
  getBudgetCycleRange,
  getCalendarMonthRange,
  getDefaultDashboardRange,
  getMonthEndExclusive,
  getMonthKeyAhead,
  getTodayStart,
  isWithinRange,
  resolveTimeZone,
  toMonthKey,
} from "./dashboardPeriods";
import { isEligibleForDelivery } from "@/lib/deliveries/deliveryState";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import { resolveOrderArrivalDueDate } from "@/lib/orders/orderDerivedState";
import {
  formatPaymentDueMonth,
  isPaymentOverdue,
  matchesPaymentDue,
  resolvePaymentStartDate,
  type PaymentDueFilter,
} from "@/lib/orders/paymentDue";
import { resolveProductArrival } from "@/lib/orders/productArrivalWindow";
import { needsFxReconciliation } from "@/lib/fx/reconciliation";
import {
  computeOutstandingMinor,
  computePaidMinor,
  hasOrderArrived,
  isCancelled,
  isCancelledDelivery,
  rollUpToBaseCurrency,
  type RollupItem,
} from "./dashboardRollup";
import type {
  ActivityBlock,
  ArrivalOrderSummary,
  ArrivalPunctuality,
  BaseCurrencyTotal,
  BudgetBlock,
  BudgetStatus,
  BuildDashboardDataInput,
  CashObligationsBlock,
  CashSummary,
  CollectionBlock,
  CommittedTrendBlock,
  DashboardData,
  DeliveryStateCount,
  DashboardDeliveryInput,
  DashboardOrderInput,
  DateRange,
  MonthKey,
  MonthlyObligation,
  OrderSummary,
  OutstandingTrendBlock,
  PaidVsOutstandingBlock,
  SpendBlock,
  StatusCount,
  StoreCashRow,
  UpcomingPayment,
  UpcomingPaymentDueState,
} from "./dashboardTypes";

const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

/** An order enriched with the derivations every block shares. Amounts stay in order currency. */
export type DerivedOrder = {
  input: DashboardOrderInput;
  /**
   * Product cost less the recorded payments, in the source currency.
   */
  outstandingMinor: number;
  paidMinor: number;
  hasArrived: boolean;
  /** Canonical open balance (`BR-06-08`), computed upstream; see `DashboardOrderInput.openBalanceMinor`. */
  openBalanceMinor: number;
};

export function deriveOrder(input: DashboardOrderInput): DerivedOrder {
  return {
    input,
    outstandingMinor: computeOutstandingMinor(input.totalCost, input.payments),
    paidMinor: computePaidMinor(input.payments),
    hasArrived: hasOrderArrived(input.items),
    openBalanceMinor: input.openBalanceMinor,
  };
}

/** Same month bucket, disregarding day. */
function isSameMonth(a: MonthKey, b: MonthKey): boolean {
  return a.year === b.year && a.month === b.month;
}

/** Builds a rollup item from an order-currency amount, carrying the order's FX context. */
function toRollupItem(order: DashboardOrderInput, amountMinor: number): RollupItem {
  return {
    amountMinor,
    batchId: order.batchId,
    currencyCode: order.currencyCode,
    exchangeRate: order.exchangeRate,
    exchangeRateBaseCode: order.exchangeRateBaseCode,
  };
}

/** Builds a rollup item from a delivery's shipping cost, carrying the delivery's own FX context. */
function toDeliveryRollupItem(delivery: DashboardDeliveryInput): RollupItem {
  return {
    amountMinor: delivery.cost,
    currencyCode: delivery.currencyCode,
    exchangeRate: delivery.exchangeRate,
    exchangeRateBaseCode: delivery.exchangeRateBaseCode,
  };
}

function buildOrderSummary(
  order: DerivedOrder,
  baseCurrencyCode: string | null,
  baseTotalCostMinor: number | null,
): OrderSummary {
  return {
    orderId: order.input.id,
    humanReadableId: order.input.humanReadableId,
    storeName: order.input.store.name,
    storeLogoUrl: order.input.store.logoUrl,
    orderDate: order.input.orderDate,
    expectedDeliveryFrom: order.input.expectedDeliveryFrom,
    expectedDeliveryTo: order.input.expectedDeliveryTo,
    status: order.input.status,
    currencyCode: order.input.currencyCode,
    totalCostMinor: order.input.totalCost,
    baseTotalCostMinor,
    outstandingMinor: order.outstandingMinor,
    isFxPending: baseCurrencyCode ? needsFxReconciliation(order.input, baseCurrencyCode) : false,
  };
}

/**
 * `FR-06-02`, `FR-06-03`, `FR-06-04`, `FR-06-05`, `FR-06-21` (`FR-06-27`, `BR-06-08`, `ADR 0033`).
 *
 * `orders` must already be scoped to **open** orders (`status != COMPLETED`) by the caller: the
 * exclusion is applied once, in `buildDashboardData`, mirroring how the FX-reconciliation exclusion
 * is centralized (`FR-06-13`) rather than re-derived per zone. Every sum below reads the canonical
 * `openBalanceMinor` (`BR-06-08`), derived from the product total and its direct allocations.
 */
export function buildCashObligations(
  orders: DerivedOrder[],
  baseCurrencyCode: string | null,
  now: Date,
  timeZone: string,
): CashObligationsBlock {
  const todayStart = getTodayStart(now, timeZone);
  const outstandingOrders = orders.filter((order) => order.openBalanceMinor > 0);
  const datedOutstanding = outstandingOrders.filter((order) => resolvePaymentStartDate(order.input) !== null);
  // Every dated figure asks the predicate the Orders list applies to its `due` parameter, so a
  // figure and the list behind it hold the same products.
  const sumDue = (filter: PaymentDueFilter): BaseCurrencyTotal =>
    rollUpToBaseCurrency(
      outstandingOrders
        .filter((order) => matchesPaymentDue(order.input, filter, todayStart))
        .map((order) => toRollupItem(order.input, order.openBalanceMinor)),
      baseCurrencyCode,
    );

  const currentMonth = sumDue({ kind: "month", month: resolveCurrentDueMonth(now, timeZone) });
  const overdue = sumDue({ kind: "overdue" });

  const upcomingMonths: MonthlyObligation[] = [];
  let upcomingMonthsIsPartial = false;
  for (let monthsAhead = 1; monthsAhead <= DASHBOARD_UPCOMING_MONTHS; monthsAhead += 1) {
    const monthKey = getMonthKeyAhead(now, timeZone, monthsAhead);
    const monthTotal = sumDue({ kind: "month", month: formatPaymentDueMonth(monthKey) });
    upcomingMonthsIsPartial = upcomingMonthsIsPartial || monthTotal.isPartial;
    upcomingMonths.push({ ...monthKey, totalMinor: monthTotal.totalMinor });
  }

  const totalOutstanding = rollUpToBaseCurrency(
    outstandingOrders.map((order) => toRollupItem(order.input, order.openBalanceMinor)),
    baseCurrencyCode,
  );

  const noDateOutstanding = sumDue({ kind: "none" });
  const monthEnd = getCalendarMonthRange(now, timeZone).end;
  const upcomingPayments = buildUpcomingPayments(datedOutstanding, baseCurrencyCode, todayStart, monthEnd);

  return {
    currentMonth,
    overdue,
    upcomingMonths,
    upcomingMonthsIsPartial,
    totalOutstanding,
    noDateOutstanding,
    upcomingPayments,
  };
}

/** The current month as the `due` value that lists it. */
function resolveCurrentDueMonth(now: Date, timeZone: string): string {
  return formatPaymentDueMonth(toMonthKey(getTodayStart(now, timeZone)));
}

/**
 * The debt at a glance. Takes the open products and only whether there is any other, so the Orders
 * page can build it without reading everything that was ever received.
 */
export function buildCashSummary(
  openOrders: DerivedOrder[],
  cashObligations: Pick<CashObligationsBlock, "totalOutstanding" | "currentMonth" | "overdue">,
  context: { baseCurrencyCode: string | null; now: Date; timeZone: string; hasProducts: boolean },
): CashSummary {
  const { baseCurrencyCode, now, timeZone, hasProducts } = context;
  const todayStart = getTodayStart(now, timeZone);
  const isLate = ({ input }: DerivedOrder) =>
    input.items.some(
      ({ deliveryState }) =>
        resolveArrivalState(resolveProductArrival({ ...input, deliveryState }), todayStart) === "overdue",
    );
  return {
    baseCurrencyCode,
    totalOutstanding: cashObligations.totalOutstanding,
    currentMonth: cashObligations.currentMonth,
    overdue: cashObligations.overdue,
    currentMonthDue: resolveCurrentDueMonth(now, timeZone),
    readyCount: openOrders.filter(({ input }) =>
      input.items.some(({ deliveryState }) => deliveryState === "ARRIVED_AT_STORE"),
    ).length,
    lateCount: openOrders.filter(isLate).length,
    withBalanceCount: openOrders.filter((order) => order.openBalanceMinor > 0).length,
    hasProducts,
  };
}

/**
 * Debt per store, over the same open balances as the total. The converted amounts are the total's
 * own rounded value split across its products, so the rows add up to it exactly.
 */
function buildStoreCashRows(orders: DerivedOrder[], baseCurrencyCode: string | null): StoreCashRow[] {
  const outstanding = orders.filter((order) => order.input.status !== "COMPLETED" && order.openBalanceMinor > 0);
  const amounts = collectionValues(outstanding, baseCurrencyCode, (order) => order.openBalanceMinor);
  const rows = new Map<string, StoreCashRow>();
  for (const { input } of orders) {
    const { id, name, slug, logoUrl } = input.store;
    const row = rows.get(id) ?? {
      storeId: id,
      storeName: name,
      storeSlug: slug,
      storeLogoUrl: logoUrl,
      outstandingMinor: 0,
      isPartial: false,
      productCount: 0,
    };
    row.productCount += 1;
    rows.set(id, row);
  }
  for (const order of outstanding) {
    const row = rows.get(order.input.store.id)!;
    const converted = amounts.get(order);
    if (converted !== undefined) row.outstandingMinor += converted;
    else if (baseCurrencyCode) row.isPartial = true;
  }
  return [...rows.values()].sort(
    (a, b) => b.outstandingMinor - a.outstandingMinor || a.storeName.localeCompare(b.storeName),
  );
}

/**
 * Overdue once the last day passed. Otherwise the first day decides, with the lookahead window
 * "próximas llegadas" uses: a window that already started is due soon however late it closes.
 */
function resolveUpcomingPaymentDueState(order: DashboardOrderInput, todayStart: Date): UpcomingPaymentDueState {
  if (isPaymentOverdue(order, todayStart)) return "overdue";
  const daysAhead = (resolvePaymentStartDate(order)!.getTime() - todayStart.getTime()) / MILLISECONDS_PER_DAY;
  return daysAhead <= DASHBOARD_UPCOMING_ARRIVAL_DAYS ? "soon" : "scheduled";
}

/** Ahead of the window, its first day; once it started, the last one, which is the one that can be missed. */
function resolveUpcomingPaymentDate(order: DashboardOrderInput, todayStart: Date): Date {
  const start = resolvePaymentStartDate(order)!;
  return start >= todayStart ? start : resolveOrderArrivalDueDate(order)!;
}

/**
 * "Lo que toca pagar": per-order balances the collector still has ahead of them.
 *
 * `COMPLETED` orders never reach this function: `buildCashObligations`'s caller already scopes
 * `orders` to open orders (`FR-06-27`), the same exclusion every figure in this block shares. A
 * delivered pedido that still owes money is real debt in a broader sense (it is real, just not
 * "open debt" anymore, see `ADR 0033`), but it would never have been "upcoming" here either way:
 * its arrival date is in the past and, sorted ascending by that date, those rows would sit
 * permanently at the top and push out everything the collector actually has coming. That is how a
 * set of years-old delivered pedidos once occupied all five rows of this widget. Those balances
 * have their own door now: the "pagos que no registraste" diagnostic (`FR-06-28`), the orders list
 * "Con saldo pendiente" filter, and the warning chip on their own rows (`FR-05-35`).
 */
function buildUpcomingPayments(
  datedOutstanding: DerivedOrder[],
  baseCurrencyCode: string | null,
  todayStart: Date,
  monthEnd: Date,
): UpcomingPayment[] {
  const values = collectionValues(
    datedOutstanding,
    baseCurrencyCode,
    (order) => order.openBalanceMinor,
    (order) => {
      const due = resolvePaymentStartDate(order.input)!;
      return due < monthEnd ? "current" : due.toISOString().slice(0, 7);
    },
  );
  return datedOutstanding
    .slice()
    .sort(
      (a, b) =>
        Number(isPaymentOverdue(b.input, todayStart)) - Number(isPaymentOverdue(a.input, todayStart)) ||
        resolvePaymentStartDate(a.input)!.getTime() - resolvePaymentStartDate(b.input)!.getTime(),
    )
    .map((order) => {
      const fxPending = baseCurrencyCode ? needsFxReconciliation(order.input, baseCurrencyCode) : true;
      const baseOutstandingMinor = values.get(order) ?? null;
      return {
        orderId: order.input.id,
        humanReadableId: order.input.humanReadableId,
        storeName: order.input.store.name,
        storeLogoUrl: order.input.store.logoUrl,
        dueDate: resolveUpcomingPaymentDate(order.input, todayStart),
        currencyCode: order.input.currencyCode,
        outstandingMinor: order.openBalanceMinor,
        baseOutstandingMinor,
        isFxPending: fxPending,
        dueState: resolveUpcomingPaymentDueState(order.input, todayStart),
      };
    });
}

/** Sums an order's payments that fall in a range, in order currency. */
function sumPaymentsInRange(order: DashboardOrderInput, range: DateRange): number {
  return order.payments.reduce(
    (sum, payment) => (isWithinRange(payment.paymentDate, range) ? sum + payment.amount : sum),
    0,
  );
}

/**
 * Budget consumption for the current cycle: money that actually left the collector's hands inside
 * the cycle, never an order total (`FR-06-06`, `BR-06-03`).
 *
 * It reads the same disbursed-cash-out definition `buildSpend` uses (`BR-06-04`): order payment
 * allocations bucketed by their payment date, plus non-cancelled `Delivery.cost` bucketed by its
 * shipping date. A shipping cost is money spent in the cycle exactly like a payment is, so leaving
 * it out let a cycle's real cash-out exceed the budget while the meter still read under it. The two
 * figures differ only in their window: the budget follows the configured cycle, disbursed spend
 * follows the calendar month.
 */
function buildBudget(
  orders: DerivedOrder[],
  deliveries: DashboardDeliveryInput[],
  baseCurrencyCode: string | null,
  budgetAmountMinor: number | null,
  now: Date,
  timeZone: string,
  resetDay: number | null,
): BudgetBlock {
  const cycleRange = getBudgetCycleRange(now, timeZone, resetDay);
  const consumedItems = [
    ...orders
      .map((order) => toRollupItem(order.input, sumPaymentsInRange(order.input, cycleRange)))
      .filter((item) => item.amountMinor > 0),
    ...deliveries.filter((delivery) => isWithinRange(delivery.deliveryDate, cycleRange)).map(toDeliveryRollupItem),
  ];
  const consumed = rollUpToBaseCurrency(consumedItems, baseCurrencyCode);

  const isConfigured = budgetAmountMinor !== null && budgetAmountMinor > 0;
  const percentage = isConfigured ? Math.floor((consumed.totalMinor / budgetAmountMinor) * 100) : null;
  const status = isConfigured ? resolveBudgetStatus(consumed.totalMinor, budgetAmountMinor) : null;
  const daysLeftInCycle = resolveDaysLeftInCycle(cycleRange.end, now, timeZone);
  const remainingMinor = isConfigured ? budgetAmountMinor - consumed.totalMinor : 0;

  return {
    isConfigured,
    budgetAmountMinor: budgetAmountMinor ?? null,
    consumedMinor: consumed.totalMinor,
    consumedIsPartial: consumed.isPartial,
    percentage,
    status,
    resetDayOfMonth: resetDay,
    cycleStart: cycleRange.start,
    cycleEnd: cycleRange.end,
    daysLeftInCycle,
    // A pace read off a partial consumed figure is not a pace: unconverted spend may already have
    // used up what it says is left.
    dailyAllowanceMinor: consumed.isPartial
      ? null
      : resolveDailyAllowanceMinor(remainingMinor, daysLeftInCycle, baseCurrencyCode),
  };
}

/**
 * The remaining budget spread evenly over the days left, floored to the smallest amount the base
 * currency actually DISPLAYS, so following the shown figure to the letter can never end the cycle
 * over budget. Money is stored ×100 for every currency, so for a zero-decimal one (JPY, CLP, KRW)
 * flooring in minor units is not enough: ¥200 over 3 days is 6666 minor, which renders rounded as
 * ¥67, and ¥67 × 3 overspends. Null when nothing is left to spread, or the share is below one
 * displayable unit.
 */
function resolveDailyAllowanceMinor(
  remainingMinor: number,
  daysLeft: number,
  baseCurrencyCode: string | null,
): number | null {
  if (remainingMinor <= 0) {
    return null;
  }
  const displayStepMinor = baseCurrencyCode ? MINOR_UNITS_PER_MAJOR / 10 ** getCurrencyDecimals(baseCurrencyCode) : 1;
  const allowanceMinor = Math.floor(remainingMinor / daysLeft / displayStepMinor) * displayStepMinor;
  return allowanceMinor > 0 ? allowanceMinor : null;
}

/**
 * Civil days left in the budget cycle, today included: the cycle end is the next reset day
 * (exclusive), so on the cycle's last day this is 1. Both instants are UTC midnights of civil
 * days, so the difference is an exact multiple of a day.
 */
function resolveDaysLeftInCycle(cycleEnd: Date, now: Date, timeZone: string): number {
  const todayStart = getTodayStart(now, timeZone);
  return Math.max(1, Math.round((cycleEnd.getTime() - todayStart.getTime()) / MILLISECONDS_PER_DAY));
}

/**
 * Budget status thresholds: green below 80%, amber from 80% to 100% inclusive, red above
 * 100%. Compared in exact minor units rather than against the floored display percentage, so a cycle
 * at 100.4% of budget resolves to `over` instead of rounding down into `warning`.
 */
function resolveBudgetStatus(consumedMinor: number, budgetAmountMinor: number): BudgetStatus {
  if (consumedMinor > budgetAmountMinor) {
    return "over";
  }
  if (consumedMinor * 100 >= budgetAmountMinor * BUDGET_WARNING_THRESHOLD_PERCENT) {
    return "warning";
  }
  return "under";
}

/**
 * Disbursed spend: order payments plus delivery shipping cost, merged into one total rather than
 * charted as separate series — a shipping cost sits on a completely different scale than an order
 * total, so a shared series would be disproportionate (`BR-06-04`, `BR-06-09`).
 */
function buildSpend(
  orders: DerivedOrder[],
  deliveries: DashboardDeliveryInput[],
  baseCurrencyCode: string | null,
  range: DateRange,
  now: Date,
  timeZone: string,
): SpendBlock {
  const monthRange = getCalendarMonthRange(now, timeZone);
  const currentMonthDeliveries = deliveries
    .filter((delivery) => isWithinRange(delivery.deliveryDate, monthRange))
    .map(toDeliveryRollupItem);
  const currentMonthItems = [
    ...orders
      .map((order) => toRollupItem(order.input, sumPaymentsInRange(order.input, monthRange)))
      .filter((item) => item.amountMinor > 0),
    ...currentMonthDeliveries,
  ];
  const currentMonth = rollUpToBaseCurrency(currentMonthItems, baseCurrencyCode);

  const monthlySeries = enumerateMonthKeys(range).map((monthKey) => {
    const monthItems = [
      ...orders
        .map((order) => toRollupItem(order.input, sumPaymentsInMonth(order.input, monthKey)))
        .filter((item) => item.amountMinor > 0),
      ...deliveries
        .filter((delivery) => isSameMonth(toMonthKey(delivery.deliveryDate), monthKey))
        .map(toDeliveryRollupItem),
    ];
    const monthTotal = rollUpToBaseCurrency(monthItems, baseCurrencyCode);
    return { key: monthKey, total: monthTotal };
  });
  const monthlySeriesIsPartial = monthlySeries.some((entry) => entry.total.isPartial);

  return {
    currentMonthMinor: currentMonth.totalMinor,
    currentMonthIsPartial: currentMonth.isPartial,
    currentMonthDeliveriesMinor: rollUpToBaseCurrency(currentMonthDeliveries, baseCurrencyCode).totalMinor,
    monthlySeries: monthlySeries.map((entry) => ({ ...entry.key, totalMinor: entry.total.totalMinor })),
    monthlySeriesIsPartial,
  };
}

/**
 * Outstanding debt trend ("deuda viva"), `FR-06-21` (`FR-06-27`, `BR-06-08`): the open balance as
 * it stood at the close of each month in the range. `orders` must already be scoped to open orders
 * by the caller, the same exclusion every other figure in `buildCashObligations` shares.
 *
 * Each product enters on its purchase day. Subtract direct allocations on the payment day.
 */
function buildOutstandingTrend(
  orders: DerivedOrder[],
  baseCurrencyCode: string | null,
  range: DateRange,
): OutstandingTrendBlock {
  let isPartial = false;

  const series = enumerateMonthKeys(range).map((monthKey) => {
    const monthEnd = getMonthEndExclusive(monthKey).getTime();
    const items = orders
      .filter((order) => order.input.orderDate.getTime() < monthEnd)
      .map((order) => {
        const paidByThen = order.input.payments.reduce(
          (sum, payment) => (payment.paymentDate.getTime() < monthEnd ? sum + payment.amount : sum),
          0,
        );
        return toRollupItem(order.input, Math.max(0, order.input.totalCost - paidByThen));
      });
    const monthTotal = rollUpToBaseCurrency(items, baseCurrencyCode);
    isPartial = isPartial || monthTotal.isPartial;
    return { ...monthKey, totalMinor: monthTotal.totalMinor };
  });

  return { series, isPartial };
}

/**
 * Committed value trend: the total value of the orders *placed* in each month of the range.
 *
 * Deliberately the counterpart of `buildSpend`, which tracks money that actually left the
 * collector's hands. An order's full cost lands in the month it was placed, regardless of when it
 * is paid, so the pair reads as "what I took on" against "what I have paid down"; the gap between
 * them is what `buildOutstandingTrend` then carries forward as debt.
 */
function buildCommittedTrend(
  orders: DerivedOrder[],
  baseCurrencyCode: string | null,
  range: DateRange,
): CommittedTrendBlock {
  let isPartial = false;

  const series = enumerateMonthKeys(range).map((monthKey) => {
    const items = orders
      .filter((order) => isSameMonth(toMonthKey(order.input.orderDate), monthKey))
      .map((order) => toRollupItem(order.input, order.input.totalCost));
    const monthTotal = rollUpToBaseCurrency(items, baseCurrencyCode);
    isPartial = isPartial || monthTotal.isPartial;
    return { ...monthKey, totalMinor: monthTotal.totalMinor };
  });

  return { series, isPartial };
}

/** Sums an order's payments bucketed into a specific month, in order currency. */
function sumPaymentsInMonth(order: DashboardOrderInput, monthKey: MonthKey): number {
  return order.payments.reduce(
    (sum, payment) => (isSameMonth(toMonthKey(payment.paymentDate), monthKey) ? sum + payment.amount : sum),
    0,
  );
}

function buildActivity(
  orders: DerivedOrder[],
  baseCurrencyCode: string | null,
  range: DateRange,
  now: Date,
  timeZone: string,
): ActivityBlock {
  const values = collectionValues(orders, baseCurrencyCode);
  const toSummary = (order: DerivedOrder): OrderSummary =>
    buildOrderSummary(order, baseCurrencyCode, values.get(order) ?? null);

  // Arrival rows carry the products their quick-arrival modal would offer, so the dashboard can
  // log a delivery inline without a second round trip. The eligibility predicate is the delivery
  // domain's own (`isEligibleForDelivery`), never a copy of the rule: the dashboard must not be
  // able to offer a product that `createDelivery` would then refuse.
  //
  // It is defensive today, because `hasOrderArrived` drops an order from these lists as soon as any
  // product leaves `NONE`, so the rows only ever hold fully-open orders. It stays because that
  // definition is not this module's to depend on.
  const toArrivalSummary = (order: DerivedOrder): ArrivalOrderSummary => ({
    ...toSummary(order),
    quickArrivalItems: order.input.items
      .filter((item) => isEligibleForDelivery(item.deliveryState))
      .map((item) => ({ id: item.id, name: item.name, quantity: item.quantity })),
  });
  const recentOrders = orders
    .slice()
    .sort((a, b) => b.input.orderDate.getTime() - a.input.orderDate.getTime())
    .slice(0, DASHBOARD_ACTIVITY_LIST_LIMIT)
    .map(toSummary);

  const todayStart = getTodayStart(now, timeZone);
  const arrivalWindowEnd = new Date(todayStart.getTime() + DASHBOARD_UPCOMING_ARRIVAL_DAYS * MILLISECONDS_PER_DAY);
  const notArrived = orders.filter((order) => !order.hasArrived);

  const upcomingArrivals = notArrived
    .filter((order) => {
      const from = order.input.expectedDeliveryFrom;
      return from !== null && from.getTime() >= todayStart.getTime() && from.getTime() < arrivalWindowEnd.getTime();
    })
    .sort((a, b) => a.input.expectedDeliveryFrom!.getTime() - b.input.expectedDeliveryFrom!.getTime())
    .slice(0, DASHBOARD_ACTIVITY_LIST_LIMIT)
    .map(toArrivalSummary);

  // Not sliced: `overdueArrivals.length` also drives the "Atrasados" tab count badge, which must
  // reflect the true total. The component caps the rendered rows at `DASHBOARD_ACTIVITY_LIST_LIMIT`.
  const overdueArrivals = notArrived
    .map((order) => ({ order, dueDate: resolveArrivalDueDate(order.input) }))
    .filter((entry) => entry.dueDate !== null && entry.dueDate.getTime() < todayStart.getTime())
    .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime())
    .map((entry) => toArrivalSummary(entry.order));

  const placedVsArrived = enumerateMonthKeys(range).map((monthKey) => {
    const placedCount = orders.filter((order) => isSameMonth(toMonthKey(order.input.orderDate), monthKey)).length;
    const arrivedCount = orders.filter(
      (order) => order.hasArrived && isSameMonth(toMonthKey(resolveArrivalBucketDate(order.input)), monthKey),
    ).length;
    return { ...monthKey, placedCount, arrivedCount };
  });

  const punctuality = buildPunctuality(orders);

  return { recentOrders, upcomingArrivals, overdueArrivals, placedVsArrived, punctuality };
}

/**
 * Overdue reference date for an unfulfilled arrival: window close, or its start when there is no
 * close. Delegates so the dashboard, the orders list chip and the "Entrega atrasada" filter cannot
 * drift apart on what "late" means.
 */
function resolveArrivalDueDate(order: DashboardOrderInput): Date | null {
  return resolveOrderArrivalDueDate(order);
}

/**
 * Earliest dated evidence that an order reached the store: the dispatch date of its first
 * non-cancelled delivery. The store can only dispatch what it already holds, so the order had
 * arrived by then. Orders whose items were only flagged `ARRIVED_AT_STORE` by hand carry no
 * delivery and therefore no date, which is why this returns null instead of guessing.
 */
function resolveArrivalEvidenceDate(order: DashboardOrderInput): Date | null {
  let earliest: number | null = null;
  for (const item of order.items) {
    for (const dispatchedAt of item.deliveryDates) {
      const time = dispatchedAt.getTime();
      if (earliest === null || time < earliest) {
        earliest = time;
      }
    }
  }
  return earliest === null ? null : new Date(earliest);
}

/**
 * Bucket date for an arrived order in the placed-vs-arrived series. Uses the dated arrival evidence
 * when the order was delivered, and falls back to its expected-arrival start (then its order date)
 * for orders marked arrived by hand, which carry no timestamp.
 */
function resolveArrivalBucketDate(order: DashboardOrderInput): Date {
  return resolveArrivalEvidenceDate(order) ?? order.expectedDeliveryFrom ?? order.orderDate;
}

/**
 * Punctuality among arrived orders. An order is judged only when it carries both an
 * expected window and dated arrival evidence: it is on time when that evidence lands on or before
 * the window close, late otherwise. Everything else is counted as unknown rather than guessed —
 * comparing the window against *today* would silently reclassify every past arrival as late.
 */
function buildPunctuality(orders: DerivedOrder[]): ArrivalPunctuality {
  let onTimeCount = 0;
  let lateCount = 0;
  let unknownCount = 0;

  for (const order of orders) {
    if (!order.hasArrived) {
      continue;
    }
    const dueDate = resolveArrivalDueDate(order.input);
    const arrivedAt = resolveArrivalEvidenceDate(order.input);
    if (dueDate === null || arrivedAt === null) {
      unknownCount += 1;
      continue;
    }
    if (arrivedAt.getTime() <= dueDate.getTime()) {
      onTimeCount += 1;
    } else {
      lateCount += 1;
    }
  }

  return { onTimeCount, lateCount, unknownCount };
}

/** Allocate the rounded source total once so category and store breakdowns reconcile. */
function collectionValues(
  orders: DerivedOrder[],
  base: string | null,
  amount = (order: DerivedOrder) => order.input.totalCost,
  period: (order: DerivedOrder) => string = () => "",
) {
  const amounts = new Map<DerivedOrder, number>();
  if (!base) return amounts;
  const groups = new Map<string, DerivedOrder[]>();
  for (const order of orders) {
    const p = order.input;
    if (needsFxReconciliation(p, base)) continue;
    const key = JSON.stringify([
      period(order),
      p.batchId ?? p.id,
      p.currencyCode,
      p.exchangeRate,
      p.exchangeRateBaseCode,
    ]);
    const group = groups.get(key) ?? [];
    group.push(order);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const first = group[0].input;
    const converted = allocateConvertedMinor(group.map(amount), first.currencyCode === base ? 1 : first.exchangeRate!);
    group.forEach((order, index) => amounts.set(order, converted[index]));
  }
  return amounts;
}

function buildCollection(orders: DerivedOrder[], baseCurrencyCode: string | null): CollectionBlock {
  const totalOrders = orders.length;
  const totalProducts = orders.reduce(
    (sum, order) => sum + order.input.items.reduce((itemSum, item) => itemSum + item.quantity, 0),
    0,
  );

  const totalStores = new Set(orders.map((order) => order.input.store.id)).size;

  const statusDistribution = buildStatusDistribution(orders);
  const productCountByType = buildProductCountByType(orders);
  const itemDeliveryStates = buildItemDeliveryStates(orders);
  const amounts = collectionValues(orders, baseCurrencyCode);
  const spendByType = buildSpendByType(orders, amounts);
  const topStores = buildTopStores(orders, amounts);

  return {
    totalOrders,
    totalProducts,
    totalStores,
    statusDistribution,
    spendByType: spendByType.entries,
    spendByTypeIsPartial: spendByType.isPartial,
    productCountByType,
    itemDeliveryStates,
    topStores: topStores.entries,
    topStoresIsPartial: topStores.isPartial,
  };
}

function buildStatusDistribution(orders: DerivedOrder[]): StatusCount[] {
  const counts = new Map<StatusCount["status"], number>();
  for (const order of orders) {
    counts.set(order.input.status, (counts.get(order.input.status) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([status, count]) => ({ status, count }));
}

function buildProductCountByType(orders: DerivedOrder[]): CollectionBlock["productCountByType"] {
  const counts = new Map<string | null, number>();
  for (const order of orders) {
    for (const item of order.input.items) {
      counts.set(item.productTypeKey, (counts.get(item.productTypeKey) ?? 0) + item.quantity);
    }
  }
  return Array.from(counts.entries())
    .map(([productTypeKey, quantity]) => ({ productTypeKey, quantity }))
    .sort((a, b) => b.quantity - a.quantity);
}

/** Product quantity split by item delivery state, so the dashboard can show how much has arrived. */
function buildItemDeliveryStates(orders: DerivedOrder[]): DeliveryStateCount[] {
  const counts = new Map<DeliveryStateCount["state"], number>();
  for (const order of orders) {
    for (const item of order.input.items) {
      counts.set(item.deliveryState, (counts.get(item.deliveryState) ?? 0) + item.quantity);
    }
  }
  return Array.from(counts.entries())
    .map(([state, quantity]) => ({ state, quantity }))
    .sort((a, b) => b.quantity - a.quantity);
}

/** One product carries its entire line cost. Multi-item input remains supported during transition. */
function buildSpendByType(
  orders: DerivedOrder[],
  amounts: Map<DerivedOrder, number>,
): { entries: CollectionBlock["spendByType"]; isPartial: boolean } {
  const totals = new Map<string | null, number>();
  let isPartial = false;

  for (const order of orders) {
    const committedBase = amounts.get(order);
    if (committedBase === undefined) {
      isPartial = true;
      continue;
    }

    const weights = resolveItemWeights(order.input.items);
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    if (totalWeight === 0) {
      continue;
    }

    order.input.items.forEach((item, index) => {
      const share = (committedBase * weights[index]) / totalWeight;
      totals.set(item.productTypeKey, (totals.get(item.productTypeKey) ?? 0) + share);
    });
  }

  const entries = Array.from(totals.entries())
    .map(([productTypeKey, committedMinor]) => ({ productTypeKey, committedMinor: Math.round(committedMinor) }))
    .filter((entry) => entry.committedMinor > 0)
    .sort((a, b) => b.committedMinor - a.committedMinor);
  return { entries, isPartial };
}

/**
 * How much of an order's committed value each item represents. Priced items are weighted by their
 * line value; when no item carries a price, quantity is the only signal available.
 */
function resolveItemWeights(items: DashboardOrderInput["items"]): number[] {
  const priced = items.map((item) => (item.unitPrice ?? 0) * item.quantity);
  const pricedTotal = priced.reduce((sum, weight) => sum + weight, 0);
  return pricedTotal > 0 ? priced : items.map((item) => item.quantity);
}

function buildTopStores(
  orders: DerivedOrder[],
  amounts: Map<DerivedOrder, number>,
): { entries: CollectionBlock["topStores"]; isPartial: boolean } {
  const byStore = new Map<
    string,
    {
      storeName: string;
      storeSlug: string;
      storeLogoUrl: string | null;
      committedMinor: number;
      orderCount: number;
    }
  >();
  let isPartial = false;

  for (const order of orders) {
    const entry = byStore.get(order.input.store.id) ?? {
      storeName: order.input.store.name,
      storeSlug: order.input.store.slug,
      storeLogoUrl: order.input.store.logoUrl,
      committedMinor: 0,
      orderCount: 0,
    };
    entry.orderCount += 1;
    const converted = amounts.get(order);
    if (converted === undefined) {
      isPartial = true;
    } else {
      entry.committedMinor += converted;
    }
    byStore.set(order.input.store.id, entry);
  }

  const entries = Array.from(byStore.entries())
    .map(([storeId, value]) => ({ storeId, ...value }))
    .sort((a, b) => b.committedMinor - a.committedMinor || b.orderCount - a.orderCount)
    .slice(0, DASHBOARD_TOP_STORES_LIMIT);
  return { entries, isPartial };
}

function buildPaidVsOutstanding(orders: DerivedOrder[], baseCurrencyCode: string | null): PaidVsOutstandingBlock {
  const committed = rollUpToBaseCurrency(
    orders.map((order) => toRollupItem(order.input, order.input.totalCost)),
    baseCurrencyCode,
  );
  const paid = rollUpToBaseCurrency(
    orders.map((order) => toRollupItem(order.input, order.paidMinor)),
    baseCurrencyCode,
  );
  const outstanding = rollUpToBaseCurrency(
    orders.map((order) => toRollupItem(order.input, order.outstandingMinor)),
    baseCurrencyCode,
  );

  return {
    committedMinor: committed.totalMinor,
    paidMinor: paid.totalMinor,
    outstandingMinor: outstanding.totalMinor,
    isPartial: committed.isPartial,
    excludedOrderCount: committed.excludedOrderCount,
  };
}

/**
 * "Lost on cancelled": sunk money retained on cancelled orders. A cancelled order that still
 * carries payments kept them deliberately (the cancel modal forces the keep/remove choice), so the
 * presence of payments is the signal that the money was lost rather than refunded or moved. Summed
 * in base currency through the shared rollup, so FX-unreconciled cancelled orders are excluded
 * exactly like every other total (`FR-06-13`). Cancelled orders with no payments contribute nothing.
 */
function buildLostOnCancelled(orders: DashboardOrderInput[], baseCurrencyCode: string | null): BaseCurrencyTotal {
  const items = orders
    .filter((order) => isCancelled(order.status))
    .map((order) => toRollupItem(order, computePaidMinor(order.payments)))
    .filter((item) => item.amountMinor > 0);
  return rollUpToBaseCurrency(items, baseCurrencyCode);
}

/**
 * "Pagos que no registraste" / "Payments you never recorded" (`FR-06-28`, `BR-06-13`, `ADR 0033`):
 * Σ `openBalanceMinor` over `COMPLETED` orders that still carry a balance, in base currency,
 * `FR-06-13`-compliant. Not debt: since a store in this market never hands the product over before
 * it is paid in full (`ADR 0032`'s axiom), a delivered order with a lingering balance is, by
 * definition, a payment the collector forgot to record. Follows
 * the same placement pattern as `buildLostOnCancelled` (`BR-06-12`): a quiet line, rendered only
 * when greater than 0, that never enters the disbursed-spend series or changes a historical rollup
 * retroactively.
 */
function buildUnrecordedPayments(orders: DerivedOrder[], baseCurrencyCode: string | null): BaseCurrencyTotal {
  const items = orders
    .filter((order) => order.input.status === "COMPLETED")
    .map((order) => toRollupItem(order.input, order.openBalanceMinor))
    .filter((item) => item.amountMinor > 0);
  return rollUpToBaseCurrency(items, baseCurrencyCode);
}

/**
 * Pure aggregation entry point: turns raw orders plus the collector's currency/budget/timezone
 * context into the single `DashboardData` payload consumed by every zone. Deterministic given its
 * inputs (including `now`), so it is unit-tested directly without a database.
 */
export function buildDashboardData(input: BuildDashboardDataInput): DashboardData {
  const { orders, deliveries, now, baseCurrencyCode, budgetAmountMinor, budgetResetDayOfMonth } = input;
  const timeZone = resolveTimeZone(input.timezone);
  const range = input.range ?? getDefaultDashboardRange(now, timeZone);

  const nonCancelled = orders.filter((order) => !isCancelled(order.status)).map(deriveOrder);
  // A free delivery adds nothing to any sum, so its currency needs no exchange rate either.
  const paidDeliveries = deliveries.filter((delivery) => !isCancelledDelivery(delivery.status) && delivery.cost !== 0);
  // The open-orders exclusion (`FR-06-27`, `ADR 0033`) is applied ONCE here, mirroring how the
  // FX-reconciliation exclusion is already centralized (`FR-06-13`), rather than re-derived inside
  // each figure below. Every obligation/debt figure this WO scopes reads `openOrders`; the figures
  // that deliberately stay unscoped (`FR-06-19`, and every other block) keep reading `nonCancelled`.
  const openOrders = nonCancelled.filter((order) => order.input.status !== "COMPLETED");

  const cashObligations = buildCashObligations(openOrders, baseCurrencyCode, now, timeZone);

  return {
    baseCurrencyCode,
    baseCurrencyConfigured: baseCurrencyCode !== null,
    timezone: timeZone,
    generatedAt: now,
    range,
    cashObligations,
    cashSummary: buildCashSummary(openOrders, cashObligations, {
      baseCurrencyCode,
      now,
      timeZone,
      hasProducts: orders.length > 0,
    }),
    stores: buildStoreCashRows(nonCancelled, baseCurrencyCode),
    budget: buildBudget(
      nonCancelled,
      paidDeliveries,
      baseCurrencyCode,
      budgetAmountMinor,
      now,
      timeZone,
      budgetResetDayOfMonth,
    ),
    spend: buildSpend(nonCancelled, paidDeliveries, baseCurrencyCode, range, now, timeZone),
    committedTrend: buildCommittedTrend(nonCancelled, baseCurrencyCode, range),
    outstandingTrend: buildOutstandingTrend(openOrders, baseCurrencyCode, range),
    activity: buildActivity(nonCancelled, baseCurrencyCode, range, now, timeZone),
    collection: buildCollection(nonCancelled, baseCurrencyCode),
    paidVsOutstanding: buildPaidVsOutstanding(nonCancelled, baseCurrencyCode),
    // Computed from the FULL orders list — the only figure that reads cancelled orders (`BR-06-10`).
    lostOnCancelled: buildLostOnCancelled(orders, baseCurrencyCode),
    // Computed from every non-cancelled order (open AND COMPLETED), then narrowed to COMPLETED
    // inside: a COMPLETED order was never in `openOrders` to begin with (`FR-06-28`).
    unrecordedPayments: buildUnrecordedPayments(nonCancelled, baseCurrencyCode),
  };
}
