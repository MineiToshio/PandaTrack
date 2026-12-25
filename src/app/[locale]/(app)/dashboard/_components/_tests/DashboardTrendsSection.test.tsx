import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: string }) =>
    (await import("./dashboardTestData")).translator(namespace),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/es/dashboard",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../DashboardZoneView", () => ({ default: () => null }));
vi.mock("../DashboardRangeControl", () => ({ default: () => null }));

import DashboardTrendsSection from "../DashboardTrendsSection";
import { buildData, makeOrder, utc } from "./dashboardTestData";
import type { BuildDashboardDataInput, DashboardDeliveryInput } from "@/lib/data/dashboard/dashboardTypes";

const SHIPPING: DashboardDeliveryInput = {
  id: "d",
  cost: 500,
  currencyCode: "USD",
  exchangeRate: null,
  exchangeRateBaseCode: "USD",
  deliveryDate: utc(2026, 6, 10),
  status: "DELIVERED",
};
const PAID = makeOrder({ id: "p", totalCost: 2000, payments: [{ amount: 1000, paymentDate: utc(2026, 6, 5) }] });
const THIS_MONTH = "/es/orders?view=pending&view=received&paidFrom=2026-07-01&paidTo=2026-07-31";

async function renderSection(overrides: Partial<BuildDashboardDataInput> = {}, orders = [PAID]) {
  const data = buildData(orders, overrides);
  render(await DashboardTrendsSection({ data, locale: "es", selection: { preset: "6m" } }));
}

describe("DashboardTrendsSection", () => {
  it("keeps spend, live debt and activity, and drops committed by month", async () => {
    await renderSection();

    const titles = screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    expect(titles).toEqual(["Gasto por mes", "Deuda viva", "Productos hechos vs llegados"]);
  });

  it("opens this month's spend and each chart's list", async () => {
    await renderSection();

    expect(screen.getByRole("link", { name: /ver productos con pagos este mes$/ })).toHaveAttribute("href", THIS_MONTH);
    expect(screen.getByRole("link", { name: "Productos con pagos este mes" })).toHaveAttribute("href", THIS_MONTH);
    expect(screen.getByRole("link", { name: /julio de 2026, \$10\.00: ver productos con pagos/ })).toHaveAttribute(
      "href",
      THIS_MONTH,
    );
    expect(screen.getByRole("link", { name: "Ver lo que debes" })).toHaveAttribute(
      "href",
      "/es/orders?view=pending&balance=true",
    );
    expect(screen.getByRole("link", { name: "Ver todos los productos" })).toHaveAttribute(
      "href",
      "/es/orders?view=all",
    );
  });

  it("says how much of the month is shipping, which no product list holds", async () => {
    await renderSection({ deliveries: [SHIPPING] });

    expect(screen.getByText("Incluye $5.00 de envíos.")).toBeInTheDocument();
  });

  it("offers no paid list for a month of shipping alone", async () => {
    await renderSection({ deliveries: [SHIPPING] }, [makeOrder({ id: "unpaid", totalCost: 100 })]);

    expect(screen.queryByRole("link", { name: /productos con pagos este mes/i })).not.toBeInTheDocument();
  });
});
