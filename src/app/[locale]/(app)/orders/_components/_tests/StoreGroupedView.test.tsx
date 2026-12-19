import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import posthog from "posthog-js";
import CreateOrderFab from "@/components/modules/CreateOrderFab/CreateOrderFab";
import { FabVisibilityProvider } from "@/components/modules/CreateOrderFab/FabVisibilityContext";
import { ToastProvider } from "@/contexts/ToastContext";
import type { PendingProductRow, PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { utcMidnightToday } from "@/test/domainDateFixtures";
import StoreGroupedView from "../StoreGroupedView";
import StoreViewExpansionScope from "../StoreViewExpansionScope";

vi.mock("next-intl", () => ({
  useTranslations: () => {
    const translate = (key: string, vars?: Record<string, unknown>) => {
      if (!vars) return key;
      return `${key}:${JSON.stringify(vars)}`;
    };
    // The coordinator probes `t.has(...)` before falling back to the generic error copy.
    translate.has = () => true;
    return translate;
  },
}));
vi.mock("@/components/core/ViewTransitionLink", () => ({
  default: ({ children, ...props }: { children?: ReactNode }) => <a {...props}>{children}</a>,
}));
vi.mock("@/components/core/StoreAvatar", () => ({ default: () => <span data-testid="store-avatar" /> }));
vi.mock("@/components/modules/OrderCreateMethodSelector/OrderCreateMethodSelector", () => ({ default: () => null }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/es/orders",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("../../_actions/orderItemActions", () => ({
  setOrderItemArrivedAction: vi.fn().mockResolvedValue({ ok: true }),
}));
const {
  createStorePaymentActionMock,
  storeArrivalActionMock,
  capturedSubmitRef,
  getStorePaymentSheetOrdersActionMock,
  getSettlementContextActionMock,
  retrySettlementActionMock,
  writePendingSettlementMock,
  clearPendingSettlementMock,
} = vi.hoisted(() => ({
  createStorePaymentActionMock: vi
    .fn()
    .mockResolvedValue({ ok: true, paymentId: "payment-1", currencyCode: "PEN", affectedOrders: [] }),
  storeArrivalActionMock: vi
    .fn()
    .mockResolvedValue({ ok: true, deliveryId: "delivery-1", productCount: 1, orderCount: 1, moneyOutcomes: [] }),
  capturedSubmitRef: { current: null as ((input: unknown) => Promise<unknown> | void) | null },
  getStorePaymentSheetOrdersActionMock: vi.fn().mockResolvedValue({ ok: true, orders: [] }),
  getSettlementContextActionMock: vi.fn().mockResolvedValue({ ok: true, contexts: [] }),
  retrySettlementActionMock: vi.fn(),
  writePendingSettlementMock: vi.fn(),
  clearPendingSettlementMock: vi.fn(),
}));

vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({
  getStorePaymentSheetOrdersAction: (...args: unknown[]) => getStorePaymentSheetOrdersActionMock(...args),
  createStorePaymentAction: (...args: unknown[]) => createStorePaymentActionMock(...args),
}));
vi.mock("@/app/[locale]/(app)/_actions/storeArrivalAction", () => ({
  storeArrivalAction: (...args: unknown[]) => storeArrivalActionMock(...args),
}));
// The settlement preview (WO-08) fetches on open; a real `getSession()` call would throw outside
// a request scope, so it is stubbed to "nothing to settle" for every test that does not care about it.
vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  getSettlementContextAction: (...args: unknown[]) => getSettlementContextActionMock(...args),
  retrySettlementAction: (...args: unknown[]) => retrySettlementActionMock(...args),
}));
vi.mock("@/lib/deliveries/pendingSettlementStore", async () => {
  const actual = await vi.importActual<typeof import("@/lib/deliveries/pendingSettlementStore")>(
    "@/lib/deliveries/pendingSettlementStore",
  );
  return {
    ...actual,
    writePendingSettlement: writePendingSettlementMock,
    clearPendingSettlement: clearPendingSettlementMock,
  };
});

// The sheet itself is not under test here; its submit handler is. The hook stays real so the
// coordinator's own `invalidate` wiring keeps working.
vi.mock("@/components/modules/StorePaymentSheet", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/components/modules/StorePaymentSheet")>()),
  StorePaymentSheet: (props: { onSubmit: (input: unknown) => void }) => {
    capturedSubmitRef.current = props.onSubmit;
    return null;
  },
}));

/**
 * Every group's expand trigger. Identified by what it controls rather than by its role + name,
 * because the whole header row is the button now and its accessible name is the store's identity
 * block, which changes per fixture.
 */
function groupTriggers(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('[aria-controls^="store-group-body-"]'));
}

/**
 * Groups land CLOSED (`FR-05-70`), so any assertion about a group's CONTENT has to open it first.
 * Done here rather than test by test so the suite keeps asserting the behaviour it was written for
 * instead of being rewritten around a default that is not what those tests are about; the closed
 * default has its own tests, which pass `startExpanded: false`.
 */
function expandAllGroups() {
  for (const trigger of groupTriggers()) {
    if (trigger.getAttribute("aria-expanded") === "false") fireEvent.click(trigger);
  }
}

/**
 * The page's composition around the view: the real expansion scope (chips row with its "expand/
 * collapse all" toggle, plus the shared set) above it, exactly as `orders/page.tsx` mounts it.
 */
function Providers({ children }: { children: ReactNode }) {
  return (
    <FabVisibilityProvider>
      <StoreViewExpansionScope chips={null}>{children}</StoreViewExpansionScope>
    </FabVisibilityProvider>
  );
}

function renderView(
  props: Partial<ComponentProps<typeof StoreGroupedView>> & {
    groups: PendingProductsByStoreGroup[];
    startExpanded?: boolean;
    renderFab?: boolean;
  },
) {
  const { startExpanded = true, renderFab = false, ...componentProps } = props;
  const view = (
    <StoreGroupedView
      locale="es"
      returnTo="/es/orders?view=store"
      baseCurrencyCode="PEN"
      storeSort="arrival-asc"
      today={utcMidnightToday()}
      {...componentProps}
    />
  );
  const result = render(
    <ToastProvider>
      {renderFab ? (
        <>
          <CreateOrderFab locale="es" />
          {view}
        </>
      ) : (
        view
      )}
    </ToastProvider>,
    { wrapper: Providers },
  );
  if (startExpanded) expandAllGroups();
  return result;
}

