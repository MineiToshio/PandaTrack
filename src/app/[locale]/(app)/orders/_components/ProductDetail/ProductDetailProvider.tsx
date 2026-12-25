"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useToast } from "@/contexts/ToastContext";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { usePayProducts } from "@/components/modules/PayProducts";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { trackBalanceWrite } from "@/lib/orders/balanceWrites";
import type { ShownStore } from "@/lib/orders/payProductsShownStore";
import { applyProductCreditAction } from "@/app/[locale]/(app)/_actions/storePaymentActions";
import { getProductDetailAction } from "../../_actions/productDetailActions";
import { cancelOrderAction, reactivateOrderAction } from "../../_actions/productLifecycleActions";
import { saveProductNoteAction } from "../../_actions/productNoteActions";
import type { ProductDetail, ProductDetailPreview } from "../../_types/productDetail";
import { productEditHref, withoutProductDetail, withProductDetail } from "../../_utils/productListing";
import { ProductNoteSaveQueue, type ProductNoteSnapshot } from "../../_utils/productNoteSaveQueue";
import ProductDetailModal, { type ProductCancelChoice } from "./ProductDetailModal";
import type { ProductNoteFieldState } from "./ProductNoteField";

/**
 * A change the modal is about to make, announced BEFORE the server answers so the list behind the
 * closing modal can show it. A listener returns its own rollback, which runs if the write fails.
 */
export type ProductOptimisticChange =
  { type: "remove"; productId: string } | { type: "pay"; productId: string; amountMinor: number };

type Listener = (change: ProductOptimisticChange) => (() => void) | void;

/**
 * What the list behind knows about paying the store of a product, or `null` when it is not enough.
 * The product comes along because the modal read it after the list.
 */
type PaySeedReader = (product: ProductDetail) => ShownStore | null;

type ProductDetailContextValue = {
  openProduct: (preview: ProductDetailPreview) => void;
  subscribe: (listener: Listener) => () => void;
  providePaySeed: (read: PaySeedReader) => () => void;
};

const ProductDetailContext = createContext<ProductDetailContextValue | null>(null);

/** Opens the product modal. Outside a provider it is a no-op, so a row renders anywhere. */
export function useOpenProductDetail() {
  return useContext(ProductDetailContext)?.openProduct ?? null;
}

/** Lets the list apply the modal's optimistic changes to its own state. */
export function useProductOptimisticChanges(listener: Listener) {
  const context = useContext(ProductDetailContext);
  const latest = useRef(listener);
  useEffect(() => {
    latest.current = listener;
  });
  useEffect(() => context?.subscribe((change) => latest.current(change)), [context]);
}

/** Lets a payment started from the modal open with what the list behind already shows. */
export function useProvidePaySeed(read: PaySeedReader) {
  const context = useContext(ProductDetailContext);
  const latest = useRef(read);
  useEffect(() => {
    latest.current = read;
  });
  useEffect(() => context?.providePaySeed((product) => latest.current(product)), [context]);
}

type Status = "loading" | "ready" | "error" | "notFound";

type ProductDetailProviderProps = {
  children: ReactNode;
  /** `?product=` of the current URL: the modal opens on it when the page loads. */
  initialProductId: string | null;
  locale: string;
  today: Date;
};

/**
 * Owns the Orders product modal: which product is open, its data, the URL that names it, and the
 * three writes it can start (cancel, reopen, use unassigned money). Every write closes the modal first
 * and patches the list optimistically through {@link useProductOptimisticChanges}; a refusal rolls
 * the patch back and explains itself in a toast. A payment is not one of them: the modal closes and
 * the payment screen takes over.
 */
