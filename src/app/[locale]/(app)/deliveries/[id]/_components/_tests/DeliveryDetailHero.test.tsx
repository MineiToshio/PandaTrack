import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import DeliveryDetailHero from "../DeliveryDetailHero";

vi.mock("next-intl", () => ({
  useTranslations: () => Object.assign((key: string) => key, { rich: (key: string) => key }),
}));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

function renderHero(status: "IN_TRANSIT" | "DELIVERED" | "CANCELLED", receivedDate: Date | null, overrides = {}) {
  return render(
    <DeliveryDetailHero
      delivery={{
        id: "d",
        humanReadableId: "DLV-1",
        storeName: "Store",
        storeLogoUrl: null,
        storeTombstone: { isRemoved: false, tone: "neutral" },
        deliveryDate: day("2026-05-05"),
        expectedArrivalFrom: null,
        expectedArrivalTo: null,
        cost: 0,
        currencyCode: "PEN",
        exchangeRate: null,
        needsExchangeRateUpdate: false,
        productCount: 1,
        ...overrides,
      }}
      status={status}
      receivedDate={receivedDate}
      baseCurrencyCode="PEN"
      locale="en"
      today={day("2026-05-20")}
    />,
  );
}

describe("DeliveryDetailHero", () => {
  it("says only when it arrived if nothing else is known", () => {
    renderHero("DELIVERED", day("2026-05-05"));
    expect(screen.getByText("detail.hero.deliveredOn")).toBeInTheDocument();
    expect(screen.queryByText("detail.hero.cost")).toBeNull();
  });

  it("keeps the dispatch date and the cost the collector wrote", () => {
    renderHero("DELIVERED", day("2026-05-08"), { cost: 900 });
    expect(screen.getByText("detail.hero.deliveredSub")).toBeInTheDocument();
    expect(screen.getByText("detail.hero.cost")).toBeInTheDocument();
  });

  it("tells an undone arrival from a cancelled delivery", () => {
    const { unmount } = renderHero("CANCELLED", day("2026-05-05"));
    expect(screen.getByText("detail.hero.undoneTitle")).toBeInTheDocument();
    expect(screen.getByText("detail.hero.undoneNote")).toBeInTheDocument();
    expect(screen.queryByText("detail.hero.shippedOn")).toBeNull();
    unmount();

    renderHero("CANCELLED", null);
    expect(screen.getByText("detail.hero.cancelledTitle")).toBeInTheDocument();
    expect(screen.getByText("detail.hero.shippedOn")).toBeInTheDocument();
  });

  it("leaves no dangling separator when a delivery on its way has no cost", () => {
    const { container } = renderHero("IN_TRANSIT", null, { expectedArrivalTo: day("2026-05-25") });
    expect(screen.getByText("detail.hero.windowEndsIn")).toBeInTheDocument();
    expect(container.textContent).not.toMatch(/windowEndsIn·/);
  });

  it("says nothing about a store that is still there", () => {
    renderHero("IN_TRANSIT", null);
    expect(screen.queryByText(/orderTombstone/)).toBeNull();
  });

  it.each([
    ["IN_TRANSIT", null, "neutral"],
    ["DELIVERED", day("2026-05-08"), "sanction"],
    ["CANCELLED", null, "neutral"],
    ["CANCELLED", day("2026-05-08"), "sanction"],
  ] as const)("says under the name that the store was removed: %s, %s, %s", (status, receivedDate, tone) => {
    renderHero(status, receivedDate, { storeTombstone: { isRemoved: true, tone } });
    expect(screen.getByText(`orderTombstone.${tone}`)).toBeVisible();
    expect(screen.getByRole("heading", { name: "Store" }).nextElementSibling).toHaveTextContent(
      `orderTombstone.${tone}`,
    );
  });

  it("fades the head of a cancelled delivery but not the removed-store message", () => {
    const FADES_ALL_BUT_THE_NOTICE = "[&>*:not([data-store-notice])]:opacity-80";
    const { unmount } = renderHero("CANCELLED", null, { storeTombstone: { isRemoved: true, tone: "neutral" } });
    const notice = screen.getByText("orderTombstone.neutral").closest("p");
    expect(notice?.closest(".opacity-80")).toBeNull();
    expect(notice).toHaveAttribute("data-store-notice");
    expect(notice?.parentElement).toHaveClass(FADES_ALL_BUT_THE_NOTICE);
    expect(notice?.parentElement?.previousElementSibling).toHaveClass("opacity-80");
    unmount();

    renderHero("CANCELLED", null);
    const names = screen.getByRole("heading", { name: "Store" }).parentElement;
    expect(names).not.toHaveClass(FADES_ALL_BUT_THE_NOTICE);
    expect(names?.parentElement).toHaveClass("opacity-80");
  });
});
