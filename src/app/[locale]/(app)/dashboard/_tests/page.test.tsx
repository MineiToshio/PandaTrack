import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildData, makeOrder } from "../_components/_tests/dashboardTestData";

const getDashboardData = vi.fn();

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: string }) =>
    (await import("../_components/_tests/dashboardTestData")).translator(namespace),
}));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/data/dashboard/dashboardQueries", () => ({ getDashboardData: () => getDashboardData() }));
vi.mock("@/lib/data/orders/unrecordedReceivedQueries", () => ({ getUnrecordedReceived: async () => [] }));
vi.mock("@/lib/data/progression/progressionQueries", () => ({
  getProgressionVisibility: async () => ({ hideProgression: true }),
  getProgressSummary: async () => null,
}));
vi.mock("@/lib/data/progression/medalQueries", () => ({ getMedalShowcase: async () => null }));
vi.mock("@/components/modules/UnrecordedReceivedNotice", () => ({ UnrecordedReceivedNotice: () => null }));
vi.mock("../../_components/AddPurchaseButton", () => ({
  default: ({ source }: { source: string }) => <button type="button">{source}</button>,
}));
vi.mock("../_components/DashboardZoneView", () => ({ default: () => null }));
vi.mock("../_components/DashboardTotals", () => ({ default: () => <p>totals</p> }));
vi.mock("../_components/DashboardCashZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardUpcomingPaymentsZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardActivityZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardByStoreZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardTrendsSection", () => ({ default: () => null }));
vi.mock("../_components/DashboardPunctualityZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardBudgetZone", () => ({ default: () => null }));
vi.mock("../_components/DashboardProgressWidget", () => ({ default: () => null }));

import DashboardPage from "../page";

async function renderPage() {
  render(await DashboardPage({ params: Promise.resolve({ locale: "es" }), searchParams: Promise.resolve({}) }));
}

describe("DashboardPage", () => {
  beforeEach(() => getDashboardData.mockReset());

  it("gives an account with nothing recorded one way forward", async () => {
    getDashboardData.mockResolvedValue(buildData([]));

    await renderPage();

    expect(screen.getByRole("heading", { level: 1, name: "Resumen" })).toBeInTheDocument();
    expect(screen.getAllByRole("button").map((button) => button.textContent)).toEqual(["dashboard_empty_state"]);
    expect(screen.queryByText("totals")).not.toBeInTheDocument();
  });

  it("shows the figures once a product exists", async () => {
    getDashboardData.mockResolvedValue(buildData([makeOrder({ id: "a", totalCost: 100 })]));

    await renderPage();

    expect(screen.getByText("totals")).toBeInTheDocument();
  });
});
