"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PackageCheck } from "lucide-react";
import { useTranslations } from "next-intl";
import Checkbox from "@/components/core/Checkbox";
import DatePickerInput from "@/components/core/DatePickerInput";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import Modal from "@/components/modules/Modal/Modal";
import { formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import { toDomainDate } from "@/lib/domainDate";
import { cn } from "@/lib/styles";
import {
  getSettlementContextAction,
  type SettlementOrderContext,
} from "@/app/[locale]/(app)/_actions/settlementActions";
import type { QuickArrivalSubmitInput } from "./useQuickArrival";

export type QuickArrivalItem = {
  /** The product being received. */
  id: string;
  name: string;
  /** Units bought of this product. */
  quantity: number;
  /** @deprecated A product is its own order, so `id` already says it. */
  orderId?: string;
};

export type QuickArrivalModalProps = {
  isOpen: boolean;
  onClose: () => void;
  /** Dialog subtitle, composed by the caller because the scope differs (one product, or a store). */
  subtitle: string;
  /** The products the collector already chose, all of them still eligible. Never empty when open. */
  items: QuickArrivalItem[];
  locale: string;
  /** @deprecated The server decides the currency of an arrival. */
  baseCurrencyCode?: string | null;
  /** Set when the dialog was opened from one product, not from a store's selection. */
  orderId?: string;
  /** @deprecated The dialog no longer names the store. */
  storeName?: string;
  /** Dismiss while submitting and reopen if the amount needs another review. */
  onSubmit: (input: QuickArrivalSubmitInput) => void | Promise<"STALE_PREVIEW" | void>;
};

function startOfToday(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** Collapses a quick run of date changes into one preview request. */
const SETTLEMENT_CONTEXT_DEBOUNCE_MS = 300;

/** Shows at the bottom edge while there are more products below, and leaves at the end of the list. */
const LIST_SCROLL_SHADOW = {
  backgroundImage:
    "linear-gradient(var(--surface-elevated), var(--surface-elevated)), linear-gradient(transparent, color-mix(in oklab, var(--text-primary) 16%, transparent))",
  backgroundRepeat: "no-repeat",
  backgroundPosition: "bottom",
  backgroundSize: "100% 18px, 100% 10px",
  backgroundAttachment: "local, scroll",
} as const;

/** An amount or a date must not be split between two lines. */
const keepTogether = (text: string) => text.replace(/ /g, "\u00a0");

/** One total per currency: amounts in different currencies are never added up. */
function formatPaymentTotals(contexts: SettlementOrderContext[], locale: string): string {
  const totals = new Map<string, number>();
  for (const { plan, currencyCode } of contexts) {
    if (plan.kind === "computedFull") totals.set(currencyCode, (totals.get(currencyCode) ?? 0) + plan.amountMinor);
  }
  const format = totals.size > 1 ? formatAmountWithSymbol : formatAmountSymbolOnly;
  const labels = [...totals].map(([currencyCode, amount]) => keepTogether(format(amount, currencyCode, locale)));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(labels);
}

/**
 * "Ya me llegó": logs products that are already in the collector's hands, and the payment of what
 * was still owed on them, in one step.
 *
 * The products come chosen from the screen that opens it, so they are listed for confirmation and
 * not picked again. Nothing is asked about shipping: neither its cost nor its dispatch date is known
 * once the box is here, and both can be completed later by correcting the arrival.
 */
export default function QuickArrivalModal({
  isOpen,
  onClose,
  subtitle,
  items,
  locale,
  orderId,
  onSubmit,
}: QuickArrivalModalProps) {
  const t = useTranslations("quickArrival");

  const [receivedDate, setReceivedDate] = useState<Date | null>(startOfToday);
  const [isReceivedDateMissing, setIsReceivedDateMissing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [previewRefreshCount, setPreviewRefreshCount] = useState(0);
  const isVisible = isOpen && !isSubmitting;

  // `null` while the preview has not arrived; an empty list means there is nothing left to pay.
  const [settlementContexts, setSettlementContexts] = useState<SettlementOrderContext[] | null>(null);
  const needsFreshPreview = previewRefreshCount > 0 && !settlementContexts?.length;
  const [isLoadingSettlement, setIsLoadingSettlement] = useState(false);
  // Null until the collector touches the checkbox. Kept apart from the preview's own proposal, so
  // re-reading the amounts (another date, a stale preview) can never undo what they chose.
  const [settleChoice, setSettleChoice] = useState<boolean | null>(null);
  // Null while the payment follows the arrival date, which is what is proposed until it is changed.
  const [paymentDateChoice, setPaymentDateChoice] = useState<Date | null>(null);
  const [isPaymentDateOpen, setIsPaymentDateOpen] = useState(false);
  const paymentDateFieldRef = useRef<HTMLDivElement>(null);
  const paymentDate = paymentDateChoice ?? receivedDate;

  // Keyed by its text: a launcher may hand over a new array with the same products on every render.
  const productKey = items.map((item) => item.id).join(",");
  const productIds = useMemo(() => productKey.split(",").filter(Boolean), [productKey]);

  useEffect(() => {
    if (!isVisible || !receivedDate || productIds.length === 0) return;
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- intentional fetch-on-open, not a render-driven sync
    setIsLoadingSettlement(true);
    const timer = setTimeout(() => {
      void getSettlementContextAction({
        receivedDate: toDomainDate(receivedDate),
        orders: productIds.map((id) => ({ orderId: id, deliveredItemIds: [id] })),
      }).then(
        (result) => {
          if (cancelled) return;
          setIsLoadingSettlement(false);
          setSettlementContexts(result.ok ? result.contexts : []);
        },
        () => {
          // A rejected promise is no answer at all: same fallback as a refusal, so the loading line
          // clears. The SECOND argument of `then`, never a chained `catch`, which would also swallow
          // whatever the success handler above throws.
          if (cancelled) return;
          setIsLoadingSettlement(false);
          setSettlementContexts([]);
        },
      );
    }, SETTLEMENT_CONTEXT_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isVisible, productIds, receivedDate, previewRefreshCount]);

  useEffect(() => {
    if (isPaymentDateOpen) paymentDateFieldRef.current?.querySelector<HTMLElement>("button, input")?.focus();
  }, [isPaymentDateOpen]);

  const payableContexts = useMemo(
    () => (settlementContexts ?? []).filter((context) => context.plan.kind !== "nothingToSettle"),
    [settlementContexts],
  );
  const showSettlementBlock = payableContexts.length > 0;
  const settleRemainder = settleChoice ?? payableContexts.every((context) => context.defaultChecked);

  /** Every dismissal path funnels here so the next open always starts clean. */
  const handleClose = useCallback(() => {
    setReceivedDate(startOfToday());
    setIsReceivedDateMissing(false);
    setSettlementContexts(null);
    setPreviewRefreshCount(0);
    setSettleChoice(null);
    setPaymentDateChoice(null);
    setIsPaymentDateOpen(false);
    onClose();
  }, [onClose]);

  const handleConfirm = () => {
    if (!receivedDate) {
      setIsReceivedDateMissing(true);
      return;
    }
    if (isLoadingSettlement || needsFreshPreview) return;

    const isPaying = showSettlementBlock && settleRemainder;
    const submission = onSubmit({
      productIds,
      receivedDate: toDomainDate(receivedDate),
      settleRemainder: isPaying,
      settlementDate: isPaying && paymentDate ? toDomainDate(paymentDate) : undefined,
      settlementIntents: settlementContexts?.map(({ orderId, previewVersion, plan }) => ({
        orderId,
        previewVersion,
        branchHint: isPaying && plan.kind === "computedFull" ? ("full" as const) : ("not_settled" as const),
      })),
    });
    if (!submission) {
      handleClose();
      return;
    }
    setIsSubmitting(true);
    void submission.then(
      (result) => {
        if (result === "STALE_PREVIEW") {
          setSettlementContexts(null);
          setPreviewRefreshCount((count) => count + 1);
        } else {
          handleClose();
        }
        setIsSubmitting(false);
      },
      () => {
        handleClose();
        setIsSubmitting(false);
      },
    );
  };

  const paymentDateLabel = paymentDate
    ? keepTogether(paymentDate.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" }))
    : "";
  const paymentSentence = {
    amount: formatPaymentTotals(payableContexts, locale),
    strong: (chunks: ReactNode) => (
      <strong className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
        {chunks}
      </strong>
    ),
  };

  return (
    <Modal
      isOpen={isVisible}
      onClose={handleClose}
      title={t("title")}
      subtitle={subtitle}
      icon={<PackageCheck />}
      tone="success"
      size="md"
      primaryAction={{
        // A store's selection always declares how many products it is about to log.
        label: orderId && items.length === 1 ? t("confirm") : t("confirmCount", { count: items.length }),
        onClick: handleConfirm,
        disabled: needsFreshPreview || isLoadingSettlement,
        variant: "success",
      }}
      secondaryAction={{ label: t("cancel"), onClick: handleClose }}
    >
      <div className="space-y-4">
        {previewRefreshCount > 0 && <FieldErrorMsg>{t("error.STALE_PREVIEW")}</FieldErrorMsg>}
        {needsFreshPreview && !isLoadingSettlement && settlementContexts?.length === 0 && (
          <FieldErrorMsg>{t("error.server_error")}</FieldErrorMsg>
        )}

        <section aria-labelledby="quick-arrival-items" className="space-y-1.5">
          <h3
            id="quick-arrival-items"
            className="text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]"
          >
            {t("itemsLabel")}
          </h3>
          {/* On a phone the list gives up height so the amount to pay is seen without scrolling. */}
          <ul
            role="list"
            style={LIST_SCROLL_SHADOW}
            className="max-h-[clamp(57px,calc(78dvh-411px),176px)] divide-y divide-[var(--border)] overflow-y-auto overscroll-contain rounded-xl [background-color:var(--surface-elevated)] px-3 [border:1px_solid_var(--border)] lg:max-h-56"
          >
            {items.map((item) => (
              <li
                key={item.id}
                className="py-1 text-[13px] leading-snug break-words [color:var(--text-primary)] lg:py-2"
              >
                {item.name}
                {item.quantity > 1 && (
                  <span className="ml-1.5 [color:var(--text-muted)] tabular-nums">×{item.quantity}</span>
                )}
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-1.5">
          <label
            htmlFor="quick-arrival-received"
            className={cn(
              "text-[13px] [font-weight:var(--font-weight-medium-body)]",
              isReceivedDateMissing ? "[color:var(--destructive-chip-text)]" : "[color:var(--text-secondary)]",
            )}
          >
            {t("receivedLabel")} <span className="[color:var(--destructive)]">*</span>
          </label>
          <DatePickerInput
            id="quick-arrival-received"
            value={receivedDate}
            onChange={(date) => {
              setReceivedDate(date);
              setIsReceivedDateMissing(false);
            }}
            placeholder={t("receivedPlaceholder")}
            locale={locale}
            error={isReceivedDateMissing}
            disableFuture
            popupAlign="end"
          />
          {isReceivedDateMissing ? (
            <FieldErrorMsg>{t("validation.receivedRequired")}</FieldErrorMsg>
          ) : (
            <p className="text-[11.5px] [color:var(--text-muted)]">{t("receivedHelper")}</p>
          )}
        </div>

        {isLoadingSettlement && (
          <p className="text-[11.5px] [color:var(--text-muted)]" role="status">
            {t("settlement.loading")}
          </p>
        )}

        {showSettlementBlock && (
          <div className="space-y-2.5 rounded-xl px-3 py-2.5 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]">
            <Checkbox
              id="quick-arrival-settle-remainder"
              checked={settleRemainder}
              onChange={setSettleChoice}
              label={t("settlement.checkboxLabel")}
              size="md"
              className="max-lg:-mt-1 max-lg:-mb-2 max-lg:min-h-11"
            />
            {settleRemainder ? (
              <div className="space-y-3">
                <p className="text-[13px] leading-relaxed [color:var(--text-secondary)]">
                  {isPaymentDateOpen || !paymentDateLabel
                    ? t.rich("settlement.total", paymentSentence)
                    : t.rich("settlement.totalDated", { ...paymentSentence, date: paymentDateLabel })}
                  {!isPaymentDateOpen && (
                    <>
                      {" "}
                      <button
                        type="button"
                        onClick={() => setIsPaymentDateOpen(true)}
                        className="relative text-[12.5px] [font-weight:var(--font-weight-medium-body)] [color:var(--accent)] underline-offset-4 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)] lg:before:inset-0"
                      >
                        {t("settlement.changeDate")}
                      </button>
                    </>
                  )}
                </p>
                {isPaymentDateOpen && (
                  <div ref={paymentDateFieldRef} className="space-y-1.5">
                    <label
                      htmlFor="quick-arrival-settlement-date"
                      className="text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]"
                    >
                      {t("settlement.dateLabel")}
                    </label>
                    <DatePickerInput
                      id="quick-arrival-settlement-date"
                      value={paymentDate}
                      onChange={setPaymentDateChoice}
                      placeholder={t("receivedPlaceholder")}
                      locale={locale}
                      disableFuture
                      popupAlign="end"
                    />
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[13px] [color:var(--text-secondary)]">{t("settlement.unpaidNotice")}</p>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
