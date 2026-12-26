"use client";

import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { AlertCircle, Ban, HandCoins, Package, RotateCcw, TriangleAlert } from "lucide-react";
import Button from "@/components/core/Button/Button";
import Chip from "@/components/core/Chip";
import Eyebrow from "@/components/core/Eyebrow";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import ProgressBar from "@/components/core/ProgressBar";
import Radio, { type RadioOption } from "@/components/core/Radio";
import Skeleton from "@/components/core/Skeleton";
import StatusChip from "@/components/core/StatusChip";
import Textarea from "@/components/core/Textarea";
import Modal from "@/components/modules/Modal/Modal";
import type { ModalProps } from "@/components/modules/Modal/Modal.types";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { keepTogether } from "@/components/modules/PayProducts/payProductsFormat";
import StoreTombstoneNotice from "@/components/modules/StoreTombstoneNotice";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { formatDomainDate } from "@/lib/domainDate";
import { eligibleCredit } from "@/lib/deliveries/settlementOrder";
import posthog from "posthog-js";
import { calculatePaymentSummary } from "@/lib/orders/paymentSummary";
import { MAX_CANCELLATION_REASON_LENGTH } from "@/lib/orders/orderValidation";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import { resolveStoreTombstone } from "@/lib/store/storeTombstone";
import { cn } from "@/lib/styles";
import { useIsMobile } from "@/hooks/useIsMobile";
import type { ProductDetail, ProductDetailPreview } from "../../_types/productDetail";
import { ArrivalMeta } from "../share/ArrivalMeta";
import ProductNoteField, { type ProductNoteFieldState } from "./ProductNoteField";

export type ProductCancelChoice = "lost" | "credit";

type Mode = "detail" | "cancel" | "reopen" | "useUnassigned";

export type ProductDetailModalProps = {
  isOpen: boolean;
  onClose: () => void;
  /** What the row already knows, so the header renders before the detail arrives. */
  preview: ProductDetailPreview | null;
  product: ProductDetail | null;
  status: "loading" | "ready" | "error" | "notFound";
  onRetry: () => void;
  locale: string;
  /** The collector's civil day at UTC midnight, from the server. */
  today: Date;
  onEdit: (product: ProductDetail) => void;
  onCancel: (product: ProductDetail, input: { reason: string; choice: ProductCancelChoice }) => void;
  onReopen: (product: ProductDetail) => void;
  /** Leaves for the payment screen with this product already chosen. */
  onRegisterPayment: (product: ProductDetail) => void;
  /** Covers part or all of the balance with money the store already holds. Records no payment. */
  onUseUnassigned: (product: ProductDetail, amountMinor: number) => void;
  /** The inline private note, owned by the coordinator; `null` while it is not ready. */
  note: ProductNoteFieldState | null;
};

/** Field label recipe shared by every form in the Orders module. */
const FIELD_LABEL_CLASS = "text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]";

const ITEM_STATE_BY_LEDGER: Record<ProductDetail["deliveryState"], ItemDeliveryState> = {
  NONE: "open",
  ARRIVED_AT_STORE: "arrived_at_store",
  IN_TRANSIT: "in_transit",
  DELIVERED: "delivered",
};

/**
 * The product detail, as a modal over the Orders list (bottom sheet on mobile, dialog on desktop).
 *
 * One `<Modal>` with four modes rather than modals stacked on modals: the detail, and the three
 * confirmations it leads to (cancel, reopen, use unassigned money). Paying is the payment screen's
 * job. Confirming closes the modal on the spot; the parent coordinator owns the optimistic patch,
 * the rollback and the toast.
 */
export default function ProductDetailModal(props: ProductDetailModalProps) {
  // Remounting per product resets the mode and every draft field without an effect.
  return <ProductDetailModalContent key={props.product?.id ?? props.preview?.id ?? "none"} {...props} />;
}

