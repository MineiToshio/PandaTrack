import { fireEvent, render, screen } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import cashStrip from "@/i18n/locales/es/cashStrip.json";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatAmountSymbolOnly } from "@/lib/currency";
import type { CashSummary } from "@/lib/data/dashboard/dashboardTypes";
import { parseProductListing } from "../../_utils/productListing";
import CashStrip from "../CashStrip";

const { pushMock, captureMock, summaryMock, unrecordedMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  captureMock: vi.fn(),
  summaryMock: vi.fn(),
  unrecordedMock: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("posthog-js", () => ({ default: { capture: captureMock } }));
vi.mock("next-intl/server", () => ({
  getTranslations: async ({ locale, namespace }: { locale: string; namespace: "cashStrip" }) =>
    createTranslator({ locale, namespace, messages: { cashStrip } }),
}));
vi.mock("@/lib/data/dashboard/dashboardQueries", () => ({ getCashSummary: summaryMock }));
vi.mock("@/lib/data/orders/unrecordedReceivedQueries", () => ({ getUnrecordedReceived: unrecordedMock }));
vi.mock("@/components/modules/PayProducts", () => ({ usePayProducts: () => ({ openPayment: vi.fn() }) }));

const total = (totalMinor: number, isPartial = false) => ({ totalMinor, isPartial, excludedOrderCount: 0 });

function summary(overrides: Partial<CashSummary> = {}): CashSummary {
  return {
    baseCurrencyCode: "PEN",
    totalOutstanding: total(85000),
    currentMonth: total(2000),
    overdue: total(0),
    currentMonthDue: "2026-12",
    readyCount: 2,
    lateCount: 3,
    withBalanceCount: 6,
    hasProducts: true,
    ...overrides,
  };
}

const money = (minor: number) => formatAmountSymbolOnly(minor, "PEN", "es");
const text = () => document.body.textContent?.replaceAll("\u00a0", " ") ?? "";

async function renderStrip(raw: Record<string, string> = {}) {
  const element = await CashStrip({
    locale: "es",
    userId: "u1",
    filters: parseProductListing(raw),
    storeSort: "arrival-asc",
  });
  return render(
    <NextIntlClientProvider locale="es" timeZone="UTC" messages={{ cashStrip }}>
      {element}
    </NextIntlClientProvider>,
  );
}

const chip = (name: RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  vi.clearAllMocks();
  summaryMock.mockResolvedValue(summary());
  unrecordedMock.mockResolvedValue([]);
});

describe("the figures", () => {
  it("opens, from each one, the list that adds up to it, without the current search or filters", async () => {
    await renderStrip({ sq: "kingdom", store: "s1", ready: "true" });

    expect(screen.getByRole("link", { name: /Debes en total/ })).toHaveAttribute(
      "href",
      "/es/orders?view=pending&balance=true",
    );
    expect(screen.getByRole("link", { name: /Este mes/ })).toHaveAttribute(
      "href",
      "/es/orders?view=pending&due=2026-12",
    );
    expect(text()).toContain(money(85000).replaceAll("\u00a0", " "));
    expect(text()).toContain(`Este mes ${money(2000)}, contando lo atrasado`.replaceAll("\u00a0", " "));
  });

  it("says nothing is owed instead of linking to an empty list", async () => {
    summaryMock.mockResolvedValue(summary({ totalOutstanding: total(0), currentMonth: total(0), withBalanceCount: 0 }));
    await renderStrip();

    expect(screen.getByText("No debes nada")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("warns that a figure is partial and links to what needs a rate", async () => {
    summaryMock.mockResolvedValue(summary({ totalOutstanding: total(100, true) }));
    await renderStrip();

    expect(screen.getByRole("link", { name: "Ver los que faltan" })).toHaveAttribute(
      "href",
      "/es/orders?view=pending&fxPending=true",
    );
  });

  it("never shows a zero for money it could not convert", async () => {
    summaryMock.mockResolvedValue(summary({ totalOutstanding: total(0, true), currentMonth: total(0, true) }));
    await renderStrip();

    expect(text()).not.toContain("0.00");
    expect(screen.getByRole("link", { name: /Debes en total/ })).toHaveTextContent("—");
  });

  it("offers choosing a currency instead of figures when there is none", async () => {
    summaryMock.mockResolvedValue(
      summary({ baseCurrencyCode: null, totalOutstanding: total(0), currentMonth: total(0) }),
    );
    await renderStrip();

    expect(screen.getByRole("link", { name: "Elegir moneda" })).toHaveAttribute("href", "/es/settings?tab=preferences");
    expect(text()).not.toContain("0.00");
    expect(chip(/Por pagar: 6 productos/)).toBeInTheDocument();
  });

  it("is not there before the first product", async () => {
    summaryMock.mockResolvedValue(summary({ hasProducts: false }));
    const { container } = await renderStrip();

    expect(container).toBeEmptyDOMElement();
  });

  it("carries the notice of what was received with no payment recorded", async () => {
    unrecordedMock.mockResolvedValue([
      {
        storeId: "s1",
        storeName: "Pop Dealer",
        products: [{ id: "p1", name: "Postcards" }],
        totals: [{ currencyCode: "PEN", amountMinor: 6000 }],
      },
    ]);
    await renderStrip();

    expect(screen.getByRole("button", { name: "Registrar pago" })).toBeInTheDocument();
  });
});

describe("the shortcuts", () => {
  it("counts products and marks none as pressed on the plain list", async () => {
    await renderStrip();

    for (const name of [/Listo en tienda: 2 productos/, /Atrasado: 3 productos/, /Por pagar: 6 productos/]) {
      expect(chip(name)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it.each([
    [/Listo en tienda/, "ready=true", "ready"],
    [/Atrasado/, "delLate=true", "late"],
    [/Por pagar/, "balance=true", "balance"],
  ])("lists exactly what %s counts, keeping search, stores, types and order", async (name, param, target) => {
    await renderStrip({ sq: "king", store: "s1", productType: "manga", view: "all", deliveryFrom: "2026-01-01" });
    fireEvent.click(chip(name));

    expect(pushMock).toHaveBeenCalledWith(`/es/orders?view=pending&sq=king&store=s1&productType=manga&${param}`, {
      scroll: false,
    });
    expect(captureMock).toHaveBeenCalledWith(POSTHOG_EVENTS.ORDER.CASH_STRIP_CLICKED, { target, active: true });
  });

  it("shows the applied one as pressed, and pressing it again takes it off", async () => {
    await renderStrip({ view: "pending", delLate: "true", store: "s1" });

    expect(chip(/Atrasado/)).toHaveAttribute("aria-pressed", "true");
    expect(chip(/Por pagar/)).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(chip(/Atrasado/));
    expect(pushMock).toHaveBeenCalledWith("/es/orders?view=pending&store=s1", { scroll: false });
  });

  it("does not claim to be the list when received products with a balance are listed too", async () => {
    await renderStrip({ view: "received", balance: "true" });

    expect(chip(/Por pagar/)).toHaveAttribute("aria-pressed", "false");
  });
});