function makeProduct(overrides: Partial<PendingProductRow> = {}): PendingProductRow {
  return {
    itemId: "item-1",
    name: "One Piece Vol. 1",
    quantity: 1,
    deliveryState: "open",
    unitPrice: 5000,
    allocatedMinor: 0,
    paidDeclared: false,
    orderId: "order-1",
    orderHumanReadableId: "PED-001",
    orderDate: new Date("2026-01-05T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    orderAllocatedAmountMinor: 0,
    orderHasUndetailedMoney: false,
    orderTotalCost: 5000,
    orderItemCount: 1,
    currencyCode: "PEN",
    basePagableMinor: 5000,
    ...overrides,
  };
}

function makeGroup(overrides: Partial<PendingProductsByStoreGroup> = {}): PendingProductsByStoreGroup {
  return {
    store: {
      id: "store-1",
      slug: "akiba-books",
      name: "Akiba Books",
      logoUrl: null,
      sellerType: "RETAILER",
      status: "APPROVED",
    },
    openOrdersCount: 2,
    pendingProducts: [
      makeProduct(),
      makeProduct({
        itemId: "item-2",
        name: "One Piece Vol. 2",
        unitPrice: null,
        paidDeclared: true,
        orderId: "order-2",
        orderHumanReadableId: "PED-002",
        orderDate: new Date("2026-01-10T00:00:00.000Z"),
        orderAllocatedAmountMinor: 0,
        orderTotalCost: 3000,
        orderItemCount: 2,
        basePagableMinor: null,
      }),
    ],
    debts: [{ currencyCode: "PEN", debtMinor: 5000, openOrderDebtMinor: 5000 }],
    undetailedByOrder: [],
    ...overrides,
  };
}

const tileName = (name: string) => `storeView.selection.itemAriaLabel:${JSON.stringify({ name })}`;
const masterName = (store: string) => `storeView.selection.selectAllAriaLabel:${JSON.stringify({ store })}`;

/**
 * The desktop row's tile. Both trees render in jsdom, and the mobile card mounts a second tile for
 * the same product once its group is in select mode, so this takes the first (the desktop row).
 */
function tile(name: string): HTMLInputElement {
  return screen.getAllByRole("checkbox", { name: tileName(name) })[0] as HTMLInputElement;
}

function selectProduct(name: string, options: { shiftKey?: boolean } = {}) {
  const input = tile(name);
  fireEvent.mouseDown(input.closest("label") as HTMLElement, { shiftKey: options.shiftKey ?? false });
  fireEvent.click(input);
}

function storeHeadingOrder(): string[] {
  // avatar -> identity block -> first row -> the store-name span. Walked rather than queried by
  // text, because the name is exactly what these assertions are trying to discover.
  return screen.getAllByTestId("store-avatar").map((avatar) => {
    const name = avatar.nextElementSibling?.firstElementChild?.firstElementChild;
    return name?.textContent ?? "";
  });
}

/**
 * "Registrar pago" is mounted once per breakpoint (header from `md:` up, group body below it), the
 * same two-slot shape the "Sin desglosar" trigger has always used. Both are in the DOM and exactly
 * one is ever painted, so a test that only needs to press it takes the first.
 */
function registerPaymentButtons(): HTMLElement[] {
  return screen.getAllByRole("button", { name: "storeView.registerPayment" });
}

describe("StoreGroupedView", () => {
  it("renders a group header with the store name and its products when expanded", () => {
    renderView({ groups: [makeGroup()] });

    expect(screen.getByText("Akiba Books")).toBeInTheDocument();
    expect(screen.getAllByText("One Piece Vol. 1").length).toBeGreaterThan(0);
    expect(screen.getAllByText("One Piece Vol. 2").length).toBeGreaterThan(0);
  });

  it("shows a price for a product with a base amount and an 'add price' link when there is none", () => {
    renderView({ groups: [makeGroup()] });

    expect(screen.getAllByText("storeView.addPrice").length).toBeGreaterThan(0);
  });

  it("lands with every group closed and opens one from its own header row (FR-05-70)", () => {
    // The default flipped: at 375px on the collector's real data the open default rendered 7,916px
    // of scroll, and six of the ten groups were announcing a zero balance. The whole header row is
    // the disclosure now, not a 36px chevron beside two other controls.
    renderView({ groups: [makeGroup()], startExpanded: false });

    expect(screen.queryByText("One Piece Vol. 1")).not.toBeInTheDocument();
    const [toggle] = groupTriggers();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(screen.getAllByText("One Piece Vol. 1").length).toBeGreaterThan(0);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(toggle);
    expect(screen.queryByText("One Piece Vol. 1")).not.toBeInTheDocument();
  });

  describe("expand/collapse all", () => {
    const secondStore = () =>
      makeGroup({
        store: {
          id: "store-2",
          slug: "manga-corner",
          name: "Manga Corner",
          logoUrl: null,
          sellerType: "PERSON",
          status: "APPROVED",
        },
      });
    const expandedStates = () => groupTriggers().map((trigger) => trigger.getAttribute("aria-expanded"));

    it("opens every store group, then closes them all, flipping its label", () => {
      renderView({ groups: [makeGroup(), secondStore()], startExpanded: false });
      expect(expandedStates()).toEqual(["false", "false"]);

      fireEvent.click(screen.getByRole("button", { name: "expandAll" }));
      expect(expandedStates()).toEqual(["true", "true"]);
      const collapse = screen.getByRole("button", { name: "collapseAll" });
      expect(collapse).toHaveAttribute("aria-pressed", "true");

      fireEvent.click(collapse);
      expect(expandedStates()).toEqual(["false", "false"]);
      expect(screen.getByRole("button", { name: "expandAll" })).toHaveAttribute("aria-pressed", "false");
      // The page's scope wires the store view's own events, not the deliveries ones.
      expect(posthog.capture).toHaveBeenCalledWith(POSTHOG_EVENTS.ORDER.LIST_EXPANDED_ALL, { count: 2 });
      expect(posthog.capture).toHaveBeenCalledWith(POSTHOG_EVENTS.ORDER.LIST_COLLAPSED_ALL, { count: 2 });
    });

    it("stays in sync with each group's own header", () => {
      renderView({ groups: [makeGroup(), secondStore()], startExpanded: false });
      const [first, second] = groupTriggers();

      fireEvent.click(first);
      expect(screen.getByRole("button", { name: "expandAll" })).toHaveAttribute("aria-pressed", "mixed");

      fireEvent.click(second);
      expect(screen.getByRole("button", { name: "collapseAll" })).toBeInTheDocument();

      fireEvent.click(first);
      expect(screen.getByRole("button", { name: "expandAll" })).toHaveAttribute("aria-pressed", "mixed");
    });

    it("drops a selection that collapsing all would hide", () => {
      renderView({ groups: [makeGroup(), secondStore()] });
      selectProduct("One Piece Vol. 1");
      expect(
        screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`),
      ).toBeInTheDocument();

      fireEvent.click(screen.getByRole("button", { name: "collapseAll" }));
      fireEvent.click(screen.getByRole("button", { name: "expandAll" }));

      // Reopened, but nothing is marked: a selection nobody could see must not survive the collapse.
      expect(screen.queryByText(/storeView\.selection\.count/)).not.toBeInTheDocument();
    });

    it("is not offered for a single store group", () => {
      renderView({ groups: [makeGroup()], startExpanded: false });
      expect(screen.queryByRole("button", { name: "expandAll" })).not.toBeInTheDocument();
    });
  });

  it("renders one collapsible section per store", () => {
    const groupB = makeGroup({
      store: {
        id: "store-2",
        slug: "manga-corner",
        name: "Manga Corner",
        logoUrl: null,
        sellerType: "PERSON",
        status: "APPROVED",
      },
    });
    renderView({ groups: [makeGroup(), groupB] });

    expect(screen.getByText("Akiba Books")).toBeInTheDocument();
    expect(screen.getByText("Manga Corner")).toBeInTheDocument();
  });

  it("forwards the sheet's parked amount to the action (WO-09)", async () => {
    // Same gap as `StorePaymentStateProvider`: the sheet's own equality gate only guarantees
    // `allocations + parkedAmountMinor === amount` inside its own draft. The server re-derives that
    // same sum with `requireFullAllocation` and refuses `ALLOCATION_SUM_BELOW_PAYMENT` the instant a
    // coordinator forwards the allocations but drops the parked slice on the way to the action.
    renderView({ groups: [makeGroup()] });

    fireEvent.click(registerPaymentButtons()[0]);

    await act(async () => {
      await capturedSubmitRef.current?.({
        amount: 1000,
        paymentDate: new Date("2026-01-05T00:00:00.000Z"),
        currencyCode: "PEN",
        note: null,
        allocations: [{ orderId: "order-1", amountMinor: 400 }],
        declarePaidItemIds: [],
        parkedAmountMinor: 600,
      });
    });

    expect(createStorePaymentActionMock).toHaveBeenCalledWith(expect.objectContaining({ parkedAmountMinor: 600 }));
  });

  it("tells the sheet a rejected payment action was UNANSWERED, not a verdict (GRAVE 1)", async () => {
    // The second of the two coordinators. It absorbs the rejection into a RESOLVED outcome on
    // purpose (a `catch` chained after the success handler would roll a committed payment back off
    // the screen), so this flag is the only thing that keeps a dropped connection from reading as a
    // refusal the server described and shutting the CTA.
    createStorePaymentActionMock.mockReturnValueOnce(Promise.reject(new Error("network down")));
    renderView({ groups: [makeGroup()] });

    // The handler refuses to do anything until a group has claimed the sheet.
    fireEvent.click(registerPaymentButtons()[0]);

    const outcome = capturedSubmitRef.current?.({
      amount: 1000,
      paymentDate: new Date("2026-01-05T00:00:00.000Z"),
      currencyCode: "PEN",
      note: null,
      allocations: [{ orderId: "order-1", amountMinor: 1000 }],
    });

    await expect(outcome).resolves.toEqual({ ok: false, error: "server_error", unanswered: true });
  });

  it("updates the product share without attributing parked money", async () => {
    const group = makeGroup({ pendingProducts: [makeProduct({ basePagableMinor: 10000 })] });
    renderView({ groups: [group] });
    fireEvent.click(registerPaymentButtons()[0]);

    await act(async () => {
      await capturedSubmitRef.current?.({
        amount: 5000,
        paymentDate: new Date("2026-01-05T00:00:00.000Z"),
        currencyCode: "PEN",
        note: null,
        allocations: [{ orderId: "item-1", orderItemId: "item-1", amountMinor: 2000 }],
        parkedAmountMinor: 3000,
      });
    });

    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
  });

  it("moves the store chip's openOrderDebtMinor by the active-allocation sum on an optimistic submit (FIX A)", async () => {
    // The chip renders `openOrderDebtMinor` (ADR 0033), so the optimistic patch has to move THAT
    // figure, not merely the lifetime `debtMinor` the old patch touched. `order-1` is looked up in
    // the sheet's own cached order list to decide whether it counts, exactly like
    // `StorePaymentStateProvider`.
    getStorePaymentSheetOrdersActionMock.mockResolvedValueOnce({
      ok: true,
      orders: [
        {
          orderId: "order-1",
          humanReadableId: "PED-001",
          orderDate: new Date("2026-01-05T00:00:00.000Z"),
          currencyCode: "PEN",
          totalCost: 5000,
          isActive: true,
          allocatedAmountMinor: 0,
          assignableMinor: 5000,
          restCeilingMinor: 5000,
          items: [],
        },
      ],
    });
    renderView({
      groups: [makeGroup({ debts: [{ currencyCode: "PEN", debtMinor: 5000, openOrderDebtMinor: 5000 }] })],
    });

    fireEvent.click(registerPaymentButtons()[0]);
    // Lets the sheet's own order fetch resolve before the submit reads `sheet.orders`.
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await capturedSubmitRef.current?.({
        amount: 1000,
        paymentDate: new Date("2026-01-05T00:00:00.000Z"),
        currencyCode: "PEN",
        note: null,
        allocations: [{ orderId: "order-1", amountMinor: 1000 }],
      });
    });

    expect(screen.getByText(formatAmountSymbolOnly(4000, "PEN", "es"))).toBeInTheDocument();
  });

  describe("store debt headline (ADR 0033, WO-09)", () => {
    it("shows the OPEN-orders figure, not the lifetime debt, on the store chip", () => {
      // A COMPLETED order left a balance behind (a registration gap, `unrecordedPaymentsMinor`):
      // the lifetime `debtMinor` (500.00) still carries it, but `openOrderDebtMinor` (200.00)
      // excludes it. The chip must print the open figure.
      renderView({
        groups: [makeGroup({ debts: [{ currencyCode: "PEN", debtMinor: 50000, openOrderDebtMinor: 20000 }] })],
      });

      // A single-currency group drops the redundant code: "S/" already IS PEN, and the suffix cost
      // 29px on a line that had none to spare.
      expect(screen.getByText(formatAmountSymbolOnly(20000, "PEN", "es"))).toBeInTheDocument();
      expect(screen.getByText("storeView.pendingLabel")).toBeInTheDocument();
      expect(screen.queryByText(formatAmountSymbolOnly(50000, "PEN", "es"))).not.toBeInTheDocument();
    });

    it("keeps the credit chip on the lifetime debtMinor, unchanged (FR-05-63)", () => {
      // In credit is a fact about the store's whole history: the credit chip must not switch to
      // `openOrderDebtMinor`, even when it differs from the lifetime figure.
      renderView({
        groups: [makeGroup({ debts: [{ currencyCode: "PEN", debtMinor: -16000, openOrderDebtMinor: 5000 }] })],
      });

      expect(screen.getByText(formatAmountSymbolOnly(16000, "PEN", "es"))).toBeInTheDocument();
      expect(screen.getByText("storeView.creditLabel")).toBeInTheDocument();
      expect(screen.queryByText("storeView.pendingLabel")).not.toBeInTheDocument();
    });

    it("keeps 'Registrar pago' enabled off the lifetime debt even when the open-orders figure is zero", () => {
      // The payment-validation ceiling is lifetime-wide (`FR-05-63`): a store whose only debt is an
      // unregistered balance on a COMPLETED order must still offer the action, so the gate stays on
      // `debtMinor`, deliberately not switched to `openOrderDebtMinor` alongside the displayed chip.
      renderView({
        groups: [
          makeGroup({
            debts: [{ currencyCode: "PEN", debtMinor: 30000, openOrderDebtMinor: 0 }],
          }),
        ],
      });

      expect(registerPaymentButtons()[0]).not.toBeDisabled();
    });

    it("disables 'Registrar pago' when the lifetime debt is zero, even with nothing open either", () => {
      renderView({
        groups: [makeGroup({ debts: [{ currencyCode: "PEN", debtMinor: 0, openOrderDebtMinor: 0 }] })],
      });

      // Disabled swaps the accessible name to the hint (`aria-label`), so the disabled button is no
      // longer reachable by the enabled name above.
      const disabled = screen.getAllByRole("button", { name: "storeView.registerPaymentDisabledHint" });
      expect(disabled).toHaveLength(2); // one per breakpoint slot
      expect(disabled[0]).toBeDisabled();
    });
  });

  describe("store actions", () => {
    it("mounts the whole action cluster once per breakpoint, so exactly one is ever painted", () => {
      // The split used to live on this trigger alone, because the header carried the actions at
      // both breakpoints and only had room for a fourth control from `md:` up. Now the ENTIRE
      // cluster moves: below `md` it renders inside the group body (where the row is full width and
      // only exists once the collector has opened the store), and from `md` up it stays on the
      // header row. jsdom has no layout engine, so what is pinned here is the MECHANISM.
      renderView({ groups: [makeGroup()] });

      const mounted = registerPaymentButtons();
      expect(mounted, "one cluster per breakpoint").toHaveLength(2);

      const wrapperTokens = (element: HTMLElement) =>
        (element.closest("[class*='md:hidden'], [class*='md:flex']")?.className ?? "").split(/\s+/).filter(Boolean);
      const wrappers = mounted.map(wrapperTokens);
      expect(
        wrappers.some((tokens) => tokens.includes("md:hidden")),
        "the body slot must drop out from md: up",
      ).toBe(true);
      expect(
        wrappers.some((tokens) => tokens.includes("hidden") && tokens.includes("md:flex")),
        "the header slot must be hidden below md:",
      ).toBe(true);
    });

    it("gives the touch 'Ver tienda' a real 44px box rather than a pseudo-expansion", () => {
      // Its neighbours in this cluster are other controls at `gap-2`, and two pseudo-expansions
      // closer than their insets hand the whole contested band to the later one in the DOM
      // (`docs/design/interface-patterns.md` §12). A resized box cannot mis-target.
      renderView({ groups: [makeGroup()] });

      const link = screen.getAllByText("storeView.viewStore")[0];
      const tokens = link.className.split(/\s+/).filter(Boolean);
      expect(tokens, "touch slot under the 44px floor").toContain("min-h-11");
      expect(tokens, "compact box comes back where the pointer is precise").toContain("md:min-h-9");
      expect(tokens.some((token) => token.startsWith("before:"))).toBe(false);
    });
  });

  describe("product selection", () => {
    it("gives every eligible product a real checkbox named after it, and none to one already in transit", () => {
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [
              makeProduct(),
              makeProduct({ itemId: "item-2", name: "Shipped", deliveryState: "in_transit" }),
            ],
          }),
        ],
      });

      expect(tile("One Piece Vol. 1")).toBeInstanceOf(HTMLInputElement);
      expect(tile("One Piece Vol. 1").type).toBe("checkbox");
      expect(screen.queryByRole("checkbox", { name: tileName("Shipped") })).not.toBeInTheDocument();
    });

    it("replaces the FAB throughout selection mode, including an empty selection, and restores it on exit", () => {
      renderView({ groups: [makeGroup()], renderFab: true });
      const fab = () => screen.queryByRole("button", { name: "fabLabel" });
      expect(fab()).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "storeView.selection.enter" }));
      expect(fab()).not.toBeInTheDocument();
      selectProduct("One Piece Vol. 1");
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
      expect(fab()).not.toBeInTheDocument();
      selectProduct("One Piece Vol. 1");
      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
      expect(fab()).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "storeView.selection.exit" }));
      expect(fab()).toBeInTheDocument();
      selectProduct("One Piece Vol. 1");
      fireEvent.click(screen.getByRole("button", { name: "storeView.selection.clear" }));
      expect(fab()).toBeInTheDocument();
    });

    it("floats on an opaque elevated surface, clears the safe area and reserves its measured height only while visible", () => {
      const { container } = renderView({ groups: [makeGroup()] });
      // The view's root follows the page's chips row, which the expansion scope renders first.
      const list = container.lastElementChild as HTMLElement;
      expect(list.className).not.toContain("--selection-bar-height");
      let measure: (() => void) | undefined;
      const disconnect = vi.fn();
      vi.stubGlobal(
        "ResizeObserver",
        class {
          constructor(callback: () => void) {
            measure = callback;
          }
          observe = vi.fn();
          disconnect = disconnect;
        },
      );
      const bounds = vi
        .spyOn(HTMLElement.prototype, "getBoundingClientRect")
        .mockReturnValue({ height: 96 } as DOMRect);
      try {
        selectProduct("One Piece Vol. 1");
        const toolbar = screen.getByRole("toolbar");
        expect(toolbar).toHaveClass(
          "[background:var(--surface-elevated)]",
          "[box-shadow:var(--elevation-2)]",
          "[border:1px_solid_var(--border-strong)]",
        );
        expect(toolbar).toHaveClass(
          "fixed",
          "lg:sticky",
          "bottom-[calc(env(safe-area-inset-bottom,0px)+var(--fab-offset))]",
        );
        expect(list).toHaveClass(
          "max-lg:pb-[calc(var(--selection-bar-height)+var(--fab-offset)+env(safe-area-inset-bottom,0px))]",
        );
        expect(list.style.getPropertyValue("--selection-bar-height")).toBe("96px");
        bounds.mockReturnValue({ height: 140 } as DOMRect);
        act(() => measure?.());
        expect(list.style.getPropertyValue("--selection-bar-height")).toBe("140px");
        expect(screen.getByRole("status")).toHaveTextContent("storeView.selection.liveStatus");
        fireEvent.click(screen.getByRole("button", { name: "storeView.selection.clear" }));
        expect(list.className).not.toContain("--selection-bar-height");
        expect(disconnect).toHaveBeenCalled();
      } finally {
        bounds.mockRestore();
        vi.unstubAllGlobals();
      }
    });

    it("mounts the action bar only once something is marked, and names the count", () => {
      renderView({ groups: [makeGroup()] });

      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();

      selectProduct("One Piece Vol. 1");

      expect(screen.getByRole("toolbar")).toBeInTheDocument();
      expect(
        screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`),
      ).toBeInTheDocument();
    });

    /**
     * jsdom has no layout engine, so the pixel truncation this guards against can only be measured
     * in a browser. What it CAN hold is the mechanism that makes the count readable: the bar's row
     * is allowed to break, and the count carries a width floor wide enough for the widest string
     * the ICU message can produce. Measured off the shipped Inter subset at `--text-caption` (13px,
     * weight 400): "1024 productos de 999 pedidos" = 196px, against 208px of floor. The bar had
     * `truncate` and no floor, which rendered "1 producto seleccionado" as "1 produ…" at 375px.
     */
    it("never lets the count be clipped: the row may break and the count has a floor wide enough for it", () => {
      renderView({ groups: [makeGroup()] });
      selectProduct("One Piece Vol. 1");

      const toolbar = screen.getByRole("toolbar");
      const summary = screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`);

      expect(toolbar.className).toMatch(/(?:^|\s)flex-wrap(?:\s|$)/);
      expect(summary.className).not.toMatch(/(?:^|\s)(?:truncate|text-ellipsis|whitespace-nowrap)(?:\s|$)/);

      const basis = summary.className.match(/flex-\[1_1_([\d.]+)rem\]/);
      expect(basis, `no flex basis floor on the count: ${summary.className}`).not.toBeNull();
      expect(Number(basis?.[1]) * 16).toBeGreaterThanOrEqual(196);
    });

    it("counts the orders the selection spans once it crosses more than one", () => {
      renderView({ groups: [makeGroup()] });

      selectProduct("One Piece Vol. 1");
      selectProduct("One Piece Vol. 2");

      expect(
        screen.getByText(`storeView.selection.count:${JSON.stringify({ count: 2, orders: 2 })}`),
      ).toBeInTheDocument();
    });

    it("extends the range on Shift + click, skipping what is not eligible", () => {
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [
              makeProduct({ itemId: "a", name: "A" }),
              makeProduct({ itemId: "b", name: "B", deliveryState: "in_transit" }),
              makeProduct({ itemId: "c", name: "C" }),
              makeProduct({ itemId: "d", name: "D" }),
            ],
          }),
        ],
      });

      selectProduct("A");
      selectProduct("D", { shiftKey: true });

      // A, C and D: three products, and B is not in the range because it never was eligible.
      expect(
        screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 3 })}`),
      ).toBeInTheDocument();
      expect(tile("C").checked).toBe(true);
    });

    it("marks every eligible product from the master checkbox, and skips the ones in transit", () => {
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [
              makeProduct(),
              makeProduct({ itemId: "item-2", name: "Shipped", deliveryState: "in_transit" }),
            ],
          }),
        ],
      });

      fireEvent.click(screen.getByRole("checkbox", { name: masterName("Akiba Books") }));

      expect(
        screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`),
      ).toBeInTheDocument();
    });

    it("clears the selection on Escape inside the group", () => {
      renderView({ groups: [makeGroup()] });

      selectProduct("One Piece Vol. 1");
      expect(screen.getByRole("toolbar")).toBeInTheDocument();

      fireEvent.keyDown(tile("One Piece Vol. 1"), { key: "Escape" });

      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    });

    it("drops the selection when its group is collapsed out of sight", () => {
      renderView({ groups: [makeGroup()] });

      selectProduct("One Piece Vol. 1");
      const [toggle] = groupTriggers();
      fireEvent.click(toggle); // close
      fireEvent.click(toggle); // and open again

      expect(screen.queryByRole("toolbar")).not.toBeInTheDocument();
    });
  });

  describe("server resync", () => {
    it("re-reads the groups when a product only changed its delivery state (G2)", () => {
      // The query calls anything not-yet-delivered "pending", so a product that moved to
      // `IN_TRANSIT` keeps its id, its `allocatedMinor` and its `settled`. Without `deliveryState`
      // in the signature the effect never fires, and the view keeps offering a tile for a product
      // the mutation will refuse.
      const before = makeGroup({ pendingProducts: [makeProduct()] });
      const { rerender } = renderView({ groups: [before] });

      expect(tile("One Piece Vol. 1")).toBeInTheDocument();

      const after = makeGroup({ pendingProducts: [makeProduct({ deliveryState: "in_transit" })] });
      rerender(
        <ToastProvider>
          <StoreGroupedView
            groups={[after]}
            locale="es"
            returnTo="/es/orders?view=store"
            baseCurrencyCode="PEN"
            storeSort="arrival-asc"
            today={utcMidnightToday()}
          />
        </ToastProvider>,
      );

      expect(screen.queryByRole("checkbox", { name: tileName("One Piece Vol. 1") })).not.toBeInTheDocument();
    });

    it("prunes a marked product that the server no longer allows into a delivery (G1)", () => {
      const { rerender } = renderView({ groups: [makeGroup()] });

      selectProduct("One Piece Vol. 1");
      selectProduct("One Piece Vol. 2");
      expect(
        screen.getByText(`storeView.selection.count:${JSON.stringify({ count: 2, orders: 2 })}`),
      ).toBeInTheDocument();

      const after = makeGroup({
        pendingProducts: [makeProduct({ deliveryState: "in_transit" }), makeGroup().pendingProducts[1]],
      });
      rerender(
        <ToastProvider>
          <StoreGroupedView
            groups={[after]}
            locale="es"
            returnTo="/es/orders?view=store"
            baseCurrencyCode="PEN"
            storeSort="arrival-asc"
            today={utcMidnightToday()}
          />
        </ToastProvider>,
      );

      // Only "Vol. 2" survives. Without the prune the ineligible product stays in the set (it is
      // still a pending row), the batch is refused, and no checkbox on screen can un-mark it.
      expect(
        screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`),
      ).toBeInTheDocument();
    });
  });

  describe("store-scoped arrival", () => {
    function twoStores(): PendingProductsByStoreGroup[] {
      return [
        makeGroup({
          pendingProducts: [
            makeProduct({ itemId: "a", name: "Soonest", expectedDeliveryTo: new Date("2026-01-01T00:00:00.000Z") }),
            makeProduct({
              itemId: "b",
              name: "Latest",
              orderId: "order-2",
              expectedDeliveryTo: new Date("2026-03-01T00:00:00.000Z"),
            }),
          ],
        }),
        makeGroup({
          store: {
            id: "store-2",
            slug: "manga-corner",
            name: "Manga Corner",
            logoUrl: null,
            sellerType: "PERSON",
            status: "APPROVED",
          },
          openOrdersCount: 1,
          debts: [],
          pendingProducts: [
            makeProduct({ itemId: "c", name: "Middle", expectedDeliveryTo: new Date("2026-02-01T00:00:00.000Z") }),
          ],
        }),
      ];
    }

    async function confirmArrival() {
      fireEvent.click(
        screen.getByRole("button", { name: 'storeView.selection.storeArrivalAriaLabel:{"store":"Akiba Books"}' }),
      );
      // The modal's own primary action; it dismisses synchronously (Optimistic Confirmation).
      const confirm = await screen.findByRole("button", { name: /detail\.quickArrival\.confirmCount/ });
      await waitFor(() => expect(confirm).toBeEnabled());
      fireEvent.click(confirm);
    }

    it("never re-opens the dialog on its own after a resync emptied the selection (MEDIO 1)", async () => {
      const beta = makeProduct({ itemId: "b", name: "Beta", orderId: "order-2", orderHumanReadableId: "PED-002" });
      const { rerender } = renderView({
        groups: [makeGroup({ pendingProducts: [makeProduct({ itemId: "a", name: "Alpha" }), beta] })],
      });

      selectProduct("Alpha");
      fireEvent.click(
        screen.getByRole("button", { name: 'storeView.selection.storeArrivalAriaLabel:{"store":"Akiba Books"}' }),
      );
      expect(await screen.findByRole("dialog")).toBeInTheDocument();

      // A resync in which the only marked product is gone (a delivery logged in another tab). The
      // prune leaves nothing, so the dialog UNMOUNTS on its own — the flag that opened it does not.
      rerender(
        <ToastProvider>
          <StoreGroupedView
            groups={[makeGroup({ pendingProducts: [beta] })]}
            locale="es"
            returnTo="/es/orders?view=store"
            baseCurrencyCode="PEN"
            storeSort="arrival-asc"
            today={utcMidnightToday()}
          />
        </ToastProvider>,
      );
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      // Marking ANY other product must not bring it back: nobody pressed "Ya me llegó", and the
      // dialog's primary writes a delivery that has no undo.
      selectProduct("Beta");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    });

    it("re-sorts the groups after the optimistic removal changes a store's sort key (G3)", async () => {
      renderView({ groups: twoStores() });

      expect(storeHeadingOrder()).toEqual(["Akiba Books", "Manga Corner"]);

      selectProduct("Soonest");
      await confirmArrival();

      // Akiba's soonest arrival left with the delivery, so its key is now March and it ranks after
      // Manga Corner's February. Without re-sorting, the whole list jumps when the server answers.
      await waitFor(() => expect(storeHeadingOrder()).toEqual(["Manga Corner", "Akiba Books"]));
    });

    it("removes the marked products and recomputes the group's open-order count", async () => {
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(screen.queryAllByText("Soonest")).toHaveLength(0));
      // One order left contributing a pending product, down from two. Read off Akiba's own header,
      // because the second store legitimately shows the same 1/1 summary.
      // Read off Akiba's own section, because the second store legitimately shows the same 1/1
      // summary. The count lives in the group BODY now: the header has no width for it once the
      // money has a column of its own, and beside the product list is where it means something.
      const akibaSection = screen.getByText("Akiba Books").closest("section") as HTMLElement;
      expect(akibaSection.textContent).toContain(
        `storeView.groupSummary:${JSON.stringify({ orders: 1, products: 1 })}`,
      );
    });

    it("sends the store id and the marked products, never the whole group", async () => {
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(storeArrivalActionMock).toHaveBeenCalled());
      const input = storeArrivalActionMock.mock.calls.at(-1)?.[0] as { storeId: string; productIds: string[] };
      expect(input.storeId).toBe("store-1");
      expect(input.productIds).toEqual(["a"]);
    });

    it("renders its own empty state when the last group leaves the list", async () => {
      renderView({
        groups: [makeGroup({ pendingProducts: [makeProduct({ itemId: "a", name: "Only one" })], debts: [] })],
      });

      selectProduct("Only one");
      await confirmArrival();

      // The server component's empty state is unreachable from the client, so this view owns one.
      await waitFor(() => expect(screen.getByText("storeView.empty.title")).toBeInTheDocument());
    });

    it("says the store left the list still owing money", async () => {
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [makeProduct({ itemId: "a", name: "Only one" })],
            debts: [{ currencyCode: "PEN", debtMinor: 199000, openOrderDebtMinor: 199000 }],
          }),
        ],
      });

      selectProduct("Only one");
      await confirmArrival();

      // The group is a pending-product group, so it vanishes with its debt figure AND its
      // "Registrar pago" button. Said once, where it happens.
      await waitFor(() => expect(screen.getByText(/^toast\.successStoreLeft:/)).toBeInTheDocument());
    });

    it("names the OPEN-orders figure in the toast, not the lifetime debt (FIX E)", async () => {
      // Both figures are positive but disagree: the toast must echo the open one (20.00), the
      // figure the store chip itself displays, not the lifetime one (50.00).
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [makeProduct({ itemId: "a", name: "Only one" })],
            debts: [{ currencyCode: "PEN", debtMinor: 50000, openOrderDebtMinor: 20000 }],
          }),
        ],
      });

      selectProduct("Only one");
      await confirmArrival();

      await waitFor(() =>
        expect(
          screen.getByText(
            `toast.successStoreLeft:${JSON.stringify({ count: 1, store: "Akiba Books", debt: formatAmountWithSymbol(20000, "PEN", "es") })}`,
          ),
        ).toBeInTheDocument(),
      );
    });

    it("prefers the plain toast over a stale lifetime debt when nothing is open any more (FIX E)", async () => {
      // A registration-gap store: a big lifetime `debtMinor` (an unregistered balance on a
      // COMPLETED order) but nothing OPEN right now. Reading `debtMinor` here would tell the
      // collector they still owe 199.00, which is not a debt on any order still in flight.
      renderView({
        groups: [
          makeGroup({
            pendingProducts: [makeProduct({ itemId: "a", name: "Only one" })],
            debts: [{ currencyCode: "PEN", debtMinor: 199000, openOrderDebtMinor: 0 }],
          }),
        ],
      });

      selectProduct("Only one");
      await confirmArrival();

      await waitFor(() => expect(screen.getByText(/^toast\.success:/)).toBeInTheDocument());
      expect(screen.queryByText(/^toast\.successStoreLeft:/)).not.toBeInTheDocument();
    });

    it("keeps the plain success copy while the store stays on the list", async () => {
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(screen.getByText(/^toast\.success:/)).toBeInTheDocument());
    });

    it("restores the rows AND the selection when the server refuses the batch", async () => {
      storeArrivalActionMock.mockResolvedValueOnce({ ok: false, error: "STORE_NOT_FOUND" });
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      selectProduct("Latest");
      await confirmArrival();

      // Rolled back with the marks intact, so a retry costs no re-marking.
      await waitFor(() => expect(screen.getAllByText("Soonest").length).toBeGreaterThan(0));
      expect(
        screen.getByText(`storeView.selection.count:${JSON.stringify({ count: 2, orders: 2 })}`),
      ).toBeInTheDocument();
    });

    it("drops the named ineligible products from the restored selection and flags their rows", async () => {
      storeArrivalActionMock.mockResolvedValueOnce({
        ok: false,
        error: "PRODUCT_NOT_ELIGIBLE",
        ineligibleProductIds: ["a"],
      });
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      selectProduct("Latest");
      await confirmArrival();

      await waitFor(() =>
        expect(
          screen.getByText(`storeView.selection.countSingleOrder:${JSON.stringify({ count: 1 })}`),
        ).toBeInTheDocument(),
      );
      expect(screen.getAllByText("storeView.selection.ineligibleRow").length).toBeGreaterThan(0);
    });

    it("does NOT restore the selection when the refusal names nothing (the CAS race)", async () => {
      // `createDelivery`'s compare-and-swap branch returns a bare `PRODUCT_NOT_ELIGIBLE`. Handing
      // the same set back would fail identically on every retry, and nothing on screen says which
      // tile to clear, so the selection goes and the copy asks for a reload instead.
      storeArrivalActionMock.mockResolvedValueOnce({ ok: false, error: "PRODUCT_NOT_ELIGIBLE" });
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(screen.getAllByText("Soonest").length).toBeGreaterThan(0));
      await waitFor(() => expect(screen.queryByRole("toolbar")).not.toBeInTheDocument());
    });

    it("rolls back and keeps the selection when the promise itself rejects", async () => {
      // `mockImplementationOnce`, not `mockReturnValueOnce`: a rejected promise built at setup time
      // sits unhandled across the awaits before the action is called, and Vitest reports that as an
      // unhandled rejection even though the code under test does attach a handler.
      storeArrivalActionMock.mockImplementationOnce(() => Promise.reject(new Error("network down")));
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(screen.getAllByText("Soonest").length).toBeGreaterThan(0));
      expect(screen.getByRole("toolbar")).toBeInTheDocument();
    });

    it("puts no count in the dialog's subtitle, where it could not stay true", async () => {
      // Unchecking a row inside the dialog moves the dialog's own state and never this view's
      // selection (that isolation is what keeps an id from leaking back into the batch), so a count
      // composed out here freezes at whatever the dialog opened with while the list and the primary
      // keep counting. The subtitle names the store; the live sources own the number.
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      fireEvent.click(
        screen.getByRole("button", { name: 'storeView.selection.storeArrivalAriaLabel:{"store":"Akiba Books"}' }),
      );

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Akiba Books")).toBeInTheDocument();
      expect(within(dialog).queryByText(/storeView\.selection\.count/)).not.toBeInTheDocument();
    });

    it("tells a cancelled order in a BATCH apart from the per-order refusal (MEDIO 2)", async () => {
      // `createDelivery` answers `ORDER_CANCELLED`, whose copy is "Este pedido está cancelado." —
      // a sentence that names nothing when the batch spans several orders of the store. The
      // selection-scoped key is the one that says which fact holds and what to do about it.
      storeArrivalActionMock.mockResolvedValueOnce({ ok: false, error: "ORDER_CANCELLED" });
      renderView({ groups: twoStores() });

      selectProduct("Soonest");
      selectProduct("Latest");
      await confirmArrival();

      await waitFor(() => expect(screen.getByText("error.SELECTION_ORDER_CANCELLED")).toBeInTheDocument());
      expect(screen.queryByText("error.ORDER_CANCELLED")).not.toBeInTheDocument();
    });

    it("emits a code that HAS copy in both locales, which the stubbed translator cannot prove", () => {
      // This file's `useTranslations` mock answers every key with itself and `t.has()` with `true`,
      // so the assertion above would pass just as happily on a key that exists nowhere. The catalogs
      // on disk are the only thing that can tell the mapping from a typo.
      for (const locale of ["es", "en"]) {
        const catalog = JSON.parse(
          readFileSync(join(process.cwd(), "src", "i18n", "locales", locale, "orders.json"), "utf8"),
        ) as { detail: { quickArrival: { error: Record<string, string> } } };
        const copy = catalog.detail.quickArrival.error.SELECTION_ORDER_CANCELLED;

        expect(copy, `${locale}: orders.detail.quickArrival.error.SELECTION_ORDER_CANCELLED`).toBeTruthy();
        expect(copy).not.toBe(catalog.detail.quickArrival.error.ORDER_CANCELLED);
      }
    });

    it("never moves the store's debt figure: an arrival is not a payment", async () => {
      renderView({ groups: twoStores() });
      // The figure sits beside the label that names it, so the label is what locates it.
      const figureOf = (index: number) =>
        screen.getAllByText("storeView.pendingLabel")[index].previousElementSibling?.textContent;
      const before = figureOf(0);

      selectProduct("Soonest");
      await confirmArrival();

      await waitFor(() => expect(screen.queryAllByText("Soonest")).toHaveLength(0));
      expect(figureOf(0)).toBe(before);
    });
  });

  describe("settlement on arrival: retry contract (F5/F7/F10, 2026-08-20 review)", () => {
    function oneStoreOneProduct(): PendingProductsByStoreGroup[] {
      return [
        makeGroup({
          openOrdersCount: 1,
          pendingProducts: [makeProduct({ itemId: "a", name: "Alpha", orderId: "order-1" })],
        }),
      ];
    }

    // A pre-checked, computed-full settlement context: enough for `QuickArrivalModal` to submit
    // with `settleRemainder: true` without any extra interaction with the checkbox.
    const SETTLEMENT_CONTEXT = {
      orderId: "order-1",
      currencyCode: "PEN",
      closesOrder: true,
      unassignedMinor: 0,
      plan: { kind: "computedFull" as const, amountMinor: 5000, appliedUnassignedMinor: 0 },
      defaultChecked: true,
    };

    // Each test in this block fully owns these mocks (`mockReset` + a plain, non-"Once"
    // resolution), rather than layering `mockResolvedValueOnce` calls on a shared queue: an extra
    // fetch anywhere in the render tree (the settlement-context effect, a re-render) would
    // otherwise silently shift which test's queued response lands on which test's own call.
    beforeEach(() => {
      getSettlementContextActionMock.mockReset();
      getSettlementContextActionMock.mockResolvedValue({ ok: true, contexts: [SETTLEMENT_CONTEXT] });
      storeArrivalActionMock.mockReset();
      retrySettlementActionMock.mockReset();
      writePendingSettlementMock.mockReset();
      clearPendingSettlementMock.mockReset();
    });

    async function confirmArrivalSingle() {
      fireEvent.click(
        screen.getByRole("button", { name: 'storeView.selection.storeArrivalAriaLabel:{"store":"Akiba Books"}' }),
      );
      // The settlement-context fetch is debounced (MAJOR F4): wait for the checkbox it renders
      // before confirming, or a slow CI run can click "confirm" while `showSettlementBlock` is
      // still false (nothing fetched yet) and submit with `settleRemainder: false` regardless of
      // what `SETTLEMENT_CONTEXT` says — a test race, not the behavior under test.
      await screen.findByRole("checkbox", { name: "detail.quickArrival.settlement.checkboxLabel" });
      fireEvent.click(await screen.findByRole("button", { name: /detail\.quickArrival\.confirm/ }));
    }

    it("refreshes a stale settlement before allowing the same product to be received", async () => {
      getSettlementContextActionMock
        .mockResolvedValueOnce({ ok: true, contexts: [{ ...SETTLEMENT_CONTEXT, orderId: "a", previewVersion: "v1" }] })
        .mockResolvedValueOnce({ ok: true, contexts: [{ ...SETTLEMENT_CONTEXT, orderId: "a", previewVersion: "v2" }] });
      storeArrivalActionMock
        .mockResolvedValueOnce({ ok: false, error: "STALE_PREVIEW" })
        .mockResolvedValueOnce({ ok: true, deliveryId: "delivery-1", productCount: 1, moneyOutcomes: [] });
      renderView({ groups: oneStoreOneProduct() });

      selectProduct("Alpha");
      await confirmArrivalSingle();

      const dialog = await screen.findByRole("dialog");
      await within(dialog).findByText("detail.quickArrival.error.STALE_PREVIEW");
      const confirm = within(dialog).getByRole("button", { name: /detail\.quickArrival\.confirm/ });
      await waitFor(() => expect(confirm).toBeEnabled());
      expect(within(dialog).getByRole("checkbox", { name: "Alpha" })).toBeChecked();
      fireEvent.click(confirm);

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(getSettlementContextActionMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ orders: [{ orderId: "a", deliveredItemIds: ["a"] }] }),
      );
      expect(storeArrivalActionMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          productIds: ["a"],
          settlementIntents: [expect.objectContaining({ orderId: "a", previewVersion: "v2" })],
        }),
      );
    });

    // MAJOR F5: `input.settlementDate`/`input.receivedDate` reach `handleSubmitArrival` as domain
    // dates (UTC midnight); serializing with the OLD `toLocalIsoDateString` (local getters) shifts
    // the calendar day backward under any timezone west of UTC. Run under `America/Lima` so this
    // test actually reproduces the regression.
    describe("under TZ=America/Lima", () => {
      const originalTz = process.env.TZ;
      beforeEach(() => {
        process.env.TZ = "America/Lima";
      });
      afterEach(() => {
        process.env.TZ = originalTz;
      });

      it("persists the pending entry's settlementDate on the SAME civil day the arrival used", async () => {
        // `QuickArrivalModal`'s default arrival date is "today" in the AMBIENT (Lima) timezone
        // (`startOfToday()` uses local `Date` getters), not "today" in UTC — the two can genuinely
        // be different civil days depending on the moment this suite runs. Read the expectation off
        // local getters too, captured BEFORE the interaction so a rollover mid-test cannot make the
        // two disagree for reasons unrelated to this fix.
        const now = new Date();
        const expectedDay = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
        storeArrivalActionMock.mockResolvedValue({
          ok: true,
          deliveryId: "delivery-1",
          productCount: 1,
          orderCount: 1,
          moneyOutcomes: [
            {
              orderId: "order-1",
              currencyCode: "PEN",
              status: "pending",
              consumedMinor: null,
              settledAmountMinor: null,
            },
          ],
        });
        renderView({ groups: oneStoreOneProduct() });

        selectProduct("Alpha");
        await confirmArrivalSingle();

        await waitFor(() => expect(writePendingSettlementMock).toHaveBeenCalled());
        const entry = writePendingSettlementMock.mock.calls.at(-1)?.[0] as { settlementDate: string };
        // Must match `toISOString().slice(0, 10)` exactly — never a day earlier, which is what the
        // local-getter serializer used to produce here under a west-of-UTC timezone.
        expect(entry.settlementDate).toBe(expectedDay);
      });
    });

    it("MAJOR F7: a 'refused' outcome shows a dismissable notice and never persists a pending entry", async () => {
      storeArrivalActionMock.mockResolvedValue({
        ok: true,
        deliveryId: "delivery-1",
        productCount: 1,
        orderCount: 1,
        moneyOutcomes: [
          {
            orderId: "order-1",
            currencyCode: "PEN",
            status: "refused",
            consumedMinor: 0,
            settledAmountMinor: null,
            error: "AMOUNT_INVALID",
          },
        ],
      });
      renderView({ groups: oneStoreOneProduct() });

      selectProduct("Alpha");
      await confirmArrivalSingle();

      await waitFor(() =>
        expect(screen.getByText('settlement.refused:{"reason":"error.AMOUNT_INVALID"}')).toBeInTheDocument(),
      );
      expect(screen.getAllByText('toast.success:{"count":1}').length).toBeGreaterThan(0);
      expect(screen.queryByText("error.AMOUNT_INVALID")).not.toBeInTheDocument();
      expect(writePendingSettlementMock).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      "regression: mixed batch preserves only pending intents and confirms settled money (retry=%s)",
      async (retry) => {
        const orderIds = ["order-a", "order-b", "order-c"];
        getSettlementContextActionMock.mockResolvedValue({
          ok: true,
          contexts: orderIds.map((orderId) => ({
            ...SETTLEMENT_CONTEXT,
            orderId,
          })),
        });
        const mixedOutcomes = [
          { orderId: "order-a", currencyCode: "PEN", status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
          {
            orderId: "order-b",
            currencyCode: "PEN",
            status: "refused",
            consumedMinor: 0,
            settledAmountMinor: null,
            error: "AMOUNT_INVALID",
          },
          { orderId: "order-c", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ];
        storeArrivalActionMock.mockResolvedValue({
          ok: true,
          deliveryId: "delivery-1",
          productCount: 3,
          orderCount: 3,
          moneyOutcomes: retry
            ? orderIds.map((orderId) => ({
                orderId,
                currencyCode: "PEN",
                status: "pending",
                consumedMinor: null,
                settledAmountMinor: null,
              }))
            : mixedOutcomes,
        });
        retrySettlementActionMock.mockResolvedValue({ ok: true, noLongerPending: false, outcomes: mixedOutcomes });
        renderView({
          groups: [
            makeGroup({
              pendingProducts: orderIds.map((orderId, index) =>
                makeProduct({
                  orderId,
                  itemId: `item-${index}`,
                  name: `Product ${index}`,
                }),
              ),
            }),
          ],
        });
        for (let index = 0; index < 3; index++) selectProduct(`Product ${index}`);
        await confirmArrivalSingle();
        if (retry) fireEvent.click(await screen.findByRole("button", { name: "settlement.retry" }));
        await waitFor(() => expect(screen.getByText(/^settlement\.refused:/)).toBeInTheDocument());
        expect(screen.getByText(/^settlement\.confirmation:/)).toBeInTheDocument();
        expect(clearPendingSettlementMock).not.toHaveBeenCalled();
        const entry = writePendingSettlementMock.mock.calls.at(-1)?.[0];
        expect(entry?.settlementIntents).toEqual([{ orderId: "order-c", branchHint: "full" }]);
        const buttons = screen.getAllByRole("button", { name: "settlement.retry" });
        fireEvent.click(buttons[buttons.length - 1]);
        await waitFor(() =>
          expect(retrySettlementActionMock).toHaveBeenLastCalledWith(
            expect.objectContaining({
              settlementIntents: [{ orderId: "order-c", branchHint: "full" }],
            }),
          ),
        );
      },
    );

    it("regression: a refused batch retry clears recovery and uses the arrival-preserving refusal notice", async () => {
      storeArrivalActionMock.mockResolvedValue({
        ok: true,
        deliveryId: "delivery-1",
        productCount: 1,
        orderCount: 1,
        moneyOutcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ],
      });
      retrySettlementActionMock.mockResolvedValue({
        ok: true,
        noLongerPending: false,
        outcomes: [
          {
            orderId: "order-1",
            currencyCode: "PEN",
            status: "refused",
            consumedMinor: 0,
            settledAmountMinor: null,
            error: "AMOUNT_INVALID",
          },
        ],
      });
      renderView({ groups: oneStoreOneProduct() });
      selectProduct("Alpha");
      await confirmArrivalSingle();
      fireEvent.click(await screen.findByRole("button", { name: "settlement.retry" }));
      await waitFor(() =>
        expect(screen.getByText('settlement.refused:{"reason":"error.AMOUNT_INVALID"}')).toBeInTheDocument(),
      );
      expect(clearPendingSettlementMock).toHaveBeenCalledWith("delivery-1");
      expect(screen.queryByText("error.AMOUNT_INVALID")).not.toBeInTheDocument();
      expect(screen.queryByText("settlement.retryFailed")).not.toBeInTheDocument();
      expect(screen.queryByText(/^settlement\.confirmation:/)).not.toBeInTheDocument();
    });

    it("MAJOR F10: the batch retry names the settled total on success", async () => {
      storeArrivalActionMock.mockResolvedValue({
        ok: true,
        deliveryId: "delivery-1",
        productCount: 1,
        orderCount: 1,
        moneyOutcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ],
      });
      retrySettlementActionMock.mockResolvedValue({
        ok: true,
        noLongerPending: false,
        outcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
        ],
      });
      renderView({ groups: oneStoreOneProduct() });

      selectProduct("Alpha");
      await confirmArrivalSingle();

      const retryButton = await screen.findByRole("button", { name: "settlement.retry" });
      fireEvent.click(retryButton);

      await waitFor(() => expect(clearPendingSettlementMock).toHaveBeenCalledWith("delivery-1"));
      expect(screen.getByText(/^settlement\.confirmation:/)).toBeInTheDocument();
    });

    it("MAJOR F10: the batch retry keeps the entry and shows a toast on a still-pending failure", async () => {
      storeArrivalActionMock.mockResolvedValue({
        ok: true,
        deliveryId: "delivery-1",
        productCount: 1,
        orderCount: 1,
        moneyOutcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ],
      });
      retrySettlementActionMock.mockResolvedValue({
        ok: true,
        noLongerPending: false,
        outcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ],
      });
      renderView({ groups: oneStoreOneProduct() });

      selectProduct("Alpha");
      await confirmArrivalSingle();

      const retryButton = await screen.findByRole("button", { name: "settlement.retry" });
      fireEvent.click(retryButton);

      await waitFor(() => expect(screen.getByText("settlement.retryFailed")).toBeInTheDocument());
      expect(clearPendingSettlementMock).not.toHaveBeenCalled();
    });

    // MAJOR, 2026-08-21 review: `retrySettlementAction`'s `.then` had no rejection handler, so a
    // rejected promise here silently did nothing at all: no toast, and the pending entry never
    // cleared or re-offered. This is the same "settlement action .then with no rejection handling"
    // bug as `QuickArrivalModal`'s hanging settlement-context fetch, just in the batch retry path.
    it("shows an error toast instead of doing nothing when the batch retry rejects", async () => {
      storeArrivalActionMock.mockResolvedValue({
        ok: true,
        deliveryId: "delivery-1",
        productCount: 1,
        orderCount: 1,
        moneyOutcomes: [
          { orderId: "order-1", currencyCode: "PEN", status: "pending", consumedMinor: null, settledAmountMinor: null },
        ],
      });
      retrySettlementActionMock.mockRejectedValue(new Error("boom"));
      renderView({ groups: oneStoreOneProduct() });

      selectProduct("Alpha");
      await confirmArrivalSingle();

      const retryButton = await screen.findByRole("button", { name: "settlement.retry" });
      fireEvent.click(retryButton);

      await waitFor(() => expect(screen.getByText("error.server_error")).toBeInTheDocument());
    });
  });
});
