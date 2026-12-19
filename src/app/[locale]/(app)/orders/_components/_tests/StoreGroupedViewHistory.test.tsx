import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import { FabVisibilityProvider } from "@/components/modules/CreateOrderFab/FabVisibilityContext";
import { ToastProvider } from "@/contexts/ToastContext";
import type { PendingProductRow, PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import type { HistoryProductRow } from "@/lib/data/orders/productHistoryQueries";
import { utcMidnightToday } from "@/test/domainDateFixtures";
import type { ProductOptimisticChange } from "../ProductDetail/ProductDetailProvider";
import StoreGroupedView from "../StoreGroupedView";
import StoreViewExpansionScope from "../StoreViewExpansionScope";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const translate = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}:${JSON.stringify(vars)}` : key);
    translate.has = () => true;
    return translate;
  },
}));
vi.mock("@/components/core/StoreAvatar", () => ({ default: () => <span /> }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/es/orders",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("../../_actions/orderItemActions", () => ({ setOrderItemArrivedAction: vi.fn() }));
vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({
  getStorePaymentSheetOrdersAction: vi.fn().mockResolvedValue({ ok: true, orders: [] }),
  createStorePaymentAction: vi.fn(),
}));
vi.mock("@/app/[locale]/(app)/_actions/storeArrivalAction", () => ({ storeArrivalAction: vi.fn() }));
vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  getSettlementContextAction: vi.fn(),
  retrySettlementAction: vi.fn(),
}));
vi.mock("@/components/modules/StorePaymentSheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/modules/StorePaymentSheet")>()),
  StorePaymentSheet: () => null,
}));

/** The modal's optimistic channel, captured so a test can play a cancel, reopen or payment. */
const listeners = vi.hoisted(() => [] as Array<(change: ProductOptimisticChange) => (() => void) | void>);
vi.mock("../ProductDetail/ProductDetailProvider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ProductDetail/ProductDetailProvider")>()),
  useProductOptimisticChanges: (listener: (change: ProductOptimisticChange) => (() => void) | void) => {
    listeners.length = 0;
    listeners.push(listener);
  },
}));

function pending(overrides: Partial<PendingProductRow> = {}): PendingProductRow {
  return {
    itemId: "p1",
    name: "Chainsaw Man 18",
    quantity: 1,
    deliveryState: "open",
    unitPrice: 4500,
    allocatedMinor: 0,
    paidDeclared: false,
    orderId: "o1",
    orderHumanReadableId: "",
    orderDate: new Date("2026-11-02T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    orderAllocatedAmountMinor: 0,
    orderHasUndetailedMoney: false,
    orderTotalCost: 4500,
    orderItemCount: 1,
    currencyCode: "PEN",
    basePagableMinor: 4500,
    ...overrides,
  };
}

function history(overrides: Partial<HistoryProductRow> = {}): HistoryProductRow {
  return {
    itemId: "h1",
    name: "Chainsaw Man 9",
    quantity: 1,
    kind: "received",
    currencyCode: "PEN",
    totalMinor: 2980,
    isEstimated: true,
    paidMinor: 1000,
    orderDate: new Date("2021-12-23T00:00:00.000Z"),
    ...overrides,
  };
}

function group(
  id: string,
  pendingProducts: PendingProductRow[],
  historyProducts: HistoryProductRow[],
): PendingProductsByStoreGroup {
  return {
    store: { id, slug: id, name: `Store ${id}`, logoUrl: null, sellerType: "RETAILER", status: "APPROVED" },
    openOrdersCount: pendingProducts.length,
    pendingProducts,
    historyProducts,
    debts: [{ currencyCode: "PEN", debtMinor: 0, openOrderDebtMinor: 0 }],
    undetailedByOrder: [],
  };
}

/** The page's real expansion scope (chips row + toggle + shared set) around the view. */
function Providers({ children }: { children: ReactNode }) {
  return (
    <FabVisibilityProvider>
      <StoreViewExpansionScope chips={null}>{children}</StoreViewExpansionScope>
    </FabVisibilityProvider>
  );
}

function renderView(
  props: Partial<ComponentProps<typeof StoreGroupedView>> & { groups: PendingProductsByStoreGroup[] },
) {
  return render(
    <ToastProvider>
      <StoreGroupedView
        locale="es"
        returnTo="/es/orders?sq=chainsaw"
        baseCurrencyCode="PEN"
        storeSort="arrival-asc"
        today={utcMidnightToday()}
        {...props}
      />
    </ToastProvider>,
    { wrapper: Providers },
  );
}

const play = (change: ProductOptimisticChange) => {
  let rollback: (() => void) | void = undefined;
  act(() => {
    rollback = listeners[0](change);
  });
  return () => act(() => (rollback as unknown as () => void)());
};

beforeEach(() => {
  listeners.length = 0;
});

describe("StoreGroupedView history bands", () => {
  it("opens only the store a single-product search names, and lists its history without any control", () => {
    renderView({
      groups: [
        group("s1", [], [history(), history({ itemId: "h2", kind: "cancelled", name: "Chainsaw Man 2" })]),
        group("s2", [pending({ itemId: "p9" })], []),
      ],
      initialExpandedStoreId: "s1",
    });
    const opened = document.getElementById("store-group-body-s1");
    expect(opened).not.toBeNull();
    expect(document.getElementById("store-group-body-s2")).toBeNull();
    const body = within(opened!);
    expect(body.getAllByText('storeView.history.receivedHeading:{"count":1}').length).toBeGreaterThan(0);
    expect(body.getAllByText('storeView.history.cancelledHeading:{"count":1}').length).toBeGreaterThan(0);
    // No selection anywhere in a history-only group: no row tile, no master checkbox, no toggle.
    expect(body.queryAllByRole("checkbox")).toHaveLength(0);
    expect(body.queryByRole("button", { name: /markAsArrived|revertToPending/ })).toBeNull();
    expect(body.getAllByText("card.itemDelivery.delivered").length).toBeGreaterThan(0);
    expect(body.getAllByText(/storeView\.history\.deliveredPurchasedOn/).length).toBeGreaterThan(0);
    // The cancelled row keeps the plain purchase wording: only a received product is "Entregado".
    expect(body.getAllByText(/storeView\.history\.purchasedOn/).length).toBeGreaterThan(0);
  });

  it("gives a received row the check tile and a cancelled row no leading icon", () => {
    renderView({
      groups: [group("s1", [], [history(), history({ itemId: "h2", kind: "cancelled", name: "Chainsaw Man 2" })])],
      initialExpandedStoreId: "s1",
    });
    const rows = within(document.getElementById("store-group-body-s1")!).getAllByRole("listitem");
    const received = rows.find((row) => row.textContent?.includes(history().name));
    const cancelled = rows.find((row) => row.textContent?.includes("Chainsaw Man 2"));
    expect(received?.querySelector("svg.lucide-check")).not.toBeNull();
    expect(cancelled?.querySelector("svg.lucide-check")).toBeNull();
  });

  it("keeps selection to the pending rows of a mixed group", () => {
    renderView({ groups: [group("s1", [pending()], [history()])], initialExpandedStoreId: "s1" });
    const tiles = screen
      .getAllByRole("checkbox")
      .map((element) => element.getAttribute("aria-label") ?? element.closest("label")?.textContent ?? "");
    expect(tiles.some((label) => label.includes("Chainsaw Man 9"))).toBe(false);
  });

  it("dates pending rows by purchase while a search is active", () => {
    renderView({ groups: [group("s1", [pending()], [])], initialExpandedStoreId: "s1", datesByPurchase: true });
    expect(screen.getAllByText(/storeView\.history\.purchasedOn/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/storeView\.arrival\./)).toBeNull();
  });

  it("fills a received row's payment when its balance is paid from the modal, and rolls it back", () => {
    renderView({ groups: [group("s1", [], [history()])], initialExpandedStoreId: "s1" });
    expect(screen.queryByText("storeView.settled")).toBeNull();
    const rollback = play({ type: "pay", productId: "h1", amountMinor: 1980 });
    expect(screen.getAllByText("storeView.settled").length).toBeGreaterThan(0);
    rollback();
    expect(screen.queryByText("storeView.settled")).toBeNull();
  });

  it("takes a reopened product out of its band and drops a store left with nothing to show", () => {
    renderView({
      groups: [group("s1", [pending()], [history()]), group("s2", [], [history({ itemId: "h9", name: "Berserk 1" })])],
      initialExpandedStoreId: "s1",
    });
    play({ type: "remove", productId: "h1" });
    // The mixed store stays for its pending row; its band is gone.
    expect(document.getElementById("store-group-body-s1")).not.toBeNull();
    expect(screen.queryAllByText("Chainsaw Man 9")).toHaveLength(0);
    play({ type: "remove", productId: "h9" });
    expect(screen.queryByText("Store s2")).toBeNull();
  });
});

describe("StoreGroupedView expand/collapse all with optimistic removals", () => {
  const toggleButton = () => screen.queryByRole("button", { name: /^(expandAll|collapseAll)$/ });
  const headerOf = (storeId: string) =>
    document.querySelector<HTMLElement>(`[aria-controls="store-group-body-${storeId}"]`) as HTMLElement;

  it("hides itself when an optimistic removal leaves one store, and the rollback brings it back open", () => {
    renderView({ groups: [group("s1", [pending()], []), group("s2", [pending({ itemId: "p9" })], [])] });
    fireEvent.click(screen.getByRole("button", { name: "expandAll" }));

    const rollback = play({ type: "remove", productId: "p9" });
    expect(screen.queryByText("Store s2")).toBeNull();
    expect(toggleButton()).toBeNull();

    rollback();
    expect(document.getElementById("store-group-body-s2")).not.toBeNull();
    expect(screen.getByRole("button", { name: "collapseAll" })).toHaveAttribute("aria-pressed", "true");
  });

  it("reads 'all open' from the visible stores only", () => {
    renderView({
      groups: [
        group("s1", [pending()], []),
        group("s2", [pending({ itemId: "p2" })], []),
        group("s3", [pending({ itemId: "p3" })], []),
      ],
    });
    fireEvent.click(headerOf("s1"));
    fireEvent.click(headerOf("s2"));
    expect(toggleButton()).toHaveAttribute("aria-pressed", "mixed");

    play({ type: "remove", productId: "p3" });
    expect(screen.getByRole("button", { name: "collapseAll" })).toHaveAttribute("aria-pressed", "true");
  });

  it("does not count a hidden open store toward the visible ones", () => {
    renderView({
      groups: [
        group("s1", [pending()], []),
        group("s2", [pending({ itemId: "p2" })], []),
        group("s3", [pending({ itemId: "p3" })], []),
      ],
    });
    fireEvent.click(screen.getByRole("button", { name: "expandAll" }));
    play({ type: "remove", productId: "p3" });
    fireEvent.click(headerOf("s1"));
    expect(screen.getByRole("button", { name: "expandAll" })).toHaveAttribute("aria-pressed", "mixed");
  });
});
