import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DeliverySummaryCard from "../DeliverySummaryCard";

// Predictable next-intl mock — labels resolve to `deliveries.<key>` so assertions are stable.
vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => `deliveries.${key}`,
}));

const BASE_DELIVERY = {
  deliveryDate: new Date(2026, 4, 5),
  expectedArrivalFrom: null,
  expectedArrivalTo: null,
  cost: 5000,
  currencyCode: "EUR",
  exchangeRate: 1.1,
  needsExchangeRateUpdate: false,
  store: { name: "Acme", slug: "acme" },
  storeTombstone: { isRemoved: false, tone: "neutral" as const },
};

describe("DeliverySummaryCard — FX reconciliation", () => {
  it("shows the converted exchange-rate row when the stored rate is not flagged", () => {
    render(
      <DeliverySummaryCard
        delivery={BASE_DELIVERY}
        status="IN_TRANSIT"
        receivedDate={null}
        baseCurrencyCode="USD"
        locale="en"
      />,
    );

    expect(screen.getByText("deliveries.detail.summary.exchangeRateValue")).toBeTruthy();
    expect(screen.queryByText("deliveries.detail.summary.exchangeRatePending")).toBeNull();
  });

  it("suppresses the conversion and shows a pending row when the rate is flagged stale", () => {
    render(
      <DeliverySummaryCard
        delivery={{ ...BASE_DELIVERY, needsExchangeRateUpdate: true }}
        status="IN_TRANSIT"
        receivedDate={null}
        baseCurrencyCode="USD"
        locale="en"
      />,
    );

    expect(screen.queryByText("deliveries.detail.summary.exchangeRateValue")).toBeNull();
    expect(screen.getByText("deliveries.detail.summary.exchangeRatePending")).toBeTruthy();
  });

  it("ignores the flag when the delivery is already in the base currency", () => {
    render(
      <DeliverySummaryCard
        delivery={{ ...BASE_DELIVERY, currencyCode: "USD", needsExchangeRateUpdate: true }}
        status="IN_TRANSIT"
        receivedDate={null}
        baseCurrencyCode="USD"
        locale="en"
      />,
    );

    // Same currency as base — no conversion and no pending row are relevant.
    expect(screen.queryByText("deliveries.detail.summary.exchangeRateValue")).toBeNull();
    expect(screen.queryByText("deliveries.detail.summary.exchangeRatePending")).toBeNull();
  });
});

describe("DeliverySummaryCard: only what was really said", () => {
  const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
  const labels = () =>
    screen.getAllByRole("term").map((term) => term.textContent!.replace("deliveries.detail.summary.", ""));
  const renderSummary = (delivery: object, status: "DELIVERED" | "CANCELLED", receivedDate: Date | null) =>
    render(
      <DeliverySummaryCard
        delivery={{ ...BASE_DELIVERY, exchangeRate: null, deliveryDate: day("2026-05-05"), ...delivery }}
        status={status}
        receivedDate={receivedDate}
        baseCurrencyCode="USD"
        locale="en"
      />,
    );

  it("leaves out a cost of 0 and a dispatch date that only repeats the arrival", () => {
    renderSummary({ cost: 0, needsExchangeRateUpdate: true }, "DELIVERED", day("2026-05-05"));
    expect(labels()).toEqual(["store", "receivedDate"]);
  });

  it("keeps both when the collector wrote them", () => {
    renderSummary({}, "DELIVERED", day("2026-05-08"));
    expect(labels()).toEqual(["store", "shippedDate", "receivedDate", "cost"]);
  });

  it("does not expect an undone arrival any more", () => {
    renderSummary({ cost: 0 }, "CANCELLED", day("2026-05-05"));
    expect(labels()).toEqual(["store"]);
  });
});

describe("DeliverySummaryCard: the store's page", () => {
  const renderStore = (isRemoved: boolean) =>
    render(
      <DeliverySummaryCard
        delivery={{ ...BASE_DELIVERY, storeTombstone: { isRemoved, tone: "neutral" } }}
        status="IN_TRANSIT"
        receivedDate={null}
        baseCurrencyCode="USD"
        locale="en"
      />,
    );

  it("links to it while the store is there", () => {
    renderStore(false);
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/en/stores/acme");
  });

  it("leaves a removed store's name as plain text, because its page answers not found", () => {
    renderStore(true);
    expect(screen.getByText("Acme")).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
