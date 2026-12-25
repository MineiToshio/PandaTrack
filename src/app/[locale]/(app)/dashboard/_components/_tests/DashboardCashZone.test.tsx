import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: string }) =>
    (await import("./dashboardTestData")).translator(namespace),
}));

import DashboardCashZone from "../DashboardCashZone";
import { buildData, makeOrder, utc } from "./dashboardTestData";
import type { DashboardOrderInput } from "@/lib/data/dashboard/dashboardTypes";

const arrivesOn = (day: Date) => ({ expectedDeliveryFrom: day, expectedDeliveryTo: day });

async function renderZone(orders: DashboardOrderInput[]) {
  render(await DashboardCashZone({ data: buildData(orders), locale: "es" }));
}

const hrefOf = (name: RegExp) => screen.getByRole("link", { name }).getAttribute("href");

const DEBTS = [
  makeOrder({ id: "late", totalCost: 1000, ...arrivesOn(utc(2026, 5, 10)) }),
  makeOrder({ id: "august", totalCost: 2000, ...arrivesOn(utc(2026, 7, 10)) }),
  makeOrder({ id: "undated", totalCost: 3000 }),
];

describe("DashboardCashZone - figure links", () => {
  it("opens each dated or undated amount in the list filtered the same way", async () => {
    await renderZone(DEBTS);

    expect(hrefOf(/ver lo que toca pagar este mes/)).toBe("/es/orders?view=pending&due=2026-07");
    expect(hrefOf(/ver lo atrasado/)).toBe("/es/orders?view=pending&due=overdue");
    expect(hrefOf(/ver lo que no tiene fecha/)).toBe("/es/orders?view=pending&due=none");
    expect(hrefOf(/agosto de 2026, .*ver lo que vence ese mes/)).toBe("/es/orders?view=pending&due=2026-08");
    expect(hrefOf(/^Ver lo que debes$/)).toBe("/es/orders?view=pending&balance=true");
  });

  it("does not hide a debt due after the last charted month", async () => {
    await renderZone([makeOrder({ id: "far", totalCost: 4000, ...arrivesOn(utc(2027, 3, 1)) })]);

    expect(hrefOf(/ver lo que se paga más adelante/)).toBe("/es/orders?view=pending&due=after-2026-10");
    expect(screen.getByText("Sin pagos con fecha estimada en los próximos 3 meses.")).toBeInTheDocument();
  });

  it("links only the months that have something due", async () => {
    await renderZone(DEBTS);

    expect(screen.getAllByRole("link", { name: /ver lo que vence ese mes/ })).toHaveLength(1);
  });

  it("opens the money lost on cancelled products in the cancelled list", async () => {
    await renderZone([
      makeOrder({
        id: "gone",
        status: "CANCELLED",
        totalCost: 500,
        payments: [{ amount: 500, paymentDate: utc(2026, 6, 2) }],
      }),
      makeOrder({ id: "open", totalCost: 100 }),
    ]);

    expect(hrefOf(/Ver cancelados/)).toBe("/es/orders?view=cancelled");
  });

  it("says nothing about received products without a payment, nor repeats paid against pending", async () => {
    await renderZone([makeOrder({ id: "home", status: "COMPLETED", totalCost: 8000 })]);

    const hrefs = screen.getAllByRole("link").map((element) => element.getAttribute("href"));
    expect(hrefs.filter((href) => href?.includes("view=received"))).toEqual([]);
    expect(screen.queryByText(/pagado vs pendiente|paidVsPending/i)).not.toBeInTheDocument();
  });
});
