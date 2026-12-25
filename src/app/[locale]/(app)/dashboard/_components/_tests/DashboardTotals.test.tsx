import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: string }) =>
    (await import("./dashboardTestData")).translator(namespace),
}));

import DashboardTotals from "../DashboardTotals";
import { buildData, makeOrder, utc } from "./dashboardTestData";
import type { BuildDashboardDataInput, DashboardOrderInput } from "@/lib/data/dashboard/dashboardTypes";

const paid = (amount: number) => [{ amount, paymentDate: utc(2026, 6, 2) }];

const ORDERS = [
  makeOrder({ id: "open", totalCost: 10000, payments: paid(3000) }),
  // Received with a balance nobody recorded: in the value, never in the debt.
  makeOrder({ id: "home", status: "COMPLETED", totalCost: 5000, payments: paid(1000) }),
  makeOrder({ id: "gone", status: "CANCELLED", totalCost: 900, payments: paid(900) }),
];

async function renderTotals(orders: DashboardOrderInput[], overrides: Partial<BuildDashboardDataInput> = {}) {
  render(await DashboardTotals({ data: buildData(orders, overrides), locale: "es" }));
}

const link = (name: string | RegExp) => screen.getByRole("link", { name });

describe("DashboardTotals", () => {
  it("shows the debt without what was already received, and opens the list behind each figure", async () => {
    await renderTotals(ORDERS);

    expect(link("Debes: $70.00")).toHaveAttribute("href", "/es/orders?view=pending&balance=true");
    expect(link("Pagado: $40.00")).toHaveAttribute("href", "/es/orders?view=pending&view=received");
    expect(link("Valor de productos: $150.00")).toHaveAttribute("href", "/es/orders?view=pending&view=received");
    expect(link("Productos: 2")).toHaveAttribute("href", "/es/orders?view=pending&view=received");
    expect(link("1 por llegar")).toHaveAttribute("href", "/es/orders?view=pending");
  });

  it("shows no amount without a base currency and offers to choose one", async () => {
    await renderTotals(ORDERS, { baseCurrencyCode: null });

    expect(link("Debes: —")).toBeInTheDocument();
    expect(link("Productos: 2")).toBeInTheDocument();
    expect(link("Elegir moneda base")).toHaveAttribute("href", "/es/settings?tab=preferences");
  });

  it("says the figures are partial and opens the products left out, received ones included", async () => {
    await renderTotals([makeOrder({ id: "eur", currencyCode: "EUR", exchangeRateBaseCode: null, totalCost: 100 })]);

    expect(screen.getByRole("status")).toHaveTextContent("las cifras son parciales");
    expect(link("Reconciliar tipo de cambio")).toHaveAttribute(
      "href",
      "/es/orders?view=pending&view=received&fxPending=true",
    );
  });
});
