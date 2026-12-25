import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: string }) =>
    (await import("./dashboardTestData")).translator(namespace),
}));
vi.mock("@/lib/data/catalog/storeProductTypeQueries", () => ({
  listAuthoredStoreProductTypeNamesCached: async () => [],
}));
vi.mock("../DashboardZoneView", () => ({ default: () => null }));

import DashboardByStoreZone from "../DashboardByStoreZone";
import { buildData, makeOrder, makeStore } from "./dashboardTestData";
import type { BuildDashboardDataInput, DashboardOrderInput } from "@/lib/data/dashboard/dashboardTypes";

const orderAt = (storeId: string, totalCost: number, extra: Partial<DashboardOrderInput> = {}) =>
  makeOrder({ id: storeId, store: makeStore(storeId), totalCost, ...extra });

async function renderZone(orders: DashboardOrderInput[], overrides: Partial<BuildDashboardDataInput> = {}) {
  render(await DashboardByStoreZone({ data: buildData(orders, overrides), locale: "es" }));
}

const storeLinks = () => within(screen.getByRole("region", { name: "Por tienda" })).getAllByRole("link");

describe("DashboardByStoreZone - stores", () => {
  it("lists six stores and adds the rest up in one row, so the debts still reach the total", async () => {
    await renderZone(["a", "b", "c", "d", "e", "f", "g", "h"].map((id, index) => orderAt(id, 800 - index * 100)));

    const links = storeLinks();
    expect(links).toHaveLength(7);
    expect(links[0]).toHaveTextContent("Debes $8.00");
    expect(links[6]).toHaveTextContent("2 tiendas más");
    expect(links[6]).toHaveTextContent("Debes $3.00");
    expect(links[6]).toHaveAttribute("href", "/es/orders?view=pending&store=g&store=h&balance=true");
  });

  it("filters by balance only for a store that is owed", async () => {
    await renderZone([orderAt("a", 500), orderAt("b", 500, { openBalanceMinor: 0 })]);

    const [owed, settled] = storeLinks();
    expect(owed).toHaveAttribute("href", "/es/orders?view=pending&store=a&balance=true");
    expect(settled).toHaveTextContent("Sin deuda");
    expect(settled).toHaveAttribute("href", "/es/orders?view=pending&store=b");
  });

  it("never calls a store debt-free when its debt could not be converted", async () => {
    await renderZone([orderAt("a", 500, { currencyCode: "EUR", exchangeRateBaseCode: null })]);

    expect(storeLinks()[0]).toHaveTextContent("Debes, sin convertir");
    expect(screen.queryByText("Sin deuda")).not.toBeInTheDocument();
  });

  it("claims neither debt nor its absence without a base currency", async () => {
    await renderZone([orderAt("a", 500)], { baseCurrencyCode: null });

    expect(screen.queryByText("Sin deuda")).not.toBeInTheDocument();
    expect(storeLinks()[0]).toHaveTextContent("—");
  });
});

describe("DashboardByStoreZone - categories", () => {
  const item = (productTypeKey: string | null) => ({
    id: productTypeKey ?? "none",
    name: "x",
    quantity: 2,
    productTypeKey,
    unitPrice: null,
    deliveryState: "NONE" as const,
    deliveryDates: [],
  });

  it("opens a category over everything bought, and leaves the uncategorized row unlinked", async () => {
    await renderZone([orderAt("a", 900, { items: [item("figures")] }), orderAt("b", 100, { items: [item(null)] })]);

    const categories = within(screen.getByRole("region", { name: "Por categoría" }));
    const links = categories.getAllByRole("link");
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute("href", "/es/orders?view=pending&view=received&productType=figures");
    expect(links[0]).toHaveTextContent("$9.00");
    expect(links[0]).toHaveTextContent("2 unidades");
    expect(categories.getByText("Sin categoría")).toBeInTheDocument();
  });
});
