import { createTranslator } from "next-intl";
import { buildDashboardData } from "@/lib/data/dashboard/dashboardAggregation";
import type { BuildDashboardDataInput, DashboardOrderInput } from "@/lib/data/dashboard/dashboardTypes";
import components from "@/i18n/locales/es/components.json";
import dashboard from "@/i18n/locales/es/dashboard.json";

export const NOW = new Date("2026-07-15T12:00:00Z");
export const utc = (year: number, monthIndex: number, day: number): Date => new Date(Date.UTC(year, monthIndex, day));

/** The real Spanish copy, so a missing key or placeholder fails the test instead of passing as a key. */
export function translator(namespace: string) {
  const storeProductTypes = { figures: "Figuras", manga: "Manga" };
  return createTranslator({
    locale: "es",
    messages: { components, dashboard, storeProductTypes } as Record<string, unknown>,
    namespace,
  });
}

export function makeStore(id: string) {
  return { id, name: `Tienda ${id}`, slug: id, logoUrl: null };
}

type OrderOverrides = Partial<DashboardOrderInput> & { id: string };

export function makeOrder(overrides: OrderOverrides): DashboardOrderInput {
  const order: DashboardOrderInput = {
    humanReadableId: `PT-${overrides.id}`,
    orderDate: utc(2026, 6, 1),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: "USD",
    totalCost: 0,
    status: "OPEN",
    store: makeStore("a"),
    items: [],
    payments: [],
    openBalanceMinor: 0,
    ...overrides,
  };
  if (overrides.openBalanceMinor === undefined) {
    order.openBalanceMinor = order.totalCost - order.payments.reduce((sum, payment) => sum + payment.amount, 0);
  }
  return order;
}

export function buildData(orders: DashboardOrderInput[], overrides: Partial<BuildDashboardDataInput> = {}) {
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
