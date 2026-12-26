import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  markDeliveredActionMock,
  reopenDeliveryActionMock,
  undoArrivalActionMock,
  pushMock,
  cancelDeliveryActionMock,
  retrySettlementActionMock,
  undoReopenActionMock,
  addToastMock,
  refreshMock,
  readPendingSettlementMock,
  clearPendingSettlementMock,
  writePendingSettlementMock,
} = vi.hoisted(() => ({
  markDeliveredActionMock: vi.fn(),
  reopenDeliveryActionMock: vi.fn(),
  undoArrivalActionMock: vi.fn(),
  pushMock: vi.fn(),
  cancelDeliveryActionMock: vi.fn(),
  retrySettlementActionMock: vi.fn(),
  undoReopenActionMock: vi.fn(),
  addToastMock: vi.fn(),
  refreshMock: vi.fn(),
  readPendingSettlementMock: vi.fn(),
  clearPendingSettlementMock: vi.fn(),
  writePendingSettlementMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock, refresh: refreshMock }) }));
vi.mock("next-intl", () => ({
  useTranslations: () => {
    const t = (key: string, vars?: Record<string, unknown>) => (vars ? `${key}|${JSON.stringify(vars)}` : key);
    t.has = () => true;
    return t;
  },
}));
vi.mock("@/contexts/ToastContext", () => ({
  useToast: () => ({ addToast: addToastMock }),
  NEUTRAL_UNDO_DURATION_MS: 5000,
  DEFAULT_DURATION_MS: 4000,
  ENTITY_DELETE_UNDO_DURATION_MS: 8000,
}));

vi.mock("../../_actions/deliveryLifecycleActions", () => ({
  markDeliveredAction: markDeliveredActionMock,
  reopenDeliveryAction: reopenDeliveryActionMock,
  undoArrivalAction: undoArrivalActionMock,
  cancelDeliveryAction: cancelDeliveryActionMock,
}));

vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  retrySettlementAction: retrySettlementActionMock,
  undoReopenAction: undoReopenActionMock,
}));

vi.mock("@/lib/deliveries/pendingSettlementStore", async () => {
  const actual = await vi.importActual<typeof import("@/lib/deliveries/pendingSettlementStore")>(
    "@/lib/deliveries/pendingSettlementStore",
  );
  return {
    ...actual,
    readPendingSettlement: readPendingSettlementMock,
    writePendingSettlement: writePendingSettlementMock,
    clearPendingSettlement: clearPendingSettlementMock,
  };
});

vi.mock("../DeliveryDetailHero", () => ({
  default: (props: { delivery: { storeTombstone: object } }) => (
    <div data-testid="hero">{JSON.stringify(props.delivery.storeTombstone)}</div>
  ),
}));
vi.mock("../DeliveryProductsCard", () => ({ default: () => <div data-testid="products" /> }));
vi.mock("../DeliverySummaryCard", () => ({
  default: (props: { delivery: { storeTombstone: object } }) => (
    <div data-testid="summary">{JSON.stringify(props.delivery.storeTombstone)}</div>
  ),
}));
vi.mock("../DeliveryActionsSheet", () => ({ default: () => null }));
vi.mock("../MarkDeliveredModal", () => ({ default: () => null }));
vi.mock("../DeliveryCancelModal", () => ({ default: () => null }));
vi.mock("../DeliveryDeleteModal", () => ({ default: () => null }));
vi.mock("../DeliveryActionsCard", () => ({
  default: (props: { status: string; isReopening: boolean; onReopen: () => void; onUndoArrival: () => void }) => (
    <>
      <output>{props.status}</output>
      <button type="button" onClick={props.onReopen}>
        reopen
      </button>
      <button type="button" onClick={props.onUndoArrival} disabled={props.isReopening}>
        undo arrival
      </button>
    </>
  ),
}));
vi.mock("../DeliveryStickyActionBar", () => ({ default: () => null }));

import DeliveryDetailClient from "../DeliveryDetailClient";

const BASE_DELIVERY = {
  id: "delivery-1",
  humanReadableId: "DLV-20260501-01",
  status: "DELIVERED" as const,
  deliveryDate: new Date("2026-05-01T00:00:00.000Z"),
  expectedArrivalFrom: null,
  expectedArrivalTo: null,
  receivedDate: new Date("2026-05-02T00:00:00.000Z"),
  cost: 0,
  currencyCode: "USD",
  exchangeRate: null,
  needsExchangeRateUpdate: false,
  note: null,
  updatedAt: new Date("2026-05-02T00:00:00.000Z"),
  store: { id: "store-1", name: "AmiAmi", slug: "amiami", logoUrl: null, status: "APPROVED", removalReason: null },
  productCount: 2,
  sourceOrders: [],
};

