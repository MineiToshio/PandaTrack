import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/contexts/ToastContext";
import type {
  StoreDebtRow,
  StorePaymentAllocationLine,
  StorePaymentListRow,
} from "@/lib/data/orders/storePaymentQueries";
import StorePaymentStateProvider, { useStorePaymentState } from "../StorePaymentStateProvider";
import StorePaymentsSection from "../StorePaymentsSection";

/** Set by `DeleteProbe` on every render, so a test can invoke the context's delete directly. */
const capturedDelete: { handler: ((paymentId: string) => Promise<{ ok: boolean; error?: string }>) | null } = {
  handler: null,
};

/** Set by `DeleteProbe` too: the live debt rows and the "load all" opener, for direct assertions. */
const capturedState: {
  debts: StoreDebtRow[];
  loadAll: (() => Promise<void>) | null;
  payments: StorePaymentListRow[];
} = { debts: [], loadAll: null, payments: [] };

const { deleteStorePaymentActionMock, listAllStorePaymentsActionMock } = vi.hoisted(() => ({
  deleteStorePaymentActionMock: vi.fn(),
  listAllStorePaymentsActionMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("next-intl", () => ({
  useTranslations: (namespace?: string) => {
    const t = (key: string, vars?: Record<string, unknown>) => {
      return vars ? `${namespace}.${key}:${JSON.stringify(vars)}` : `${namespace}.${key}`;
    };
    t.has = () => true;
    return t;
  },
}));

vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({
  deleteStorePaymentAction: (...args: unknown[]) => deleteStorePaymentActionMock(...args),
  listAllStorePaymentsAction: (...args: unknown[]) => listAllStorePaymentsActionMock(...args),
}));

/** Reaches the context's own `deleteStorePayment` without going through the payments card's UI. */
function DeleteProbe() {
  const state = useStorePaymentState();
  useEffect(() => {
    capturedDelete.handler = state.deleteStorePayment;
    capturedState.debts = state.storeDebtByCurrency;
    capturedState.loadAll = state.loadAllStorePayments;
    capturedState.payments = state.storePayments;
  });
  return null;
}

/** One allocation line in the shape `getStorePaymentsForStore` actually emits. */
function allocationLine(overrides: Partial<StorePaymentAllocationLine> = {}): StorePaymentAllocationLine {
  const line = {
    orderId: "order-1",
    orderHumanReadableId: "ORD-20260105-01",
    orderCancelled: false,
    orderActive: true,
    orderItemId: "item-1",
    orderItemName: "Product",
    amountMinor: 1000,

    ...overrides,
  };
  // A cancelled order is never active, so `orderCancelled: true` alone must not leave a fixture
  // claiming both. Pass `orderActive` explicitly for the third case: delivered, and not cancelled.
  return { ...line, orderActive: overrides.orderActive ?? !line.orderCancelled };
}

/** One payment row in the shape `getStorePaymentsForStore` actually emits. */
function paymentRow(overrides: Partial<StorePaymentListRow> = {}): StorePaymentListRow {
  const allocations = overrides.allocations ?? [allocationLine()];
  return {
    id: "payment-1",
    amount: 1000,
    currencyCode: "PEN",
    paymentDate: new Date("2026-01-05T00:00:00.000Z"),
    note: "Deposit",
    allocatedTotal: allocations.reduce((sum, allocation) => sum + allocation.amountMinor, 0),
    claimingOrdersCount: new Set(allocations.map((allocation) => allocation.orderId)).size,
    ...overrides,
    allocations,
  };
}

/** A pending, externally-resolvable stand-in for the server round trip, so the test can assert
    what the DOM shows *before* the promise settles. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function renderStorePayments(
  storePayments: StorePaymentListRow[] = [],
  debts?: StoreDebtRow[],
  /** Defaults to "the list is complete"; pass a bigger number to surface the "see all" control. */
  totalCount: number = storePayments.length,
) {
  return render(
    <ToastProvider>
      <StorePaymentStateProvider
        storeId="store-1"
        storeDebtByCurrency={
          debts ?? [
            {
              storeId: "store-1",
              currencyCode: "PEN",
              committedMinor: 5000,
              paidMinor: 0,
              debtMinor: 5000,
              lostMinor: 0,
              activeCommittedMinor: 5000,
              activePaidMinor: 0,
              openOrderDebtMinor: 5000,
              unrecordedPaymentsMinor: 0,
              unassignedMinor: 0,
            },
          ]
        }
        storePayments={storePayments}
        storePaymentsTotalCount={totalCount}
      >
        <StorePaymentsSection locale="es" />
        <DeleteProbe />
      </StorePaymentStateProvider>
    </ToastProvider>,
  );
}

beforeEach(() => vi.resetAllMocks());

describe("StorePaymentStateProvider: a refreshed page", () => {
  const debt = (paidMinor: number): StoreDebtRow[] => [
    {
      storeId: "store-1",
      currencyCode: "PEN",
      committedMinor: 5000,
      paidMinor,
      debtMinor: 5000 - paidMinor,
      lostMinor: 0,
      activeCommittedMinor: 5000,
      activePaidMinor: paidMinor,
      openOrderDebtMinor: 5000 - paidMinor,
      unrecordedPaymentsMinor: 0,
      unassignedMinor: 0,
    },
  ];
  const page = (paidMinor: number, payments: StorePaymentListRow[], total = payments.length) => (
    <StorePaymentStateProvider
      storeId="store-1"
      storeDebtByCurrency={debt(paidMinor)}
      storePayments={payments}
      storePaymentsTotalCount={total}
    >
      <DeleteProbe />
    </StorePaymentStateProvider>
  );
  const ids = () => capturedState.payments.map((payment) => payment.id);
  const first = paymentRow({ id: "payment-1" });
  const second = paymentRow({ id: "payment-2", amount: 2000 });

  it("shows a payment recorded on top of it, and forgets it when it is undone", () => {
    const { rerender } = render(page(1000, [first]));
    rerender(page(3000, [second, first]));
    expect(ids()).toEqual(["payment-2", "payment-1"]);
    expect(capturedState.debts).toEqual(debt(3000));
    rerender(page(1000, [first]));
    expect(ids()).toEqual(["payment-1"]);
    expect(capturedState.debts).toEqual(debt(1000));
  });

  it.each([
    ["succeeds", { ok: true }],
    ["fails", { ok: false, error: "server_error" }],
  ])("waits for a delete that is still going, and ends on the server's figures when it %s", async (_case, answer) => {
    const pending = deferred<{ ok: boolean }>();
    deleteStorePaymentActionMock.mockReturnValueOnce(pending.promise);
    const { rerender } = render(page(1000, [first]));
    let deletion: Promise<unknown> | undefined;
    act(() => {
      deletion = capturedDelete.handler?.("payment-1");
    });
    expect(capturedState.debts[0].debtMinor).toBe(5000);

    const after = answer.ok ? page(2000, [second]) : page(3000, [second, first]);
    rerender(after);
    expect(ids()).toEqual([]);
    expect(capturedState.debts[0].debtMinor).toBe(5000);

    await act(async () => {
      pending.resolve(answer);
      await deletion;
    });
    expect(ids()).toEqual(answer.ok ? ["payment-2"] : ["payment-2", "payment-1"]);
    expect(capturedState.debts).toEqual(debt(answer.ok ? 2000 : 3000));
  });

  it("keeps the whole list open when it was already open", async () => {
    const all = [first, second];
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: all });
    const { rerender } = render(page(1000, [first], 2));
    await act(async () => capturedState.loadAll?.());
    expect(ids()).toEqual(["payment-1", "payment-2"]);

    const third = paymentRow({ id: "payment-3" });
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: [third, ...all] });
    await act(async () => rerender(page(3000, [third], 3)));
    expect(ids()).toEqual(["payment-3", "payment-1", "payment-2"]);
  });

  it("drops a whole list that was asked for before the refresh, and reads it again", async () => {
    const stale = deferred<{ ok: boolean; payments: StorePaymentListRow[] }>();
    listAllStorePaymentsActionMock.mockReturnValueOnce(stale.promise);
    const { rerender } = render(page(1000, [first], 2));
    act(() => void capturedState.loadAll?.());

    const third = paymentRow({ id: "payment-3" });
    const fresh = [third, first, second];
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: fresh });
    await act(async () => rerender(page(3000, [third], 3)));
    await act(async () => stale.resolve({ ok: true, payments: [first, second] }));
    expect(ids()).toEqual(["payment-3", "payment-1", "payment-2"]);
  });

  it("shows the page it was sent when the whole list cannot be read again", async () => {
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: [first, second] });
    const { rerender } = render(page(1000, [first], 2));
    await act(async () => capturedState.loadAll?.());
    listAllStorePaymentsActionMock.mockRejectedValueOnce(new Error("network"));
    await act(async () => rerender(page(3000, [second], 3)));
    expect(ids()).toEqual(["payment-2"]);
  });

  it.each([
    ["stays", { ok: true }, 1000],
    ["comes back off when it fails", { ok: false, error: "server_error" }, 0],
  ])("owes a received product again when its payment is deleted, and that %s", async (_case, answer, expected) => {
    const pending = deferred<{ ok: boolean }>();
    deleteStorePaymentActionMock.mockReturnValueOnce(pending.promise);
    render(page(1000, [paymentRow({ allocations: [allocationLine({ orderActive: false })] })]));
    let deletion: Promise<unknown> | undefined;
    act(() => {
      deletion = capturedDelete.handler?.("payment-1");
    });
    expect(capturedState.debts[0].unrecordedPaymentsMinor).toBe(1000);
    await act(async () => {
      pending.resolve(answer);
      await deletion;
    });
    expect(capturedState.debts[0].unrecordedPaymentsMinor).toBe(expected);
  });
});

