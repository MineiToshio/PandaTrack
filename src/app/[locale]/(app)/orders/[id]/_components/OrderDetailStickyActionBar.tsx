"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { CircleDollarSign, RotateCcw } from "lucide-react";
import { cn } from "@/lib/styles";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatAmount } from "@/lib/currency";
import type { OrderStatus } from "../../../../../../../generated/prisma/client";
import { reactivateOrderAction } from "../_actions/orderLifecycleActions";

type OrderDetailStickyActionBarProps = {
  orderId: string;
  status: OrderStatus;
  remainingAmount: number;
  /** Sum of every payment declared against this order. Once positive, the primary CTA shifts
      from "Anotar pago" (first payment) to "Saldar {remaining}" (continuing one already started). */
  allocatedAmountMinor: number;
  currencyCode: string;
  hasUnpaidBalance: boolean;
  onAnnotatePayment: () => void;
};

export type StickyBarActionContext = {
  status: OrderStatus;
  hasUnpaidBalance: boolean;
  remainingAmount: number;
};

/**
 * Whether the bar still has anything to offer. Exported because the detail also reserves scroll
 * space for the bar, and that spacer has to disappear with it: a fully paid, fully delivered order
 * has no mobile action left, and reserving 76px for a bar that never renders leaves dead space.
 */
export function hasStickyBarActions({
  status,
  hasUnpaidBalance,
  remainingAmount,
}: StickyBarActionContext): boolean {
  if (status === "CANCELLED") return true; // reactivate
  if (status === "COMPLETED" && hasUnpaidBalance) return true; // settle the balance
  return remainingAmount > 0;
}

export default function OrderDetailStickyActionBar({
  orderId,
  status,
  remainingAmount,
  allocatedAmountMinor,
  currencyCode,
  hasUnpaidBalance,
  onAnnotatePayment,
}: OrderDetailStickyActionBarProps) {
  const t = useTranslations("orders");
  const router = useRouter();
  const [isReactivating, setIsReactivating] = useState(false);

  const isCancelled = status === "CANCELLED";
  // Once something is already allocated, the natural verb shifts from "note a first payment" to
  // "settle what's left" — regardless of order status (completed-and-unpaid used to be a special
  // case here; it now falls out of this same rule since a completed order can still owe money).
  const hasAllocation = allocatedAmountMinor > 0;

  async function handleReactivate() {
    setIsReactivating(true);
    const result = await reactivateOrderAction(orderId);
    if (result.ok) router.refresh();
    setIsReactivating(false);
  }

  const primaryBtnClass =
    "bg-primary text-primary-foreground hover:bg-primary/90 inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm [font-weight:var(--font-weight-medium-body)] shadow-sm transition-colors";

  if (!hasStickyBarActions({ status, hasUnpaidBalance, remainingAmount })) {
    return null;
  }

  let content: React.ReactNode;

  if (isCancelled) {
    content = (
      <button
        type="button"
        onClick={handleReactivate}
        disabled={isReactivating}
        className={cn(primaryBtnClass, "w-full")}
        data-ph-event={POSTHOG_EVENTS.ORDER.STICKY_BAR_PRIMARY_CLICKED}
        data-ph-props={JSON.stringify({ orderId, action: "reactivate" })}
      >
        <RotateCcw className="size-4 shrink-0" aria-hidden />
        {isReactivating ? "…" : t("detail.stickyBar.reactivate")}
      </button>
    );
  } else {
    // "Saldar {X}" once something is already allocated (continuing a payment already started);
    // plain "Anotar pago" while nothing has been declared against this order yet.
    const primaryLabel = hasAllocation
      ? t("detail.stickyBar.settle", { amount: formatAmount(remainingAmount, currencyCode) })
      : t("detail.stickyBar.annotatePayment");
    content = (
      <button
        type="button"
          onClick={onAnnotatePayment}
          className={primaryBtnClass}
          data-ph-event={POSTHOG_EVENTS.ORDER.STICKY_BAR_PRIMARY_CLICKED}
          data-ph-props={JSON.stringify({ orderId, action: hasAllocation ? "settle" : "annotate-payment" })}
          aria-keyshortcuts="P"
        >
          <CircleDollarSign className="size-4 shrink-0" aria-hidden />
          {primaryLabel}
      </button>
    );
  }

  return (
    <div
      role="toolbar"
      aria-label={t("detail.stickyBar.ariaLabel")}
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 lg:hidden",
        "border-border bg-surface-elevated/95 border-t backdrop-blur",
      )}
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="flex items-center gap-2 px-3 py-3">{content}</div>
    </div>
  );
}