const CANCELLED_DELIVERY = { ...BASE_DELIVERY, status: "CANCELLED" as const, receivedDate: null };
const NOTHING_REVERTED = {
  totalsByCurrency: {},
  consumedByCurrency: {},
  totalAmountMinor: 0,
  payments: [],
  survivingConsumedMinor: 0,
  survivingConsumedAllocations: [],
};

function client(delivery: object, returnTo?: string) {
  return (
    <DeliveryDetailClient
      delivery={delivery as never}
      returnTo={returnTo}
      baseCurrencyCode="USD"
      locale="en"
      today={new Date("2026-05-03T00:00:00.000Z")}
      noteCard={<div data-testid="note" />}
    />
  );
}
const renderClient = (delivery: object = BASE_DELIVERY, returnTo?: string) => render(client(delivery, returnTo));

describe("DeliveryDetailClient: reopen a cancelled delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readPendingSettlementMock.mockReturnValue(null);
    reopenDeliveryActionMock.mockResolvedValue({ ok: true, revertedSettlements: NOTHING_REVERTED });
    undoReopenActionMock.mockResolvedValue({ ok: true });
  });

  it("puts it on its way at once and cancels it again from the toast", async () => {
    renderClient(CANCELLED_DELIVERY);
    await userEvent.click(screen.getByRole("button", { name: "reopen" }));

    expect(screen.getByRole("status")).toHaveTextContent("IN_TRANSIT");
    expect(clearPendingSettlementMock).toHaveBeenCalledWith("delivery-1");
    expect(addToastMock).toHaveBeenCalledWith("detail.toast.reopened", expect.objectContaining({ variant: "neutral" }));

    await act(async () => addToastMock.mock.lastCall![1].action.onClick());
    expect(undoReopenActionMock).toHaveBeenCalledWith({
      deliveryId: "delivery-1",
      previousStatus: "CANCELLED",
      receivedDate: null,
      snapshot: [],
    });
    expect(screen.getByRole("status")).toHaveTextContent("CANCELLED");
  });

  it("can be undone for as long as the toast is there, and not after it leaves", async () => {
    vi.useFakeTimers();
    try {
      renderClient(CANCELLED_DELIVERY);
      const reopen = async () => {
        await act(async () => fireEvent.click(screen.getByRole("button", { name: "reopen" })));
        return addToastMock.mock.lastCall![1];
      };

      // Kept open under the pointer, far beyond its own duration.
      const held = await reopen();
      act(() => vi.advanceTimersByTime(60_000));
      await act(async () => held.action.onClick());
      expect(undoReopenActionMock).toHaveBeenCalledTimes(1);

      const gone = await reopen();
      gone.onDismiss();
      await act(async () => gone.action.onClick());
      fireEvent.keyDown(window, { key: "z" });
      expect(undoReopenActionMock).toHaveBeenCalledTimes(1);

      // An older toast leaving does not take the newer one's snapshot with it.
      const newest = await reopen();
      gone.onDismiss();
      // Nor does pressing its button undo the newer reopen.
      await act(async () => gone.action.onClick());
      expect(undoReopenActionMock).toHaveBeenCalledTimes(1);
      await act(async () => newest.action.onClick());
      expect(undoReopenActionMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ["is refused", () => undoReopenActionMock.mockResolvedValue({ ok: false, error: "INVALID_STATUS" })],
    ["never answers", () => undoReopenActionMock.mockRejectedValue(new Error("boom"))],
  ])("goes back to the real state when the undo %s", async (_case, arrange) => {
    arrange();
    renderClient(CANCELLED_DELIVERY);
    await userEvent.click(screen.getByRole("button", { name: "reopen" }));
    await act(async () => addToastMock.mock.lastCall![1].action.onClick());

    await waitFor(() => expect(addToastMock).toHaveBeenLastCalledWith("detail.toast.undoError", { variant: "error" }));
    expect(screen.getByRole("status")).toHaveTextContent("IN_TRANSIT");
  });
});