describe("StorePaymentStateProvider", () => {
  const DEBT_WITH_LOST: StoreDebtRow[] = [
    // Baúl Jare, as production computes it: 250.00 committed, 410.00 handed over, 160.00 of it
    // still declared against a cancelled order, so `paidMinor` is 250.00 and the debt is zero.
    {
      storeId: "store-1",
      currencyCode: "PEN",
      committedMinor: 25000,
      paidMinor: 25000,
      debtMinor: 0,
      lostMinor: 16000,
      // The store's remaining standing order, the one the bar measures.
      activeCommittedMinor: 25000,
      activePaidMinor: 25000,
      openOrderDebtMinor: 0,
      unrecordedPaymentsMinor: 0,
      unassignedMinor: 0,
    },
  ];

  it("does not move the figures when deleting a payment sunk in a cancelled order", async () => {
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: true });
    renderStorePayments(
      [
        paymentRow({
          id: "payment-lost",
          amount: 16000,
          allocations: [allocationLine({ amountMinor: 16000, orderCancelled: true })],
        }),
      ],
      DEBT_WITH_LOST,
    );

    await act(async () => {
      await capturedDelete.handler?.("payment-lost");
    });

    // Server-side, deleting this payment drops 160.00 from the payments sum AND 160.00 from the
    // lost sum, so `paidMinor` and `debtMinor` do not budge. Subtracting the full amount locally
    // would swing the block from "Al día · 100%" to "Falta 160.00 · 36%" over a no-op.
    //
    // `lostMinor` DOES budge, and that is the whole point: the deleted row was the only thing
    // carrying those 160.00, on screen and in the data. Leaving it at 16000 leaves the block
    // saying 160.00 was sunk in a cancelled order after the payment that sank it is gone.
    expect(capturedState.debts).toEqual([
      {
        storeId: "store-1",
        currencyCode: "PEN",
        committedMinor: 25000,
        paidMinor: 25000,
        debtMinor: 0,
        lostMinor: 0,
        activeCommittedMinor: 25000,
        activePaidMinor: 25000,
        openOrderDebtMinor: 0,
        unrecordedPaymentsMinor: 0,
        unassignedMinor: 0,
      },
    ]);
  });

  it("moves the figures by the live part only when a payment is partly sunk", async () => {
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: true });
    renderStorePayments(
      [
        paymentRow({
          id: "payment-mixed",
          amount: 5000,
          allocations: [
            allocationLine({ amountMinor: 2000, orderCancelled: true }),
            allocationLine({ orderId: "order-2", orderHumanReadableId: "ORD-20260105-02", amountMinor: 3000 }),
          ],
        }),
      ],
      DEBT_WITH_LOST,
    );

    await act(async () => {
      await capturedDelete.handler?.("payment-mixed");
    });

    // The bar moves by the live 30.00 only; the sunk 20.00 comes off `lostMinor` instead, so the
    // block and the payments list keep adding up to the same money.
    //
    // FIX A: `openOrderDebtMinor` moves by the same 30.00 the bar does (deleting a payment restores
    // the order's own open balance), and `unassignedMinor` does not move: `allocatedTotal` (5000)
    // equals `amount` (5000), so nothing about this payment was ever parked.
    expect(capturedState.debts[0]).toMatchObject({
      paidMinor: 25000 - 3000,
      debtMinor: 3000,
      lostMinor: 16000 - 2000,
      openOrderDebtMinor: 0 + 3000,
      unassignedMinor: 0,
    });
  });

  it("takes the bar back down by the active slice only when a payment is deleted", async () => {
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: true });
    renderStorePayments(
      [
        paymentRow({
          id: "payment-split",
          amount: 5000,
          allocations: [
            allocationLine({ amountMinor: 3000, orderActive: true }),
            // Same store, same payment, but an order that has already been delivered.
            allocationLine({
              orderId: "order-2",
              orderHumanReadableId: "ORD-20260105-02",
              amountMinor: 2000,
              orderActive: false,
            }),
          ],
        }),
      ],
      DEBT_WITH_LOST,
    );

    await act(async () => {
      await capturedDelete.handler?.("payment-split");
    });

    // All 50.00 leaves the store's debt; only the 30.00 that was riding on a live order leaves the
    // bar. Subtracting the whole amount would drop the bar for money the bar never counted.
    //
    // FIX A: `openOrderDebtMinor` moves by that same 30.00 (the live order's own open balance grows
    // back), and `unassignedMinor` does not move (`allocatedTotal` 5000 equals `amount` 5000).
    expect(capturedState.debts[0]).toMatchObject({
      paidMinor: 25000 - 5000,
      debtMinor: 5000,
      activePaidMinor: 25000 - 3000,
      openOrderDebtMinor: 0 + 3000,
      unassignedMinor: 0,
    });
  });

  it("restores the bar's own figure when the delete fails", async () => {
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: false, error: "server_error" });
    renderStorePayments(
      [paymentRow({ id: "payment-live", amount: 3000, allocations: [allocationLine({ amountMinor: 3000 })] })],
      DEBT_WITH_LOST,
    );

    await act(async () => {
      await capturedDelete.handler?.("payment-live");
    });

    expect(capturedState.debts).toEqual(DEBT_WITH_LOST);
  });

  it("restores lostMinor too when the delete fails", async () => {
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: false, error: "server_error" });
    renderStorePayments(
      [
        paymentRow({
          id: "payment-lost",
          amount: 16000,
          allocations: [allocationLine({ amountMinor: 16000, orderCancelled: true })],
        }),
      ],
      DEBT_WITH_LOST,
    );

    await act(async () => {
      await capturedDelete.handler?.("payment-lost");
    });

    // The row is back on the card, so the figure it carries has to be back too: a rollback that
    // undoes only half the patch is the same contradiction the patch itself exists to avoid.
    expect(capturedState.debts).toEqual(DEBT_WITH_LOST);
  });

  it("does not resurrect a row whose delete is still in flight", async () => {
    const pendingDelete = deferred<{ ok: boolean }>();
    deleteStorePaymentActionMock.mockReturnValueOnce(pendingDelete.promise);
    listAllStorePaymentsActionMock.mockResolvedValueOnce({
      ok: true,
      payments: [paymentRow({ id: "payment-1" }), paymentRow({ id: "payment-2", note: "Second" })],
    });
    renderStorePayments([paymentRow({ id: "payment-1" })]);

    let deletion: Promise<unknown> | undefined;
    act(() => {
      deletion = capturedDelete.handler?.("payment-1");
    });
    await act(async () => {
      await capturedState.loadAll?.();
    });

    // The server answer still lists `payment-1` because it was computed before the delete landed.
    // Merging it back would put a row the collector watched disappear straight back on screen.
    expect(capturedState.payments.map((payment) => payment.id)).toEqual(["payment-2"]);

    await act(async () => {
      pendingDelete.resolve({ ok: true });
      await deletion;
    });
    expect(capturedState.payments.map((payment) => payment.id)).toEqual(["payment-2"]);
  });

  it("does not resurrect a deleted row when the DELETE answers before the load-all answer", async () => {
    // The other ordering, and the real one: the list query is issued first but the delete commits
    // and answers first, so by the time the (stale) list lands the delete is no longer "in flight".
    // Clearing the guard set on success is what lets that stale answer put the row back.
    const pendingLoadAll = deferred<{ ok: boolean; payments: StorePaymentListRow[] }>();
    deleteStorePaymentActionMock.mockResolvedValueOnce({ ok: true });
    listAllStorePaymentsActionMock.mockReturnValueOnce(pendingLoadAll.promise);
    renderStorePayments([paymentRow({ id: "payment-1" })]);

    let loading: Promise<unknown> | undefined;
    act(() => {
      loading = capturedState.loadAll?.();
    });
    await act(async () => {
      await capturedDelete.handler?.("payment-1");
    });
    expect(capturedState.payments.map((payment) => payment.id)).toEqual([]);

    await act(async () => {
      pendingLoadAll.resolve({
        ok: true,
        payments: [paymentRow({ id: "payment-1" }), paymentRow({ id: "payment-2", note: "Second" })],
      });
      await loading;
    });

    expect(capturedState.payments.map((payment) => payment.id)).toEqual(["payment-2"]);
  });

  it("moves focus to the first revealed row instead of dropping it on <body>", async () => {
    // The button that had focus unmounts the moment the list is complete, so if nothing catches
    // the focus it lands on <body> and a keyboard user restarts from the top of the document.
    //
    // This has to run against the REAL provider, not a stubbed `loadAllStorePayments`: the bug is
    // entirely about WHEN the rows exist. `await loadAllStorePayments()` resumes in a microtask
    // while React commits the new rows later, so a focus call written in the click handler reads
    // the pre-load list and silently no-ops.
    //
    // The click is deliberately NOT wrapped in `act`. Inside an act scope React flushes its work
    // queue on the same microtask ladder the handler resumes on, so the rows happen to be in the
    // DOM by then and the broken version passes. A bare DOM click plus `waitFor` reproduces the
    // real scheduling, and is the difference between a test that fixes this and one that watches
    // it: with the focus call back in the handler this assertion reads BODY.
    listAllStorePaymentsActionMock.mockResolvedValueOnce({
      ok: true,
      payments: [
        paymentRow({ id: "payment-1" }),
        paymentRow({ id: "payment-2", note: "Second", paymentDate: new Date("2026-01-04T00:00:00.000Z") }),
      ],
    });
    renderStorePayments([paymentRow({ id: "payment-1" })], undefined, 2);

    screen.getByRole("button", { name: 'stores.redesign.detail.payments.seeAll:{"count":2}' }).click();

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("listitem")[1]));
  });

  it("catches the focus the vanishing control drops when the fetch reveals nothing", async () => {
    // The badge and the list can drift: it says 2, another session already deleted one, so
    // "see all" fetches and lands the single row that is already on screen. Nothing is revealed,
    // and because the total is now derived from the list, that same answer completes it — so the
    // button unmounts in this commit and takes the focus it was holding with it. There is no
    // revealed row to aim at; the end of the list is where the collector was headed.
    //
    // This is the defect that blocked deriving the count at all. jsdom's `.click()` does not move
    // focus, so the press has to be focused explicitly for this to be the keyboard case.
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: [paymentRow({ id: "payment-1" })] });
    renderStorePayments([paymentRow({ id: "payment-1" })], undefined, 2);

    const seeAll = screen.getByRole("button", { name: 'stores.redesign.detail.payments.seeAll:{"count":2}' });
    seeAll.focus();
    expect(document.activeElement).toBe(seeAll);
    seeAll.click();

    await waitFor(() => expect(screen.queryByText(/payments\.seeAll/)).not.toBeInTheDocument());
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await waitFor(() => expect(document.activeElement).toBe(screen.getAllByRole("listitem")[0]));
  });

  it("leaves focus alone when the press never held it, instead of scrolling a mouse user to the last row", async () => {
    // Not every browser focuses a button on a mouse press (Safari does not), so "focus is on
    // <body> after the load" is not by itself proof that anything was dropped. Answering it by
    // focusing the last row would scroll a collector who is only clicking down the page.
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: [paymentRow({ id: "payment-1" })] });
    renderStorePayments([paymentRow({ id: "payment-1" })], undefined, 2);

    // `.click()` in jsdom dispatches without focusing, which is exactly the Safari-mouse shape.
    screen.getByRole("button", { name: 'stores.redesign.detail.payments.seeAll:{"count":2}' }).click();

    await waitFor(() => expect(screen.queryByText(/payments\.seeAll/)).not.toBeInTheDocument());
    expect(document.activeElement).toBe(document.body);
  });

  it("does not label the completed list with a total smaller than the rows in it", async () => {
    // The page rendered a cap of 1 over a total of 2; between that render and this fetch another
    // session recorded a third payment. The count the page shipped with is patched by ±1 per
    // create/delete and knows nothing about that, so a card still trusting it labels three rows
    // "2" and the sr-only status reads "showing 3 of 2" — a total below the list it is the total of.
    listAllStorePaymentsActionMock.mockResolvedValueOnce({
      ok: true,
      payments: [
        paymentRow({ id: "payment-1" }),
        paymentRow({ id: "payment-2", note: "Second", paymentDate: new Date("2026-01-04T00:00:00.000Z") }),
        paymentRow({ id: "payment-3", note: "Third", paymentDate: new Date("2026-01-03T00:00:00.000Z") }),
      ],
    });
    renderStorePayments([paymentRow({ id: "payment-1" })], undefined, 2);

    await act(async () => {
      await capturedState.loadAll?.();
    });

    expect(capturedState.payments).toHaveLength(3);
    expect(screen.getByText('stores.redesign.detail.payments.loadedStatus:{"shown":3,"total":3}')).toBeInTheDocument();
  });

  it("settles a stale-HIGH total down to the rows the completed fetch actually returned", async () => {
    // The other direction, and the one that used to be left wrong on purpose: the page rendered a
    // total of 2, another session deleted one, and the fetch brings back the single row already on
    // screen. The badge stayed at 2 because lowering it unmounts the "Ver los N pagos" button in
    // the same commit the collector's focus is on it. Now that `StorePaymentsSection` catches that
    // focus, the count can say what the list says: one payment, and no control offering more.
    listAllStorePaymentsActionMock.mockResolvedValueOnce({ ok: true, payments: [paymentRow({ id: "payment-1" })] });
    renderStorePayments([paymentRow({ id: "payment-1" })], undefined, 2);

    await act(async () => {
      await capturedState.loadAll?.();
    });

    expect(capturedState.payments).toHaveLength(1);
    expect(screen.getByText('stores.redesign.detail.payments.loadedStatus:{"shown":1,"total":1}')).toBeInTheDocument();
    expect(screen.queryByText(/payments\.seeAll/)).not.toBeInTheDocument();
  });
});