function ProductDetailModalContent({
  isOpen,
  onClose,
  preview,
  product,
  status,
  onRetry,
  locale,
  today,
  onEdit,
  onCancel,
  onReopen,
  onRegisterPayment,
  onUseUnassigned,
  note,
}: ProductDetailModalProps) {
  const t = useTranslations("orders.products");
  const isMobile = useIsMobile();
  const [mode, setMode] = useState<Mode>("detail");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<ProductCancelChoice | null>(null);
  const [choiceError, setChoiceError] = useState(false);
  // The same product opened again starts over. Done on opening, so a question that closes with the
  // modal does not turn into the detail while it leaves.
  const [wasOpen, setWasOpen] = useState(isOpen);
  if (isOpen !== wasOpen) {
    setWasOpen(isOpen);
    if (isOpen) {
      setMode("detail");
      setReason("");
      setChoice(null);
      setChoiceError(false);
    }
  }

  const title = product?.name ?? preview?.name ?? t("detail.loading");
  const storeName = product?.store.name ?? preview?.storeName;

  if (!product || status !== "ready") {
    return (
      <Modal
        isOpen={isOpen}
        onClose={onClose}
        title={title}
        subtitle={storeName}
        icon={<Package aria-hidden />}
        size="lg"
        secondaryAction={status === "loading" ? undefined : { label: t("detail.close"), onClick: onClose }}
        primaryAction={status === "error" ? { label: t("detail.retry"), onClick: onRetry } : undefined}
      >
        {status === "loading" ? (
          <DetailSkeleton label={t("detail.loading")} />
        ) : (
          <p role="alert" className="flex items-start gap-2 text-[13px] [color:var(--text-secondary)]">
            <AlertCircle size={16} aria-hidden className="mt-0.5 shrink-0 [color:var(--destructive-chip-text)]" />
            {t(status === "notFound" ? "detail.notFound" : "detail.loadError")}
          </p>
        )}
      </Modal>
    );
  }

  const money = (minor: number) => formatAmountSymbolOnly(minor, product.currencyCode, locale);
  const isCancelled = Boolean(product.cancelledAt);
  const canEdit = !isCancelled && !product.delivery;
  const canCancel = !isCancelled && !product.delivery;
  const canPay = !isCancelled && product.balance > 0;

  // The most the server will take: it refuses any other amount.
  const unassignedMinor = canPay
    ? Math.min(
        product.balance,
        product.credits.reduce(
          (sum, credit) => sum + (eligibleCredit(credit, product, today) ? credit.remainderMinor : 0),
          0,
        ),
      )
    : 0;

  function handleBackToDetail() {
    setMode("detail");
    setChoiceError(false);
  }

  function handleConfirmCancel() {
    if (!product) return;
    const resolved = product.paid > 0 ? choice : "lost";
    if (!resolved) {
      setChoiceError(true);
      return;
    }
    onCancel(product, { reason: reason.trim(), choice: resolved });
  }

  function handleRegisterPayment() {
    if (!product) return;
    posthog.capture(POSTHOG_EVENTS.ORDER.PRODUCT_PAYMENT_OPENED);
    onRegisterPayment(product);
  }
  function handleOpenCancellation() {
    posthog.capture(POSTHOG_EVENTS.ORDER.PRODUCT_CANCEL_OPENED);
    setMode("cancel");
  }
  const shared: Pick<ModalProps, "isOpen" | "onClose" | "size"> = { isOpen, onClose, size: "lg" };

  if (mode === "cancel") {
    const choiceOptions: RadioOption<ProductCancelChoice>[] = [
      { value: "credit", label: t("releaseCredit") },
      { value: "lost", label: t("keepLoss"), tone: "destructive" },
    ];
    return (
      <Modal
        {...shared}
        size="md"
        role="alertdialog"
        tone="destructive"
        icon={<Ban aria-hidden />}
        title={t("cancelProduct")}
        subtitle={product.name}
        primaryAction={{ label: t("cancelProduct"), variant: "destructive", onClick: handleConfirmCancel }}
        secondaryAction={{ label: t("back"), onClick: handleBackToDetail }}
      >
        <div className="space-y-4">
          <p className="text-[13px] leading-snug [color:var(--text-secondary)]">{t("detail.cancelSubtitle")}</p>
          {product.paid > 0 && (
            <fieldset className="space-y-2.5 rounded-xl p-3 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]">
              <legend className="sr-only">{t("disposition")}</legend>
              <p className="text-[13px] leading-snug [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
                {t(product.isEstimated ? "confirmEstimate" : "cancelPaid", { amount: money(product.paid) })}
              </p>
              <Radio
                name="product-cancel-choice"
                value={choice}
                onChange={(next) => {
                  setChoice(next);
                  setChoiceError(false);
                }}
                options={choiceOptions}
                size="sm"
              />
              {choiceError && <FieldErrorMsg>{t("detail.choiceRequired")}</FieldErrorMsg>}
            </fieldset>
          )}
          <div className="space-y-1.5">
            <label htmlFor="product-cancel-reason" className={FIELD_LABEL_CLASS}>
              {t("reason")}
            </label>
            <Textarea
              id="product-cancel-reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={MAX_CANCELLATION_REASON_LENGTH}
              placeholder={t("detail.reasonPlaceholder")}
              className="resize-none"
            />
          </div>
        </div>
      </Modal>
    );
  }

  if (mode === "reopen") {
    return (
      <Modal
        {...shared}
        size="md"
        closeOnOutsideClick
        icon={<RotateCcw aria-hidden />}
        title={t("detail.reopenTitle")}
        subtitle={product.name}
        primaryAction={{ label: t("reopen"), onClick: () => onReopen(product) }}
        secondaryAction={{ label: t("back"), onClick: handleBackToDetail }}
      >
        <p className="text-[13px] leading-snug [color:var(--text-secondary)]">
          {t("detail.reopenBody", { name: product.name, store: product.store.name })}
        </p>
      </Modal>
    );
  }

  if (mode === "useUnassigned") {
    const remainingMinor = product.balance - unassignedMinor;
    const amount = money(unassignedMinor);
    return (
      <Modal
        {...shared}
        size="md"
        closeOnOutsideClick
        icon={<HandCoins aria-hidden />}
        title={t("useUnassigned", { amount })}
        subtitle={product.name}
        primaryAction={{
          label: t("detail.useUnassignedConfirm", { amount }),
          onClick: () => onUseUnassigned(product, unassignedMinor),
        }}
        secondaryAction={{ label: t("back"), onClick: handleBackToDetail }}
      >
        <p className="pb-2 text-[13px] leading-snug [color:var(--text-secondary)]">
          {remainingMinor > 0
            ? t("detail.useUnassignedPartial", {
                store: product.store.name,
                amount: keepTogether(money(remainingMinor)),
              })
            : t("detail.useUnassignedFull", { store: product.store.name })}
        </p>
      </Modal>
    );
  }

  // ── Detail ─────────────────────────────────────────────────────────────────
  const primaryAction = isCancelled
    ? { label: t("reopen"), onClick: () => setMode("reopen") }
    : canPay
      ? { label: t("registerPayment"), onClick: handleRegisterPayment }
      : canEdit
        ? { label: t("detail.edit"), onClick: () => onEdit(product) }
        : undefined;
  const secondaryAction =
    canPay && canEdit
      ? { label: t("detail.edit"), onClick: () => onEdit(product) }
      : { label: t("detail.close"), onClick: onClose };

  return (
    <Modal
      {...shared}
      icon={<Package aria-hidden />}
      title={product.name}
      subtitle={
        product.quantity > 1
          ? `${product.store.name} · ${t("quantityCount", { count: product.quantity })}`
          : product.store.name
      }
      primaryAction={primaryAction}
      secondaryAction={secondaryAction}
      // Three footer actions do not fit a phone-width sheet: there the quiet cancel moves to the
      // end of the body, under everything it would throw away.
      tertiaryAction={
        canCancel && !isMobile ? { label: t("cancelProduct"), onClick: handleOpenCancellation } : undefined
      }
    >
      <ProductDetailBody
        product={product}
        locale={locale}
        today={today}
        note={note}
        unassignedMinor={unassignedMinor}
        onUseUnassigned={() => setMode("useUnassigned")}
      />
      {canCancel && isMobile && (
        <div className="pt-1 pb-2">
          <Button variant="ghost" size="sm" onClick={handleOpenCancellation}>
            {t("cancelProduct")}
          </Button>
        </div>
      )}
    </Modal>
  );
}

