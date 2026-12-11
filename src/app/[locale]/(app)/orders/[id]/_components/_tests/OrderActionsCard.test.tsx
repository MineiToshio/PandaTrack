import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("next-intl", () => ({
  useLocale: () => "es",
  useTranslations: () => {
    const t = (key: string) => key;
    t.rich = (key: string) => key;
    t.has = () => true;
    return t;
  },
}));

vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ addToast: vi.fn() }), DEFAULT_DURATION_MS: 4000 }));

vi.mock("../../_actions/orderLifecycleActions", () => ({ reactivateOrderAction: vi.fn() }));

import OrderActionsCard from "../OrderActionsCard";

const BASE_PROPS = {
  orderId: "order-1",
  humanReadableId: "ORD-20260718-01",
  storeName: "Pop Legends",
  storeSlug: "pop-legends-64e367",
  eligibility: { canDelete: true, canCancel: true },
  paidAmountMinor: 8000,
  currencyCode: "PEN",
  hasPayments: true,
  markedItemCount: 0,
  locale: "es",
  baseCurrencyCode: "PEN",
};

describe("OrderActionsCard delivery affordances", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers quick arrival as the only delivery action while a product is eligible", () => {
    render(
      <OrderActionsCard
        {...BASE_PROPS}
        status="OPEN"
        quickArrivalItems={[{ id: "item-1", name: "Album Saint Seiya" }]}
      />,
    );

    expect(screen.getByRole("button", { name: "detail.actions.quickArrival" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "detail.actions.createDelivery" })).not.toBeInTheDocument();
  });

  it.each(["COMPLETED", "IN_TRANSIT"] as const)("hides quick arrival on %s when no products are eligible", (status) => {
    render(<OrderActionsCard {...BASE_PROPS} status={status} quickArrivalItems={[]} />);

    expect(screen.queryByRole("button", { name: "detail.actions.quickArrival" })).not.toBeInTheDocument();
  });

  it("keeps editing and deleting available when the delivery actions are gone", () => {
    render(<OrderActionsCard {...BASE_PROPS} status="COMPLETED" quickArrivalItems={[]} />);

    expect(screen.getByRole("link", { name: /detail.actions.edit/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /detail.actions.delete/ })).toBeInTheDocument();
  });
});

describe("OrderActionsCard view store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("links to the store, carrying returnTo/returnLabel back to this order, active or cancelled", () => {
    render(<OrderActionsCard {...BASE_PROPS} status="OPEN" quickArrivalItems={[]} />);

    const link = screen.getByRole("link", { name: /detail.actions.viewStore/ });
    const url = new URL(link.getAttribute("href")!, "http://localhost");
    expect(url.pathname).toBe("/es/stores/pop-legends-64e367");
    expect(url.searchParams.get("returnTo")).toBe("/es/orders/order-1");
    expect(url.searchParams.get("returnLabel")).toBe("ORD-20260718-01");
  });

  it("stays available on a cancelled order, unlike the disabled edit action", () => {
    render(<OrderActionsCard {...BASE_PROPS} status="CANCELLED" quickArrivalItems={[]} />);

    expect(screen.getByRole("link", { name: /detail.actions.viewStore/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "detail.actions.createDelivery" })).not.toBeInTheDocument();
  });
});