export default function ProductDetailProvider({
  children,
  initialProductId,
  locale,
  today,
}: ProductDetailProviderProps) {
  const t = useTranslations("orders.products");
  const router = useRouter();
  const { addToast } = useToast();
  const { announceProgression } = useProgressionFeedback();
  const { openPayment, isPaymentOpen, revision } = usePayProducts();
  const listeners = useRef(new Set<Listener>());
  const readPaySeed = useRef<PaySeedReader | null>(null);
  const [preview, setPreview] = useState<ProductDetailPreview | null>(() =>
    initialProductId ? { id: initialProductId, name: "" } : null,
  );
  const [isOpen, setIsOpen] = useState(Boolean(initialProductId));
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [reloadKey, setReloadKey] = useState(0);
  const openId = preview?.id ?? null;
  // One save queue per product, kept across modal modes, closes and reopens so no save is lost
  // or answered out of order. Only the open product's queue drives the field.
  const noteQueues = useRef(new Map<string, ProductNoteSaveQueue>());
  const noteOpenId = useRef<string | null>(initialProductId);
  const [noteSnapshot, setNoteSnapshot] = useState<ProductNoteSnapshot | null>(null);
  const handleNoteFailure = useRef(() => {});
  useEffect(() => {
    handleNoteFailure.current = () => addToast(t("detail.noteSaveError"), { variant: "error" });
  });

  const getNoteQueue = useCallback((productId: string, storedNote: string | null) => {
    const existing = noteQueues.current.get(productId);
    if (existing) {
      // A queue with nothing pending adopts the freshly loaded note; a busy one keeps its draft.
      if (existing.isSettled()) existing.reset(storedNote);
      return existing;
    }
    const queue = new ProductNoteSaveQueue({
      initial: storedNote,
      save: async (note) => (await saveProductNoteAction(productId, note)).ok,
      onChange: (snapshot) => {
        if (noteOpenId.current === productId) setNoteSnapshot(snapshot);
      },
      onFailure: () => handleNoteFailure.current(),
    });
    noteQueues.current.set(productId, queue);
    return queue;
  }, []);

  // Leaving the page sends whatever is still waiting on its typing pause.
  useEffect(() => {
    const queues = noteQueues.current;
    return () => queues.forEach((queue) => queue.flush());
  }, []);

  useEffect(() => {
    if (!openId || !isOpen) return;
    let active = true;
    getProductDetailAction(openId)
      .then((result) => {
        if (!active) return;
        if (result.ok) {
          setNoteSnapshot(getNoteQueue(result.product.id, result.product.note).snapshot());
          setProduct(result.product);
          setStatus("ready");
        } else {
          setProduct(null);
          setStatus(result.error === "not_found" || result.error === "validation" ? "notFound" : "error");
        }
      })
      .catch(() => {
        if (active) setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [openId, isOpen, reloadKey, revision, getNoteQueue]);

  const replaceUrl = useCallback((next: (href: string) => string) => {
    const current = `${window.location.pathname}${window.location.search}`;
    const target = next(current);
    if (target !== current) window.history.replaceState(window.history.state, "", target);
  }, []);

  const openProduct = useCallback(
    (next: ProductDetailPreview) => {
      noteOpenId.current = next.id;
      setNoteSnapshot(null);
      setPreview(next);
      setProduct(null);
      setStatus("loading");
      setIsOpen(true);
      replaceUrl((href) => withProductDetail(href, next.id));
    },
    [replaceUrl],
  );

  const handleClose = useCallback(() => {
    if (noteOpenId.current) noteQueues.current.get(noteOpenId.current)?.flush();
    setIsOpen(false);
    replaceUrl(withoutProductDetail);
  }, [replaceUrl]);

  // One screen at a time: the payment also opens by itself, to take a payment back from its notice.
  if (isPaymentOpen && isOpen) setIsOpen(false);
  useEffect(() => {
    if (!isPaymentOpen) return;
    if (noteOpenId.current) noteQueues.current.get(noteOpenId.current)?.flush();
    replaceUrl(withoutProductDetail);
  }, [isPaymentOpen, replaceUrl]);

  const subscribe = useCallback((listener: Listener) => {
    listeners.current.add(listener);
    return () => {
      listeners.current.delete(listener);
    };
  }, []);

  const providePaySeed = useCallback((read: PaySeedReader) => {
    readPaySeed.current = read;
    return () => {
      if (readPaySeed.current === read) readPaySeed.current = null;
    };
  }, []);

  const applyOptimistic = useCallback((change: ProductOptimisticChange) => {
    const rollbacks = [...listeners.current].map((listener) => listener(change)).filter(Boolean) as Array<() => void>;
    return () => rollbacks.forEach((rollback) => rollback());
  }, []);

  /** Close first, patch the list, then write. The modal is gone before the server answers. */
  const runWrite = useCallback(
    (change: ProductOptimisticChange, write: () => Promise<{ ok: boolean; message?: string; success: string }>) => {
      handleClose();
      const rollback = applyOptimistic(change);
      write()
        .then((result) => {
          if (!result.ok) {
            rollback();
            addToast(result.message ?? t("error"), { variant: "error" });
            return;
          }
          addToast(result.success, { variant: "success" });
          router.refresh();
        })
        .catch(() => {
          rollback();
          addToast(t("error"), { variant: "error" });
        });
    },
    [addToast, applyOptimistic, handleClose, router, t],
  );

  function handleEdit(target: ProductDetail) {
    const listHref = withoutProductDetail(`${window.location.pathname}${window.location.search}`);
    router.push(productEditHref(locale, target.id, withProductDetail(listHref, target.id)));
  }

  function handleCancel(target: ProductDetail, input: { reason: string; choice: ProductCancelChoice }) {
    runWrite({ type: "remove", productId: target.id }, async () => {
      const result = await trackBalanceWrite(
        cancelOrderAction(target.id, input.reason || null, input.choice, target.paid),
      );
      return result.ok
        ? { ok: true, success: t("cancelledSuccess") }
        : {
            ok: false,
            success: "",
            message: result.error === "PAYMENT_CONFIRMATION_REQUIRED" ? t("amountChanged") : t("error"),
          };
    });
  }

  function handleReopen(target: ProductDetail) {
    runWrite({ type: "remove", productId: target.id }, async () => {
      const result = await trackBalanceWrite(reactivateOrderAction(target.id));
      return { ok: result.ok, success: t("reopened") };
    });
  }

  function handleRegisterPayment(target: ProductDetail) {
    handleClose();
    openPayment({
      storeId: target.store.id,
      storeName: target.store.name,
      source: "product",
      products: [{ id: target.id, name: target.name }],
      seed: readPaySeed.current?.(target),
    });
  }

  function handleUseUnassigned(target: ProductDetail, amountMinor: number) {
    runWrite({ type: "pay", productId: target.id, amountMinor }, async () => {
      const result = await trackBalanceWrite(
        applyProductCreditAction({
          storeId: target.store.id,
          productId: target.id,
          currencyCode: target.currencyCode,
          amount: amountMinor,
        }),
      );
      if (!result.ok) return { ok: false, success: "", message: t("detail.useUnassignedError") };
      announceProgression(result.progression);
      return {
        ok: true,
        success: t("detail.useUnassignedDone", {
          amount: formatAmountSymbolOnly(amountMinor, target.currencyCode, locale),
        }),
      };
    });
  }

  // The snapshot exists only once the product's queue does; the handlers look it up when called.
  const noteProductId = product?.id ?? null;
  const noteField: ProductNoteFieldState | null =
    noteProductId && noteSnapshot
      ? {
          value: noteSnapshot.draft,
          status: noteSnapshot.status,
          onChange: (next) => noteQueues.current.get(noteProductId)?.edit(next),
          onBlur: () => noteQueues.current.get(noteProductId)?.flush(),
        }
      : null;

  const value = useMemo(() => ({ openProduct, subscribe, providePaySeed }), [openProduct, subscribe, providePaySeed]);

  return (
    <ProductDetailContext.Provider value={value}>
      {children}
      {preview && (
        <ProductDetailModal
          isOpen={isOpen}
          onClose={handleClose}
          preview={preview.name ? preview : null}
          product={product}
          status={status}
          onRetry={() => {
            setStatus("loading");
            setReloadKey((key) => key + 1);
          }}
          locale={locale}
          today={today}
          onEdit={handleEdit}
          onCancel={handleCancel}
          onReopen={handleReopen}
          onRegisterPayment={handleRegisterPayment}
          onUseUnassigned={handleUseUnassigned}
          note={noteField}
        />
      )}
    </ProductDetailContext.Provider>
  );
}
