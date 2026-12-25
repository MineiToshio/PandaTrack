import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: async () => {
    const translate = (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key;
    // Rich messages render as the key plus the interpolated amount, wrapped by the caller's tag.
    translate.rich = (key: string, params: { amount: string; strong: (chunks: string) => unknown }) => [
      key,
      params.strong(params.amount),
    ];
    return translate;
  },
}));

import DashboardBudgetZone from "../DashboardBudgetZone";
import { buildDashboardData } from "@/lib/data/dashboard/dashboardAggregation";
import type {
  BuildDashboardDataInput,
  DashboardDeliveryInput,
  DashboardOrderInput,
} from "@/lib/data/dashboard/dashboardTypes";
import { POSTHOG_EVENTS } from "@/lib/constants";

/**
 * 15 July: with a reset on the 1st, 17 days are left in the cycle and it resets on 1 August. The
 * budget is $100.00 (10000 minor). The mocked translator prints `key:{params}`, so the asserted
 * strings below carry the exact amounts and dates the card would interpolate.
 */
const NOW = new Date("2026-07-15T12:00:00Z");
const utc = (year: number, monthIndex: number, day: number): Date => new Date(Date.UTC(year, monthIndex, day));

function paidOrder(amountMinor: number): DashboardOrderInput {
  return {
    id: "o",
    humanReadableId: "PT-o",
    orderDate: utc(2026, 6, 1),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: "USD",
    totalCost: 100000,
    status: "OPEN",
    store: { id: "store-1", name: "Store One", slug: "store-one", logoUrl: null },
    items: [],
    payments: [{ amount: amountMinor, paymentDate: utc(2026, 6, 10) }],

    openBalanceMinor: 100000 - amountMinor,
  };
}

/** A delivery whose EUR cost has no rate to USD yet: the cycle's consumed figure is partial. */
const FX_PENDING_DELIVERY: DashboardDeliveryInput = {
  id: "fx",
  cost: 10000,
  currencyCode: "EUR",
  exchangeRate: 1.1,
  exchangeRateBaseCode: null,
  deliveryDate: utc(2026, 6, 10),
  status: "IN_TRANSIT",
};

async function renderZone(paidMinor: number, overrides: Partial<BuildDashboardDataInput> = {}) {
  const data = buildDashboardData({
    orders: [paidOrder(paidMinor)],
    deliveries: [],
    now: NOW,
    timezone: "UTC",
    baseCurrencyCode: "USD",
    budgetAmountMinor: 10000,
    budgetResetDayOfMonth: 1,
    ...overrides,
  });
  const jsx = await DashboardBudgetZone({ data, locale: "es" });
  render(jsx);
}

describe("DashboardBudgetZone - card foot", () => {
  it("gives the exact floored daily pace and the exact reset date while budget is left", async () => {
    // $50.10 left over 17 days is $2.947: floored to $2.94, never rounded up to $2.95.
    await renderZone(4990);
    const pace = screen.getByText("$2.94");
    expect(pace.tagName).toBe("STRONG");
    expect(pace.parentElement).toHaveTextContent(/^budget\.pace\$2\.94$/);
    expect(screen.getByText('budget.resetsOn:{"date":"1 ago","days":17}')).toBeInTheDocument();
    expect(screen.queryByText(/^budget\.overRestart/)).not.toBeInTheDocument();
  });

  it("drops the pace once over budget and says when and with how much the cycle starts over", async () => {
    await renderZone(12000);
    expect(screen.queryByText(/^budget\.pace/)).not.toBeInTheDocument();
    expect(screen.getByText('budget.overResetsOn:{"date":"1 ago","days":17}')).toBeInTheDocument();
    expect(screen.getByText('budget.overRestart:{"amount":"$100.00"}')).toBeInTheDocument();
  });

  it("gives no pace when the budget is spent exactly", async () => {
    await renderZone(10000);
    expect(screen.queryByText(/^budget\.pace/)).not.toBeInTheDocument();
    expect(screen.getByText('budget.overResetsOn:{"date":"1 ago","days":17}')).toBeInTheDocument();
    expect(screen.getByText('budget.overRestart:{"amount":"$100.00"}')).toBeInTheDocument();
  });

  it("names the last day instead of a one-day pace when the cycle is about to reset", async () => {
    // Resetting on the 16th, 15 July is the cycle's last day.
    await renderZone(5000, { budgetResetDayOfMonth: 16 });
    expect(screen.getByText("budget.lastDay")).toBeInTheDocument();
    expect(screen.getByText('budget.lastDayRestart:{"amount":"$100.00"}')).toBeInTheDocument();
    expect(screen.queryByText(/^budget\.pace/)).not.toBeInTheDocument();
  });

  it("still names the last day and the fresh budget when over budget on the last day", async () => {
    await renderZone(12000, { budgetResetDayOfMonth: 16 });
    expect(screen.getByText("budget.lastDay")).toBeInTheDocument();
    expect(screen.getByText('budget.lastDayRestart:{"amount":"$100.00"}')).toBeInTheDocument();
    expect(screen.queryByText(/^budget\.(pace|overResetsOn|overRestart)/)).not.toBeInTheDocument();
  });

  it("hides the pace and keeps only the reset line while spend waits on an FX rate", async () => {
    // $50.00 look left, but the unconverted EUR 100.00 may already have used it up.
    await renderZone(5000, { deliveries: [FX_PENDING_DELIVERY] });
    expect(screen.getByText("budget.partialNote")).toBeInTheDocument();
    expect(screen.queryByText(/^budget\.pace/)).not.toBeInTheDocument();
    expect(screen.getByText('budget.resetsOn:{"date":"1 ago","days":17}')).toBeInTheDocument();
    expect(screen.queryByText(/^budget\.(overResetsOn|overRestart|lastDay)/)).not.toBeInTheDocument();
  });

  it("links to the Preferences tab of settings with its own event, tagged with the band", async () => {
    await renderZone(12000);
    const link = screen.getByRole("link", { name: /budget\.adjustLink/ });
    expect(link).toHaveAttribute("href", "/es/settings?tab=preferences");
    expect(link).toHaveAttribute("data-ph-event", POSTHOG_EVENTS.DASHBOARD.ADJUST_BUDGET_LINK_CLICKED);
    expect(link).toHaveAttribute("data-ph-props", JSON.stringify({ state: "over" }));
  });

  it("keeps the configure action, also on the Preferences tab, as the only foot when no budget is set", async () => {
    await renderZone(0, { budgetAmountMinor: null });
    const configure = screen.getByRole("link", { name: /budget\.configureCta/ });
    expect(configure).toHaveAttribute("href", "/es/settings?tab=preferences");
    expect(screen.queryByRole("link", { name: /budget\.adjustLink/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/^budget\.(pace|resetsOn|lastDay)/)).not.toBeInTheDocument();
  });
});

describe("DashboardBudgetZone - consumed figure", () => {
  it("opens the products paid inside the cycle, both days included", async () => {
    await renderZone(4000);

    const link = screen.getByRole("link", { name: /^links\.budget/ });
    expect(link).toHaveAttribute("href", "/es/orders?view=pending&view=received&paidFrom=2026-07-01&paidTo=2026-07-31");
  });

  it("stays plain text when nothing was spent", async () => {
    await renderZone(0);

    expect(screen.queryByRole("link", { name: /^links\.budget/ })).not.toBeInTheDocument();
  });
});
