"use client";

import * as Sentry from "@sentry/nextjs";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import posthog from "posthog-js";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  payProductsAction,
  resolvePaymentAttemptAction,
  undoPaymentAction,
} from "@/app/[locale]/(app)/_actions/productPaymentActions";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { ENTITY_DELETE_UNDO_DURATION_MS, useToast } from "@/contexts/ToastContext";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatAmountWithSymbol } from "@/lib/currency";
import { balanceWrites } from "@/lib/orders/balanceWrites";
import { readPayableProducts } from "@/lib/orders/payableProductsRequest";
import PayProductsModal from "./PayProductsModal";
import { createPayProductsController, type OpenPaymentRequest } from "./payProductsController";
import { createMoneyFormatter, keepTogether } from "./payProductsFormat";

type PayProductsContextValue = {
  /** Opens the payment of one store. Ignored while a payment is already on screen. */
  openPayment: (request: OpenPaymentRequest) => void;
  /** For a surface underneath that has to step aside, such as another modal. */
  isPaymentOpen: boolean;
  /** Grows with every payment saved or undone, for data a page refresh does not reach. */
  revision: number;
};

const PayProductsContext = createContext<PayProductsContextValue | null>(null);

export function usePayProducts(): PayProductsContextValue {
  const context = useContext(PayProductsContext);
  if (!context) throw new Error("usePayProducts must be used inside PayProductsProvider");
  return context;
}

/**
 * Owns the payment screen for the whole signed-in area, so it opens on top of any page and an answer
 * that arrives late still finds someone to announce it.
 */
export function PayProductsProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const t = useTranslations("payProducts");
  const locale = useLocale();
  const router = useRouter();
  const { addToast } = useToast();
  const { announceProgression } = useProgressionFeedback();
  const openerRef = useRef<HTMLElement | null>(null);
  const [revision, setRevision] = useState(0);

  // One controller for the provider's whole life. The effects are handed to it again on every render,
  // so a new translator or router never restarts a payment.
  const [controller] = useState(() =>
    createPayProductsController(
      {
        read: readPayableProducts,
        pay: payProductsAction,
        resolve: resolvePaymentAttemptAction,
        undo: undoPaymentAction,
      },
      userId,
      balanceWrites,
    ),
  );
  const isPaymentOpen = useSyncExternalStore(
    controller.subscribe,
    () => controller.getState().isOpen,
    () => false,
  );
  const hasScreen = useSyncExternalStore(
    controller.subscribe,
    () => controller.getState().screen !== null,
    () => false,
  );

  useLayoutEffect(() => {
    const refresh = () => {
      setRevision((current) => current + 1);
      router.refresh();
    };
    controller.setEffects({
      onRecorded: (payment, { fromScreen }) => {
        const { receipt, store, storeName, progression } = payment;
        // Without the store nobody can tell whether it holds other currencies, so the code is kept.
        const formatMoney = store
          ? createMoneyFormatter(store, locale)
          : (minor: number, code: string) => keepTogether(formatAmountWithSymbol(minor, code, locale));
        const paid = {
          amount: formatMoney(receipt.totalMinor, receipt.currencyCode),
          count: receipt.lines.length,
        };
        addToast(storeName ? t("toast", { ...paid, store: storeName }) : t("toastEarlier", paid), {
          duration: ENTITY_DELETE_UNDO_DURATION_MS,
          action: { label: t("undo"), onClick: () => void controller.undo(payment) },
          focusAction: fromScreen,
        });
        announceProgression(progression);
        refresh();
      },
      onNotSaved: (attempt) =>
        addToast(attempt.storeName ? t("notSavedToast", { store: attempt.storeName }) : t("earlierNotSaved"), {
          variant: "error",
          duration: ENTITY_DELETE_UNDO_DURATION_MS,
          action: { label: t("reopen"), onClick: () => controller.reopen(attempt) },
        }),
      onUndone: () => addToast(t("undone"), { variant: "neutral" }),
      onUndoFailed: (error, payment) => {
        const isUnknown = error.kind === "undo";
        const message = isUnknown
          ? t("undoFailed")
          : error.kind === "undoChanged"
            ? error.name
              ? t("undoChanged", { name: error.name })
              : t("undoChangedSome")
            : t(error.kind === "signedOut" ? "sessionEnded" : "undoMissing");
        addToast(message, {
          variant: "error",
          duration: ENTITY_DELETE_UNDO_DURATION_MS,
          action: isUnknown ? { label: t("retry"), onClick: () => void controller.undo(payment) } : undefined,
        });
      },
      onConflict: (storeId, count) =>
        posthog.capture(POSTHOG_EVENTS.STORE.PAYMENT_CONFLICT_SHOWN, { store_id: storeId, conflicts_count: count }),
      navigate: (href) => router.push(href),
      refresh,
      report: (error, operation) =>
        Sentry.captureException(error, { tags: { feature: "product_payment", action: operation } }),
    });
  });

  useEffect(() => {
    controller.resume();
    return controller.dispose;
  }, [controller]);

  // The sheet does not give the focus back by itself. A notice that asks for it runs a frame later,
  // so it still wins.
  useEffect(() => {
    if (!isPaymentOpen) return;
    return () => {
      // Kept after closing: undoing brings the screen back, and closing it leads to the same place.
      const opener = openerRef.current;
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, [isPaymentOpen]);

  const value = useMemo<PayProductsContextValue>(
    () => ({
      isPaymentOpen,
      revision,
      openPayment: (request) => {
        if (controller.getState().isOpen) return;
        openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        posthog.capture(POSTHOG_EVENTS.STORE.PAYMENT_SHEET_OPENED, {
          store_id: request.storeId,
          source: request.source,
        });
        controller.open(request);
      },
    }),
    [controller, isPaymentOpen, revision],
  );

  return (
    <PayProductsContext.Provider value={value}>
      {children}
      {hasScreen && <PayProductsModal controller={controller} />}
    </PayProductsContext.Provider>
  );
}
