"use client";

import { useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { CircleDollarSign, RotateCcw, XCircle } from "lucide-react";
import Button from "@/components/core/Button/Button";
import Input from "@/components/core/Input";
import Select from "@/components/core/Select";
import Modal from "@/components/modules/Modal/Modal";
import { useToast } from "@/contexts/ToastContext";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import { formatAmountWithSymbol } from "@/lib/currency";
import { domainDateToIsoString, toDomainDate } from "@/lib/domainDate";
import { eligibleCredit } from "@/lib/deliveries/settlementOrder";
import type { StorePaymentRemainder } from "@/lib/data/orders/storePaymentQueries";
import { applyProductCreditAction, createStorePaymentAction } from "../../../../_actions/storePaymentActions";
import { cancelOrderAction, reactivateOrderAction } from "../../../_actions/productLifecycleActions";

type ProductDetailActionsProps = {
  product: {
    id: string;
    storeId: string;
    name: string;
    purchaseDate: Date;
    currencyCode: string;
    paid: number;
    balance: number;
    isEstimated: boolean;
    cancelled: boolean;
    hasDelivery: boolean;
  };
  credits: StorePaymentRemainder[];
  today: Date;
  locale: string;
};

export default function ProductDetailActions({ product, credits, today, locale }: ProductDetailActionsProps) {
  const t = useTranslations("orders.products");
  const tPayment = useTranslations("orders.detail.storePayment");
  const { addToast } = useToast();
  const { announceProgression } = useProgressionFeedback();
  const router = useRouter();
  const [dialog, setDialog] = useState<"cancel" | "reopen" | "pay" | null>(null);
  const [busy, startTransition] = useTransition();
  const [paymentDay, setPaymentDay] = useState<Date | null>(null);
  const isoDay = domainDateToIsoString(today);
  const effectiveDate = paymentDay ? toDomainDate(paymentDay) : today;
  const credit = Math.min(
    product.balance,
    credits.reduce((sum, row) => sum + (eligibleCredit(row, product, effectiveDate) ? row.remainderMinor : 0), 0),
  );
  const amount = product.balance - credit;

  function closeDialog() {
    setDialog(null);
    setPaymentDay(null);
  }

  function submit(action: () => Promise<void>) {
    closeDialog();
    startTransition(async () => {
      try {
        await action();
      } catch {
        addToast(t("error"), { variant: "error" });
      }
    });
  }

  function handleCancel(target: typeof product, reason: string, choice: "lost" | "credit") {
    submit(async () => {
      const result = await cancelOrderAction(target.id, reason, choice, target.paid);
      if (!result.ok) {
        addToast(t(result.error === "PAYMENT_CONFIRMATION_REQUIRED" ? "amountChanged" : "error"), { variant: "error" });
        return;
      }
      addToast(t("cancelledSuccess"), { variant: "success" });
      router.refresh();
    });
  }

  function handleReopen() {
    submit(async () => {
      const result = await reactivateOrderAction(product.id);
      addToast(t(result.ok ? "reopened" : "error"), { variant: result.ok ? "success" : "error" });
      if (result.ok) router.refresh();
    });
  }

  function handlePay() {
    submit(async () => {
      const input = {
        storeId: product.storeId,
        currencyCode: product.currencyCode,
        paymentDate: effectiveDate,
        amount,
      };
      if (amount === 0) {
        const result = await applyProductCreditAction({ ...input, productId: product.id, amount: credit });
        addToast(t(result.ok ? "creditApplied" : "error"), { variant: result.ok ? "success" : "error" });
        if (result.ok) router.refresh();
        return;
      }
      const result = await createStorePaymentAction({
        ...input,
        applyCreditMinor: credit,
        allocations: [{ orderId: product.id, amountMinor: amount }],
      });
      if (!result.ok) {
        const key = `error.${result.error}` as const;
        addToast(tPayment.has(key) ? tPayment(key) : t("error"), { variant: "error" });
        return;
      }
      addToast(t("paymentSaved"), { variant: "success" });
      announceProgression(result.progression);
      router.refresh();
    });
  }

  if (product.hasDelivery && product.balance <= 0) return null;

  return (
    <div className="flex flex-wrap gap-2">
      {!product.cancelled && product.balance > 0 && (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDialog("pay")}>
          {t("payBalance")}
        </Button>
      )}
      {!product.cancelled && !product.hasDelivery && (
        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDialog("cancel")}>
          {t("cancelProduct")}
        </Button>
      )}
      {product.cancelled && (
        <Button variant="secondary" size="sm" disabled={busy} onClick={() => setDialog("reopen")}>
          {t("reopen")}
        </Button>
      )}
      {dialog === "cancel" && (
        <ProductCancelDialog product={product} locale={locale} onClose={closeDialog} onConfirm={handleCancel} />
      )}
      {dialog === "reopen" && (
        <Modal
          isOpen
          onClose={closeDialog}
          title={t("reopen")}
          subtitle={product.name}
          icon={<RotateCcw aria-hidden />}
          primaryAction={{ label: t("reopen"), onClick: handleReopen }}
          secondaryAction={{ label: t("back"), onClick: closeDialog }}
        />
      )}
      {dialog === "pay" && (
        <Modal
          isOpen
          onClose={closeDialog}
          title={t("payBalance")}
          subtitle={`${product.name} · ${formatAmountWithSymbol(amount, product.currencyCode, locale)}`}
          icon={<CircleDollarSign aria-hidden />}
          primaryAction={{
            label: t(amount ? "registerPayment" : "applyCredit"),
            onClick: handlePay,
            disabled: effectiveDate < product.purchaseDate || effectiveDate > today,
          }}
          secondaryAction={{ label: t("back"), onClick: closeDialog }}
        >
          <div className="space-y-3">
            {credit > 0 && (
              <p role="status">
                {t("creditUsed", { amount: formatAmountWithSymbol(credit, product.currencyCode, locale) })}
              </p>
            )}
            <div>
              <label htmlFor="product-payment-date">{t("paymentDate")}</label>
              <Input
                id="product-payment-date"
                type="date"
                value={domainDateToIsoString(effectiveDate) ?? isoDay}
                min={domainDateToIsoString(product.purchaseDate)}
                max={isoDay}
                onChange={(event) => {
                  if (event.target.value) setPaymentDay(new Date(`${event.target.value}T00:00:00`));
                }}
              />
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ProductCancelDialog({
  product,
  locale,
  onClose,
  onConfirm,
}: {
  product: ProductDetailActionsProps["product"];
  locale: string;
  onClose: () => void;
  onConfirm: (product: ProductDetailActionsProps["product"], reason: string, choice: "lost" | "credit") => void;
}) {
  const t = useTranslations("orders.products");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<"lost" | "credit" | null>(product.paid ? null : "lost");
  function handleConfirm() {
    if (choice) onConfirm(product, reason, choice);
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t("cancelProduct")}
      subtitle={product.name}
      tone="destructive"
      role="alertdialog"
      icon={<XCircle aria-hidden />}
      primaryAction={{
        label: t("cancelProduct"),
        variant: "destructive",
        disabled: !choice,
        onClick: handleConfirm,
      }}
      secondaryAction={{ label: t("back"), onClick: onClose }}
    >
      <div className="space-y-3">
        {product.paid > 0 && (
          <fieldset className="space-y-2">
            <legend>
              {t(product.isEstimated ? "confirmEstimate" : "cancelPaid", {
                amount: formatAmountWithSymbol(product.paid, product.currencyCode, locale),
              })}
            </legend>
            <Select
              value={choice}
              aria-label={t("disposition")}
              placeholder={t("disposition")}
              onChange={(value: string) => setChoice(value === "credit" ? "credit" : "lost")}
              options={[
                { value: "lost", label: t("keepLoss") },
                { value: "credit", label: t("releaseCredit") },
              ]}
            />
          </fieldset>
        )}
        <div>
          <label htmlFor="product-cancel-reason">{t("reason")}</label>
          <Input id="product-cancel-reason" value={reason} onChange={(event) => setReason(event.target.value)} />
        </div>
      </div>
    </Modal>
  );
}
