"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  deleteStorePaymentAction,
  listAllStorePaymentsAction,
} from "@/app/[locale]/(app)/_actions/storePaymentActions";
import type { StoreDebtRow, StorePaymentListRow } from "@/lib/data/orders/storePaymentQueries";
import { trackBalanceWrite } from "@/lib/orders/balanceWrites";
import { sumActiveAllocationMinor, sumLostAllocationMinor } from "@/lib/orders/storePaymentPresentation";

type StorePaymentStateContextValue = {
  storeDebtByCurrency: StoreDebtRow[];
  storePayments: StorePaymentListRow[];
  storePaymentsTotalCount: number;
  deleteStorePayment: (paymentId: string) => Promise<{ ok: boolean; error?: string }>;
  loadAllStorePayments: () => Promise<void>;
  isLoadingAllStorePayments: boolean;
  hasLoadAllStorePaymentsError: boolean;
};

function insertPaymentSortedByDateDesc(
  list: StorePaymentListRow[],
  payment: StorePaymentListRow,
): StorePaymentListRow[] {
  const index = list.findIndex((existing) => existing.paymentDate.getTime() <= payment.paymentDate.getTime());
  if (index === -1) return [...list, payment];
  return [...list.slice(0, index), payment, ...list.slice(index)];
}

const StorePaymentStateContext = createContext<StorePaymentStateContextValue | null>(null);

/** Reads the store detail's live debt figure and the sheet opener. Throws outside {@link StorePaymentStateProvider}. */
export function useStorePaymentState(): StorePaymentStateContextValue {
  const value = useContext(StorePaymentStateContext);
  if (!value) {
    throw new Error("useStorePaymentState must be used within a StorePaymentStateProvider");
  }
  return value;
}

type StorePaymentStateProviderProps = {
  storeId: string;
  storeDebtByCurrency: StoreDebtRow[];
  storePayments: StorePaymentListRow[];
  storePaymentsTotalCount: number;
  children: ReactNode;
};

