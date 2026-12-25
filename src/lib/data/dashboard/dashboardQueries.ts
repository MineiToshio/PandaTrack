import { cache } from "react";
import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { OPEN_PRODUCT_WHERE, readProducts, type Product } from "../orders/productQueries";

import { buildCashObligations, buildCashSummary, buildDashboardData, deriveOrder } from "./dashboardAggregation";
import { resolveDashboardRange, resolveTimeZone } from "./dashboardPeriods";
import type {
  CashSummary,
  DashboardData,
  DashboardDeliveryInput,
  DashboardOrderInput,
  DashboardRangeSelection,
} from "./dashboardTypes";

function toDashboardOrder(p: Product): DashboardOrderInput {
  return {
    id: p.id,
    batchId: p.batchId,
    humanReadableId: p.name,
    orderDate: p.purchaseDate,
    expectedDeliveryFrom: p.expectedDeliveryFrom,
    expectedDeliveryTo: p.expectedDeliveryTo,
    currencyCode: p.currencyCode,
    exchangeRate: p.exchangeRate ? Number(p.exchangeRate) : null,
    exchangeRateBaseCode: p.exchangeRateBaseCode,
    totalCost: p.lineTotal,
    status: p.status,
    store: p.store,
    items: [
      {
        id: p.id,
        name: p.name,
        quantity: p.quantity,
        productTypeKey: p.productTypeKey,
        unitPrice: p.unitPrice,
        deliveryState: p.deliveryState,
        deliveryDates: p.delivery ? [p.delivery.deliveryDate] : [],
      },
    ],
    payments: p.allocations.map((a) => ({ amount: a.amountMinor, paymentDate: a.payment.paymentDate })),
    parcel: p.delivery,
    openBalanceMinor: p.balance,
  };
}

async function fetchDashboardOrders(userId: string): Promise<DashboardOrderInput[]> {
  return (await readProducts(userId)).map(toDashboardOrder);
}

/**
 * Loads every delivery the collector owns, with the fields the spend rollup needs (`FR-06-07`,
 * `FR-06-08`, `BR-06-04`). Cancelled deliveries are still fetched (dashboard-wide convention: filter
 * cancelled state in the aggregation layer, not the query) rather than excluded here.
 */
export function readDashboardDeliveries(tx: Prisma.TransactionClient, userId: string) {
  return tx.delivery.findMany({
    where: { userId },
    select: {
      id: true,
      userId: true,
      storeId: true,
      cost: true,
      currencyCode: true,
      exchangeRate: true,
      exchangeRateBaseCode: true,
      deliveryDate: true,
      status: true,
    },
  });
}
async function fetchDashboardDeliveries(userId: string): Promise<DashboardDeliveryInput[]> {
  const rows = await readDashboardDeliveries(prisma, userId);
  return rows.map((row) => ({
    id: row.id,
    cost: row.cost,
    currencyCode: row.currencyCode,
    exchangeRate: row.exchangeRate ? Number(row.exchangeRate) : null,
    exchangeRateBaseCode: row.exchangeRateBaseCode,
    deliveryDate: row.deliveryDate,
    status: row.status,
  }));
}

/** Earliest instant the collector has any recorded activity, used to bound the `all` range preset. */
function findEarliestActivity(orders: DashboardOrderInput[], deliveries: DashboardDeliveryInput[]): Date | null {
  let earliest: number | null = null;
  for (const order of orders) {
    const candidates = [order.orderDate, ...order.payments.map((payment) => payment.paymentDate)];
    for (const candidate of candidates) {
      const time = candidate.getTime();
      if (earliest === null || time < earliest) {
        earliest = time;
      }
    }
  }
  for (const delivery of deliveries) {
    const time = delivery.deliveryDate.getTime();
    if (earliest === null || time < earliest) {
      earliest = time;
    }
  }
  return earliest === null ? null : new Date(earliest);
}

/**
 * Read-only dashboard entry point. Resolves the collector's currency/budget/timezone
 * context and their orders, then computes the single base-currency, period-aware `DashboardData`
 * payload. `selection` scopes only the trend series; when omitted it defaults to the last
 * six months. Current-period metrics are always fixed to the active period, independent of it.
 *
 * The selection is resolved here rather than by the caller because presets depend on the collector's
 * timezone and the `all` preset depends on how far back their data goes.
 */
export async function getDashboardData(userId: string, selection?: DashboardRangeSelection): Promise<DashboardData> {
  const [preferences, orders, deliveries] = await Promise.all([
    getCollectorPreferencesSnapshot(userId),
    fetchDashboardOrders(userId),
    fetchDashboardDeliveries(userId),
  ]);

  const now = new Date();
  const timezone = preferences?.timezone ?? null;
  const range = selection
    ? resolveDashboardRange(selection, now, timezone, findEarliestActivity(orders, deliveries))
    : undefined;

  return buildDashboardData({
    orders,
    deliveries,
    now,
    timezone,
    baseCurrencyCode: preferences?.baseCurrencyCode ?? null,
    budgetAmountMinor: preferences?.budgetAmount ?? null,
    budgetResetDayOfMonth: preferences?.budgetResetDayOfMonth ?? null,
    range,
  });
}

/**
 * What the collector owes, for the strip above the Orders list. It reads only the open products and
 * runs them through the dashboard's own sums, so both screens show the same figures.
 */
export const getCashSummary = cache(async (userId: string): Promise<CashSummary> => {
  const [preferences, products] = await Promise.all([
    getCollectorPreferencesSnapshot(userId),
    readProducts(userId, OPEN_PRODUCT_WHERE),
  ]);
  const hasProducts =
    products.length > 0 ||
    (await prisma.purchasedProduct.findFirst({ where: { userId }, select: { id: true } })) !== null;

  const now = new Date();
  const timeZone = resolveTimeZone(preferences?.timezone);
  const baseCurrencyCode = preferences?.baseCurrencyCode ?? null;
  const openOrders = products.map((product) => deriveOrder(toDashboardOrder(product)));
  const cashObligations = buildCashObligations(openOrders, baseCurrencyCode, now, timeZone);
  return buildCashSummary(openOrders, cashObligations, { baseCurrencyCode, now, timeZone, hasProducts });
});