type ProductDetailBodyProps = {
  product: ProductDetail;
  locale: string;
  today: Date;
  note: ProductNoteFieldState | null;
  /** Money at the store that could cover this product; 0 hides the button. */
  unassignedMinor: number;
  onUseUnassigned: () => void;
};

function ProductDetailBody({ product, locale, today, note, unassignedMinor, onUseUnassigned }: ProductDetailBodyProps) {
  const t = useTranslations("orders.products");
  const tCash = useTranslations("cashStrip");
  const money = (minor: number) => formatAmountSymbolOnly(minor, product.currencyCode, locale);
  const isCancelled = Boolean(product.cancelledAt);
  // Same reading as the list: a gift owes nothing, a historical product with an unknown price might.
  // Received with a balance means the payment was never recorded: it is not money still owed.
  const isUnrecorded = !isCancelled && product.deliveryState === "DELIVERED" && product.balance > 0;
  const isPriceUnknown = product.unitPrice === null && product.isEstimated && product.lineTotal === 0;
  const tombstone = resolveStoreTombstone(product.store);
  const isSettled = !isCancelled && !isPriceUnknown && product.balance <= 0;
  const summary = product.lineTotal > 0 ? calculatePaymentSummary(product.lineTotal, [{ amount: product.paid }]) : null;
  const progressAmounts = {
    paid: money(product.paid),
    total: money(product.lineTotal),
    remaining: money(Math.max(0, product.balance)),
  };

  return (
    <div className="flex flex-col gap-5 pb-2">
      {/* First in the body, right under the store name the header carries as its subtitle. */}
      {tombstone.isRemoved && <StoreTombstoneNotice tone={tombstone.tone} />}
      <div className="flex flex-wrap items-center gap-2">
        {isCancelled ? (
          <StatusChip kind="orderStatus" value="CANCELLED" size="sm" />
        ) : (
          <StatusChip kind="itemDeliveryState" value={product.deliveryState} size="sm" />
        )}
        {isSettled && <StatusChip kind="derived" value="paid" size="sm" />}
        {product.isEstimated && (
          <Chip variant="warning" size="sm" icon={<TriangleAlert width={12} height={12} aria-hidden />}>
            {t("estimated")}
          </Chip>
        )}
      </div>

      <section
        aria-label={t("detail.paymentProgress")}
        className="rounded-[var(--radius-xl)] p-4 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]"
      >
        <dl className="grid grid-cols-3 gap-3">
          <Figure label={t("detail.cost")} value={money(product.lineTotal)} />
          <Figure label={t("detail.paid")} value={money(product.paid)} />
          {isCancelled ? (
            <Figure
              label={t("disposition")}
              value={
                product.cancellationDisposition
                  ? t(product.cancellationDisposition === "LOST" ? "lost" : "credit")
                  : "—"
              }
              tone={product.cancellationDisposition === "LOST" ? "warning" : "default"}
            />
          ) : (
            <Figure
              label={isUnrecorded ? tCash("unrecordedLabel") : t("detail.remaining")}
              value={isSettled ? t("detail.settled") : money(Math.max(0, product.balance))}
              tone={isSettled ? "success" : product.balance > 0 ? "warning" : "default"}
            />
          )}
        </dl>
        {!isCancelled && summary && (
          <ProgressBar
            value={summary.paymentPercentage}
            size="sm"
            label={t("detail.paymentProgress")}
            valueText={
              isUnrecorded
                ? tCash("unrecordedValueText", progressAmounts)
                : t("detail.paymentProgressText", progressAmounts)
            }
            className="mt-4 w-full"
          />
        )}
        {product.quantity > 1 && product.unitPrice != null && (
          <p className="numeric mt-3 text-[12px] [color:var(--text-muted)]">
            {t("detail.unitBreakdown", { quantity: product.quantity, price: money(product.unitPrice) })}
          </p>
        )}
        {unassignedMinor > 0 && (
          <Button
            variant="secondary"
            size="sm"
            className="mt-4 max-md:min-h-11"
            leadingIcon={<HandCoins size={14} aria-hidden />}
            onClick={onUseUnassigned}
          >
            {t("useUnassigned", { amount: money(unassignedMinor) })}
          </Button>
        )}
      </section>

      <DetailSection title={t("detail.datesTitle")}>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-3 text-[13px] sm:grid-cols-2">
          <DetailLine label={t("detail.purchased")} value={formatDomainDate(product.purchaseDate, locale)} />
          {!isCancelled && !product.delivery && (
            <DetailLine
              label={t("detail.arrival")}
              value={
                <ArrivalMeta
                  product={product}
                  deliveryState={ITEM_STATE_BY_LEDGER[product.deliveryState]}
                  today={today}
                  locale={locale}
                  className="[color:inherit]"
                />
              }
            />
          )}
        </dl>
      </DetailSection>

      <DetailSection title={t("detail.paymentsTitle")}>
        {product.payments.length === 0 ? (
          <p className="text-[13px] [color:var(--text-muted)]">{t("detail.paymentsEmpty")}</p>
        ) : (
          <ul role="list" className="flex flex-col">
            {product.payments.map((payment) => (
              <li
                key={payment.id}
                className="flex items-baseline justify-between gap-3 py-2 text-[13px] [border-bottom:1px_solid_var(--border)] last:border-b-0"
              >
                <span className="min-w-0">
                  <span className="block [color:var(--text-primary)]">
                    {formatDomainDate(payment.paymentDate, locale)}
                  </span>
                  {(payment.shared || payment.settledOnArrival) && (
                    <span className="block text-[12px] [color:var(--text-muted)]">
                      {payment.settledOnArrival
                        ? t("detail.paymentOnArrival")
                        : t("detail.paymentShared", { amount: money(payment.sourceAmountMinor) })}
                    </span>
                  )}
                </span>
                <span className="numeric shrink-0 [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
                  {money(payment.amountMinor)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </DetailSection>

      {!isCancelled && product.delivery && (
        <DetailSection title={t("detail.deliveryTitle")}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] [color:var(--text-secondary)]">
              <StatusChip kind="deliveryStatus" value={product.delivery.status} size="sm" />
              {product.delivery.status === "DELIVERED" && product.delivery.receivedDate && (
                <span>
                  {t("detail.deliveryReceivedOn", { date: formatDomainDate(product.delivery.receivedDate, locale) })}
                </span>
              )}
              {product.delivery.status === "IN_TRANSIT" && product.delivery.deliveryDate && (
                <span>
                  {t("detail.deliveryInTransitSince", {
                    date: formatDomainDate(product.delivery.deliveryDate, locale),
                  })}
                </span>
              )}
            </div>
            <Button as="a" href={`/${locale}${ROUTES.deliveries}/${product.delivery.id}`} variant="ghost" size="sm">
              {t("viewDelivery")}
            </Button>
          </div>
        </DetailSection>
      )}

      {isCancelled && (
        <DetailSection title={t("detail.cancellationTitle")}>
          <div className="space-y-1.5 text-[13px]">
            {product.cancelledAt && (
              <p className="[color:var(--text-secondary)]">
                {t("detail.cancelledOn", { date: formatDomainDate(product.cancelledAt, locale) })}
              </p>
            )}
            {product.cancellationReason && (
              <p className="break-words whitespace-pre-wrap [color:var(--text-primary)]">
                {product.cancellationReason}
              </p>
            )}
          </div>
        </DetailSection>
      )}

      {note && (
        <DetailSection title={t("detail.noteTitle")} headingId={`product-note-${product.id}-heading`}>
          <ProductNoteField
            inputId={`product-note-${product.id}`}
            labelledBy={`product-note-${product.id}-heading`}
            {...note}
          />
        </DetailSection>
      )}
    </div>
  );
}

function DetailSection({ title, headingId, children }: { title: string; headingId?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5 pt-4 [border-top:1px_solid_var(--border)]">
      <Eyebrow as="h3" id={headingId}>
        {title}
      </Eyebrow>
      {children}
    </section>
  );
}

function Figure({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: string;
  tone?: "default" | "warning" | "success";
}) {
  return (
    <div className="min-w-0">
      <dt>
        <Eyebrow>{label}</Eyebrow>
      </dt>
      <dd
        className={cn(
          "numeric mt-1 truncate text-[17px] leading-tight [font-weight:var(--font-weight-display)]",
          tone === "warning"
            ? "[color:var(--warning-chip-text)]"
            : tone === "success"
              ? "[color:var(--success-chip-text)]"
              : "[color:var(--text-primary)]",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function DetailLine({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11.5px] [color:var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 [color:var(--text-primary)]">{value}</dd>
    </div>
  );
}

function DetailSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-live="polite" className="flex flex-col gap-5 pb-2">
      <span className="sr-only">{label}</span>
      <div className="flex gap-2">
        <Skeleton variant="pill" width={120} height={22} />
        <Skeleton variant="pill" width={80} height={22} />
      </div>
      <Skeleton variant="rect" height={96} className="w-full rounded-[var(--radius-xl)]" />
      <Skeleton variant="text" lines={3} />
    </div>
  );
}