export default function StorePaymentStateProvider({
  storeId,
  storeDebtByCurrency,
  storePayments,
  storePaymentsTotalCount,
  children,
}: StorePaymentStateProviderProps) {
  const [debts, setDebts] = useState<StoreDebtRow[]>(storeDebtByCurrency);
  const [payments, setPayments] = useState<StorePaymentListRow[]>(storePayments);
  const [paymentsTotalCount, setPaymentsTotalCount] = useState(storePaymentsTotalCount);
  const [isLoadingAll, setIsLoadingAll] = useState(false);
  const [hasLoadAllError, setHasLoadAllError] = useState(false);
  // Sticky once "load all" has answered: from that point the rows on screen are every payment to
  // this store, so the total is counted from them rather than tracked alongside them.
  const [hasLoadedAll, setHasLoadedAll] = useState(false);
  // Payments the collector has removed on screen. A "load all" answer computed before the delete
  // landed still contains them, and merging it back would resurrect a row the user watched
  // disappear. Ids are removed from this set only when the delete FAILS and the row comes back:
  // the two answers can arrive in either order, so "the delete has resolved" is not the same as
  // "no stale list answer is still on its way".
  const deletesInFlight = useRef<Set<string>>(new Set());
  /** The newest read of the whole list. An older answer, or one from before a refresh, is dropped. */
  const latestListRead = useRef(0);
  /** Deletes the server has not answered yet. */
  const [unansweredDeletes, setUnansweredDeletes] = useState(0);

  const readWholeList = useCallback(async () => {
    const read = ++latestListRead.current;
    const result = await listAllStorePaymentsAction(storeId).catch(() => ({
      ok: false as const,
      error: "server_error" as const,
    }));
    return { isLatest: read === latestListRead.current, rows: result.ok ? result.payments : null };
  }, [storeId]);

  const showWholeList = useCallback((rows: StorePaymentListRow[]) => {
    setIsLoadingAll(false);
    // From here on the list IS the total, so the `value` memo stops trusting `paymentsTotalCount`
    // and reads the rows instead (see below). The action returns rows and no count, and it does not
    // need to: a complete answer counts itself.
    //
    // This used to be left as a deliberate OVERCOUNT — the page rendered "25", another session
    // deleted six, the fetch brought 19, and the badge stayed at 25 — because lowering it takes
    // the "Ver los N pagos" control off screen (`hasHiddenPayments` goes false) in the very commit
    // the collector's focus is sitting on it. That is now safe: `StorePaymentsSection` catches the
    // focus the unmounting button drops and puts it on the last row.
    setHasLoadedAll(true);
    // Ignore payments an overlapping deletion already removed from the screen.
    setPayments(rows.filter((payment) => !deletesInFlight.current.has(payment.id)));
  }, []);

  const loadAllStorePayments = useCallback(async () => {
    setIsLoadingAll(true);
    setHasLoadAllError(false);
    const { isLatest, rows } = await readWholeList();
    if (!isLatest) return;
    if (rows) return showWholeList(rows);
    setIsLoadingAll(false);
    setHasLoadAllError(true);
  }, [readWholeList, showWholeList]);

  // A payment recorded or undone on top of this page refreshes it, and the new figures have to
  // replace the copies above. They wait while a delete has no answer: they may still count that
  // payment, and a failed delete rolls back by the same amounts it took off.
  const serverSignature = useMemo(
    () => JSON.stringify([storeDebtByCurrency, storePayments, storePaymentsTotalCount]),
    [storeDebtByCurrency, storePayments, storePaymentsTotalCount],
  );
  const lastServerSignature = useRef(serverSignature);
  useEffect(() => {
    if (unansweredDeletes > 0 || serverSignature === lastServerSignature.current) return;
    lastServerSignature.current = serverSignature;
    setDebts(storeDebtByCurrency);
    const showServerPage = () => {
      latestListRead.current += 1;
      setIsLoadingAll(false);
      setPayments(storePayments.filter((payment) => !deletesInFlight.current.has(payment.id)));
      setPaymentsTotalCount(storePaymentsTotalCount);
      setHasLoadedAll(false);
    };
    const isWholeListOpen = hasLoadedAll || isLoadingAll;
    if (!isWholeListOpen || storePayments.length >= storePaymentsTotalCount) {
      showServerPage();
      return;
    }
    // The page only sends its first rows: read the whole list again rather than folding them in.
    void readWholeList().then(({ isLatest, rows }) => {
      if (!isLatest) return;
      if (rows) showWholeList(rows);
      else showServerPage();
    });
  }, [
    serverSignature,
    unansweredDeletes,
    hasLoadedAll,
    isLoadingAll,
    readWholeList,
    showWholeList,
    storeDebtByCurrency,
    storePayments,
    storePaymentsTotalCount,
  ]);

  const patchDebtByCurrency = useCallback(
    (
      currencyCode: string,
      {
        paidDelta,
        lostDelta,
        activePaidDelta,
        receivedPaidDelta,
        unassignedDelta,
      }: {
        paidDelta: number;
        lostDelta: number;
        activePaidDelta: number;
        receivedPaidDelta: number;
        unassignedDelta: number;
      },
    ) => {
      setDebts((prev) =>
        prev.map((debt) =>
          debt.currencyCode === currencyCode
            ? {
                ...debt,
                debtMinor: debt.debtMinor - paidDelta,
                paidMinor: debt.paidMinor + paidDelta,
                lostMinor: debt.lostMinor + lostDelta,
                activePaidMinor: debt.activePaidMinor + activePaidDelta,
                openOrderDebtMinor: debt.openOrderDebtMinor - activePaidDelta,
                unrecordedPaymentsMinor: debt.unrecordedPaymentsMinor - receivedPaidDelta,
                unassignedMinor: debt.unassignedMinor + unassignedDelta,
              }
            : debt,
        ),
      );
    },
    [],
  );

  const handleDeleteStorePayment = useCallback(
    async (paymentId: string): Promise<{ ok: boolean; error?: string }> => {
      const target = payments.find((payment) => payment.id === paymentId);
      if (!target) return { ok: false, error: "NOT_FOUND" };

      // Only the part of this payment that is not already written off against a cancelled order
      // will move the bar. For a payment entirely sunk in one, this is zero and the bar correctly
      // does not budge — but the sunk part still leaves the store, so it comes off `lostMinor`.
      const lostMinor = sumLostAllocationMinor(target.allocations);
      const effectiveMinor = target.amount - lostMinor;
      // Only the lines pointing at orders still in flight come back off the bar. A payment that
      // settled a delivered order lowers the store's debt when it is removed and leaves the bar
      // exactly where it was, which is correct: that order is not in the bar's denominator either.
      const activeMinor = sumActiveAllocationMinor(target.allocations);
      // The rest of what is assigned went to products already received, which owe it again.
      const receivedMinor = target.allocatedTotal - lostMinor - activeMinor;
      // What this payment's own removal gives back to the unassigned pool: `allocatedTotal − amount`.
      // Equivalent to `-(effectiveMinor − nonCancelledAllocatedMinor)` (the payment's own live
      // remainder leaving with it), collapsed algebraically: `lostMinor` cancels out because it is
      // both subtracted from `effectiveMinor` and part of `allocatedTotal`. A payment that is fully
      // declared against non-cancelled orders (`allocatedTotal === amount`, the common case) leaves
      // the pool untouched, exactly as it should: it was never contributing anything unassigned.
      const unassignedDelta = target.allocatedTotal - target.amount;

      deletesInFlight.current.add(paymentId);
      setUnansweredDeletes((count) => count + 1);
      setPayments((prev) => prev.filter((payment) => payment.id !== paymentId));
      setPaymentsTotalCount((prev) => Math.max(0, prev - 1));
      patchDebtByCurrency(target.currencyCode, {
        paidDelta: -effectiveMinor,
        lostDelta: -lostMinor,
        activePaidDelta: -activeMinor,
        receivedPaidDelta: -receivedMinor,
        unassignedDelta,
      });

      // Same reasoning as the create path: a rejected promise is not an answer, so it rolls back
      // exactly like a refusal instead of propagating and stranding the optimistic removal.
      let result: { ok: boolean; error?: string };
      try {
        result = await trackBalanceWrite(deleteStorePaymentAction(paymentId));
      } catch {
        result = { ok: false, error: "server_error" };
      }
      setUnansweredDeletes((count) => count - 1);
      if (!result.ok) {
        // Cleared ONLY here. On success the id must stay in the set: a "load all" answer computed
        // before the delete committed still lists this row, and if it lands after the delete has
        // answered, a cleared set lets the merge put the row the collector watched disappear back
        // on screen. A successfully deleted id never comes back from the server, so holding it
        // costs nothing.
        deletesInFlight.current.delete(paymentId);
        setPayments((prev) =>
          // Not merely defensive: the line above has just cleared the id, and a "load all" merge
          // QUEUED before that clear still runs its updater afterwards, reading `deletesInFlight`
          // at update time and letting the row through. So by the time this updater runs the row
          // may already be back, and inserting it again would render it twice under one React key.
          prev.some((payment) => payment.id === paymentId) ? prev : insertPaymentSortedByDateDesc(prev, target),
        );
        // Unconditional on purpose, and NOT a mismatch with the guard above: it mirrors this same
        // invocation's own unconditional decrement. In the interleaving where the guard declines,
        // the row is back because a merge restored it while the count was still short by this
        // delete, so the increment is exactly what squares them again.
        setPaymentsTotalCount((prev) => prev + 1);
        patchDebtByCurrency(target.currencyCode, {
          paidDelta: effectiveMinor,
          lostDelta: lostMinor,
          activePaidDelta: activeMinor,
          receivedPaidDelta: receivedMinor,
          unassignedDelta: -unassignedDelta,
        });
        return result;
      }
      return { ok: true };
    },
    [patchDebtByCurrency, payments],
  );

  const value = useMemo<StorePaymentStateContextValue>(
    () => ({
      storeDebtByCurrency: debts,
      storePayments: payments,
      // Two sources, and which one is authoritative depends on whether the list is complete.
      //
      // Before "load all" the list is a capped page, so it cannot count itself and the server's
      // total is the only figure there is; it is kept in step by the ±1 a create or a delete
      // applies to both. Once "load all" has answered, the rows ARE every payment to this store,
      // and any drift the page shipped with (another session added three, deleted six) is settled
      // by counting them. Deriving it is what stops the two writers disagreeing in either
      // direction: the badge reading 25 over 19 rows, or the sr-only status reading
      // "showing 28 of 25".
      storePaymentsTotalCount: hasLoadedAll ? payments.length : paymentsTotalCount,
      deleteStorePayment: handleDeleteStorePayment,
      loadAllStorePayments,
      isLoadingAllStorePayments: isLoadingAll,
      hasLoadAllStorePaymentsError: hasLoadAllError,
    }),
    [
      debts,
      payments,
      paymentsTotalCount,
      hasLoadedAll,
      handleDeleteStorePayment,
      loadAllStorePayments,
      isLoadingAll,
      hasLoadAllError,
    ],
  );

  return <StorePaymentStateContext.Provider value={value}>{children}</StorePaymentStateContext.Provider>;
}