describe("DeliveryDetailClient: undo an arrival", () => {
  const payments = [{ id: "payment-1", amount: 5000, currencyCode: "USD" }];
  const undo = () => userEvent.click(screen.getByRole("button", { name: "undo arrival" }));

  beforeEach(() => {
    vi.clearAllMocks();
    readPendingSettlementMock.mockReturnValue(null);
    undoArrivalActionMock.mockResolvedValue({
      ok: true,
      revertedSettlements: { ...NOTHING_REVERTED, totalsByCurrency: { USD: 5000 }, payments },
    });
    undoReopenActionMock.mockResolvedValue({ ok: true });
  });

  it("returns to the list the collector came from, naming the money that went back to the debt", async () => {
    renderClient(BASE_DELIVERY, "/en/deliveries?status=DELIVERED");
    await undo();

    expect(undoArrivalActionMock).toHaveBeenCalledWith("delivery-1");
    expect(reopenDeliveryActionMock).not.toHaveBeenCalled();
    expect(pushMock).toHaveBeenCalledWith("/en/deliveries?status=DELIVERED");
    expect(addToastMock).toHaveBeenCalledTimes(1);
    expect(addToastMock.mock.lastCall![0]).toMatch(
      /^detail\.toast\.arrivalUndoneWithPayment\|(?!.*earlierPaymentsStay).*50\.00/,
    );
    expect(clearPendingSettlementMock).toHaveBeenCalledWith("delivery-1");
  });

  it.each([undefined, "/en/orders?delivery=delivery-1"])("falls back to every delivery from %s", async (returnTo) => {
    renderClient(BASE_DELIVERY, returnTo);
    await undo();
    expect(pushMock).toHaveBeenCalledWith("/en/deliveries?status=all");
  });

  it("says which earlier payments are still applied", async () => {
    undoArrivalActionMock.mockResolvedValue({
      ok: true,
      revertedSettlements: { ...NOTHING_REVERTED, consumedByCurrency: { USD: 1200 } },
    });
    renderClient();
    await undo();
    expect(addToastMock.mock.lastCall![0]).toMatch(
      /^detail\.toast\.arrivalUndone detail\.toast\.earlierPaymentsStay\|.*12\.00/,
    );
  });

  it("brings back the same arrival and the same payments from the toast, with the screen gone", async () => {
    const { unmount } = renderClient();
    await undo();
    unmount();
    await act(async () => addToastMock.mock.lastCall![1].action.onClick());

    expect(undoReopenActionMock).toHaveBeenCalledTimes(1);
    expect(undoReopenActionMock).toHaveBeenCalledWith({
      deliveryId: "delivery-1",
      previousStatus: "DELIVERED",
      receivedDate: BASE_DELIVERY.receivedDate,
      snapshot: payments,
    });
    expect(refreshMock).toHaveBeenCalled();
    expect(addToastMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["PRODUCTS_IN_OTHER_DELIVERY", "detail.toast.restoreArrivalConflict"],
    ["INVALID_STATUS", "detail.toast.restoreArrivalConflict"],
    ["server_error", "detail.toast.undoError"],
  ])("explains a restore refused with %s", async (error, message) => {
    undoReopenActionMock.mockResolvedValue({ ok: false, error });
    renderClient();
    await undo();
    await act(async () => addToastMock.mock.lastCall![1].action.onClick());
    expect(addToastMock).toHaveBeenLastCalledWith(message, { variant: "error" });
  });

  it("stays put when it was already undone in another tab, and then shows that state", async () => {
    undoArrivalActionMock.mockResolvedValue({ ok: false, error: "INVALID_STATUS" });
    const { rerender } = renderClient();
    await undo();

    expect(pushMock).not.toHaveBeenCalled();
    expect(addToastMock).toHaveBeenCalledWith("detail.toast.undoArrivalConflict", { variant: "error" });
    expect(refreshMock).toHaveBeenCalled();
    rerender(client({ ...BASE_DELIVERY, status: "CANCELLED" }));
    expect(screen.getByRole("status")).toHaveTextContent("CANCELLED");
  });

  it("can be tried again when the server never answered", async () => {
    undoArrivalActionMock.mockRejectedValue(new Error("offline"));
    renderClient();
    await undo();
    expect(addToastMock).toHaveBeenCalledWith("detail.toast.undoError", { variant: "error" });
    expect(screen.getByRole("button", { name: "undo arrival" })).toBeEnabled();
  });
});

describe("DeliveryDetailClient: pending payment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    readPendingSettlementMock.mockReturnValue(null);
  });

  it("shows the pending-settlement Retry banner when a pending entry exists for this delivery", () => {
    readPendingSettlementMock.mockReturnValue({
      deliveryId: "delivery-1",
      settleRemainder: false,
      settlementDate: "2026-05-02",
      settlementIntents: [],
      createdAt: "2026-05-02T10:00:00.000Z",
    });

    renderClient();

    expect(screen.getByText("detail.settlement.pendingNotice")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "detail.settlement.retry" })).toBeInTheDocument();
  });

  it("settlement refusal confirms the recorded arrival and clears the retry banner", async () => {
    readPendingSettlementMock.mockReturnValue({
      deliveryId: "delivery-1",
      settleRemainder: true,
      settlementDate: "2026-05-02",
      settlementIntents: [],
      createdAt: "2026-05-02T10:00:00.000Z",
    });
    retrySettlementActionMock.mockResolvedValue({
      ok: true,
      noLongerPending: false,
      outcomes: [
        { orderId: "order-1", status: "refused", error: "AMOUNT_INVALID", consumedMinor: 0, settledAmountMinor: null },
      ],
    });
    renderClient();
    await userEvent.click(screen.getByRole("button", { name: "detail.settlement.retry" }));
    await waitFor(() =>
      expect(addToastMock).toHaveBeenCalledWith('settlement.refused|{"reason":"error.AMOUNT_INVALID"}', {
        variant: "error",
      }),
    );
    expect(clearPendingSettlementMock).toHaveBeenCalledWith("delivery-1");
    expect(screen.queryByText("detail.settlement.pendingNotice")).not.toBeInTheDocument();
  });

  it("regression: mixed retry confirms settled money and retains only the unattempted order", async () => {
    const entry = {
      deliveryId: "delivery-1",
      settleRemainder: true,
      settlementDate: "2026-05-02",
      settlementIntents: ["order-a", "order-b", "order-c"].map((orderId) => ({ orderId, branchHint: "full" })),
      createdAt: "2026-05-02T10:00:00.000Z",
    };
    readPendingSettlementMock.mockReturnValue(entry);
    retrySettlementActionMock.mockResolvedValue({
      ok: true,
      noLongerPending: false,
      outcomes: [
        { orderId: "order-a", currencyCode: "USD", status: "settled", consumedMinor: 0, settledAmountMinor: 5000 },
        {
          orderId: "order-b",
          currencyCode: "USD",
          status: "refused",
          consumedMinor: 0,
          settledAmountMinor: null,
          error: "AMOUNT_INVALID",
        },
        { orderId: "order-c", currencyCode: "USD", status: "pending", consumedMinor: null, settledAmountMinor: null },
      ],
    });
    renderClient();
    await userEvent.click(screen.getByRole("button", { name: "detail.settlement.retry" }));
    await waitFor(() =>
      expect(addToastMock).toHaveBeenCalledWith(expect.stringContaining("settlement.refused"), { variant: "error" }),
    );
    expect(addToastMock).toHaveBeenCalledWith(expect.stringContaining("detail.toast.retrySettled|"), {
      variant: "success",
    });
    expect(clearPendingSettlementMock).not.toHaveBeenCalled();
    expect(writePendingSettlementMock).toHaveBeenLastCalledWith({
      ...entry,
      settlementIntents: [{ orderId: "order-c", branchHint: "full" }],
    });
    expect(screen.getByText("detail.settlement.pendingNotice")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "detail.settlement.retry" }));
    expect(retrySettlementActionMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        settlementIntents: [{ orderId: "order-c", branchHint: "full" }],
      }),
    );
  });

  it("does not show the Retry banner when nothing is pending", () => {
    readPendingSettlementMock.mockReturnValue(null);

    renderClient();

    expect(screen.queryByText("detail.settlement.pendingNotice")).not.toBeInTheDocument();
  });

  // MAJOR, 2026-08-21 review: `retrySettlementAction`'s `.then` had no rejection handler, so a
  // rejected promise left `isRetrying` (and the disabled button) stuck forever. Before this fix the
  // button never re-enables and no error toast fires.
  it("clears isRetrying and shows an error toast instead of hanging when the retry rejects", async () => {
    readPendingSettlementMock.mockReturnValue({
      deliveryId: "delivery-1",
      settleRemainder: false,
      settlementDate: "2026-05-02",
      settlementIntents: [],
      createdAt: "2026-05-02T10:00:00.000Z",
    });
    retrySettlementActionMock.mockRejectedValue(new Error("boom"));

    renderClient();
    await userEvent.click(screen.getByRole("button", { name: "detail.settlement.retry" }));

    await waitFor(() =>
      expect(addToastMock).toHaveBeenCalledWith(
        "detail.toast.retrySettlementError",
        expect.objectContaining({ variant: "error" }),
      ),
    );
    expect(screen.getByRole("button", { name: "detail.settlement.retry" })).not.toBeDisabled();
  });
});

describe("DeliveryDetailClient: a store removed by moderation", () => {
  it.each([
    ["APPROVED", null, { isRemoved: false, tone: "neutral" }],
    ["PENDING", null, { isRemoved: false, tone: "neutral" }],
    ["REJECTED", "DUPLICATE", { isRemoved: true, tone: "neutral" }],
    ["REJECTED", "ABUSE", { isRemoved: true, tone: "sanction" }],
  ])("tells the hero and both copies of the summary: %s, %s", (status, removalReason, tombstone) => {
    renderClient({ ...BASE_DELIVERY, store: { ...BASE_DELIVERY.store, status, removalReason } });
    const told = [...screen.getAllByTestId("hero"), ...screen.getAllByTestId("summary")];
    expect(told).toHaveLength(3);
    for (const node of told) expect(node).toHaveTextContent(JSON.stringify(tombstone));
  });
});
