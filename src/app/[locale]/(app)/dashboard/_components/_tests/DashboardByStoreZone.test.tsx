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

const storeRows = () => within(screen.getByRole("region", { name: "Por tienda" })).getAllByRole("listitem");
const hrefsIn = (row: HTMLElement) =>
  within(row)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));

describe("DashboardByStoreZone - stores", () => {
  it("shows what was bought and what is owed, each opening its own list", async () => {
    await renderZone([
      orderAt("a", 800, { openBalanceMinor: 300 }),
      makeOrder({ id: "a2", store: makeStore("a"), status: "COMPLETED", totalCost: 200, openBalanceMinor: 0 }),
    ]);

    const [row] = storeRows();
    expect(row).toHaveTextContent("$10.00");
    expect(row).toHaveTextContent("Debes $3.00");
    expect(hrefsIn(row)).toEqual([
      "/es/orders?view=pending&view=received&store=a",
      "/es/orders?view=pending&store=a&balance=true",
    ]);
  });

  it("lists six stores and adds the rest up in one row, so totals and debts still reach theirs", async () => {
    await renderZone(["a", "b", "c", "d", "e", "f", "g", "h"].map((id, index) => orderAt(id, 800 - index * 100)));

    const rows = storeRows();
    expect(rows).toHaveLength(7);
    expect(rows[6]).toHaveTextContent("2 tiendas más");
    expect(rows[6]).toHaveTextContent("$3.00Debes $3.00");
    expect(hrefsIn(rows[6])).toEqual([
      "/es/orders?view=pending&view=received&store=g&store=h",
      "/es/orders?view=pending&store=g&store=h&balance=true",
    ]);
  });

  it("offers no debt list for a settled store", async () => {
    await renderZone([orderAt("a", 500, { openBalanceMinor: 0 })]);

    const [row] = storeRows();
    expect(row).toHaveTextContent("Sin deuda");
    expect(hrefsIn(row)).toEqual(["/es/orders?view=pending&view=received&store=a"]);
  });

  it("never calls a store debt-free or worth nothing when it could not be converted", async () => {
    await renderZone([orderAt("a", 500, { currencyCode: "EUR", exchangeRateBaseCode: null })]);

    const [row] = storeRows();
    expect(row).toHaveTextContent("Sin convertir");
    expect(row).toHaveTextContent("Debes, sin convertir");
    expect(screen.queryByText("Sin deuda")).not.toBeInTheDocument();
  });

  it("claims neither debt nor its absence without a base currency", async () => {
    await renderZone([orderAt("a", 500)], { baseCurrencyCode: null });

    const [row] = storeRows();
    expect(screen.queryByText("Sin deuda")).not.toBeInTheDocument();
    expect(row).toHaveTextContent("—");
    expect(hrefsIn(row)).toHaveLength(1);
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
