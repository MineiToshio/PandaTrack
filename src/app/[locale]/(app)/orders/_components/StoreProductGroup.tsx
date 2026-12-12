"use client";

import { useOptimistic, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { ChevronDown, CircleDollarSign, RotateCcw, XCircle } from "lucide-react";
import Button from "@/components/core/Button/Button";
import Checkbox from "@/components/core/Checkbox";
import Chip from "@/components/core/Chip";
import Input from "@/components/core/Input";
import ProgressBar from "@/components/core/ProgressBar";
import Select from "@/components/core/Select";
import StoreAvatar from "@/components/core/StoreAvatar";
import Modal from "@/components/modules/Modal/Modal";
import { QuickArrivalModal, type QuickArrivalSubmitInput } from "@/components/modules/QuickArrival";
import { useToast } from "@/contexts/ToastContext";
import { useProgressionFeedback } from "@/contexts/ProgressionFeedbackContext";
import posthog from "posthog-js";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { formatAmountWithSymbol } from "@/lib/currency";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { domainDateToIsoString, formatDomainShortDate } from "@/lib/domainDate";
import { formatCurrencyTotals, formatSettledTotals } from "@/lib/deliveries/pendingSettlementStore";
import { cn } from "@/lib/styles";
import type { StoreDebtRow } from "@/lib/data/orders/storePaymentQueries";
import type { ProductView } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { eligibleCredit } from "@/lib/deliveries/settlementOrder";
import {
  applyProductCreditAction,
  createStorePaymentAction,
  type CreateStorePaymentActionInput,
} from "../../_actions/storePaymentActions";
import { storeArrivalAction } from "../../_actions/storeArrivalAction";
import MarkDeliveredModal from "../../deliveries/[id]/_components/MarkDeliveredModal";
import { markDeliveredAction, reopenDeliveryAction } from "../../deliveries/[id]/_actions/deliveryLifecycleActions";
import { cancelOrderAction, reactivateOrderAction } from "../_actions/productLifecycleActions";
import { setOrderItemArrivedAction } from "../_actions/orderItemActions";

type ProductRow = {
  id: string;
  name: string;
  quantity: number;
  purchaseDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  currencyCode: string;
  paid: number;
  balance: number;
  isEstimated: boolean;
  deliveryId?: string;
  isParcelWindow?: boolean;
  readyAtStore: boolean;
  deliveryState: ItemDeliveryState;
  cancellationDisposition: "LOST" | "CREDIT" | null;
};

export type ProductGroup = {
  store: { id: string; slug: string; name: string; logoUrl: string | null; sellerType: string };
  products: ProductRow[];
  debts: StoreDebtRow[];
  credits?: { currencyCode: string; paymentDate: Date; remainderMinor: number }[];
};

type Props = {
  group: ProductGroup;
  initialOpen: boolean;
  view: ProductView;
  returnTo: string;
  locale: string;
  today: Date;
  baseCurrencyCode: string | null;
};

type Dialog =
  | { kind: "payment"; product?: ProductRow }
  | { kind: "arrival"; products: ProductRow[] }
  | { kind: "cancel"; product: ProductRow }
  | { kind: "reopen"; product: ProductRow }
  | { kind: "receive-delivery"; deliveryId: string };

const MONEY_FIELDS = [
  ["openOrderDebtMinor", "openBalance"],
  ["unrecordedPaymentsMinor", "unrecorded"],
  ["debtMinor", "lifetimeBalance"],
  ["lostMinor", "lost"],
  ["unassignedMinor", "credit"],
] as const;

function removeProducts(group: ProductGroup, ids: string[]): ProductGroup {
  return { ...group, products: group.products.filter((product) => !ids.includes(product.id)) };
}

export default function StoreProductGroup({
  group,
  initialOpen,
  view,
  returnTo,
  locale,
  today,
  baseCurrencyCode,
}: Props) {
  const t = useTranslations("orders.products");
  const tArrival = useTranslations("orders.detail.quickArrival");
  const tPayment = useTranslations("orders.detail.storePayment");
  const router = useRouter();
  const { addToast } = useToast();
  const { announceProgression } = useProgressionFeedback();
  const [open, setOpen] = useState(initialOpen);
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [busy, startTransition] = useTransition();
  const [current, applyOptimistic] = useOptimistic(group, (state, update: (value: ProductGroup) => ProductGroup) =>
    update(state),
  );
  const { store, products, debts } = current;
  const eligible = products.filter((product) => !product.deliveryId);
  const selection = eligible.filter((product) => selected.includes(product.id));
  const overdue = view === "pending" ? products.filter((p) => resolveArrivalState(p, today) === "overdue").length : 0;
  const money = (amount: number, currency: string) => formatAmountWithSymbol(amount, currency, locale);
  const canPayStore = debts.some((debt) => debt.debtMinor > 0);
  const bodyId = `products-${store.id}`;

  function mutate(update: (value: ProductGroup) => ProductGroup, submit: () => Promise<{ ok: boolean }>) {
    setDialog(null);
    startTransition(async () => {
      applyOptimistic(update);
      try {
        await submit();
      } catch {
        addToast(t("error"), { variant: "error" });
      } finally {
        startTransition(() => router.refresh());
      }
    });
  }

  function toggleGroup() {
    setOpen(!open);
    setSelected([]);
  }

  function toggleSelection(id: string) {
    if (!selected.length) posthog.capture(POSTHOG_EVENTS.DELIVERY.STORE_SELECTION_STARTED, { store_id: store.id });
    setSelected((previous) => (previous.includes(id) ? previous.filter((value) => value !== id) : [...previous, id]));
  }

  function handlePayment(input: CreateStorePaymentActionInput, product?: ProductRow) {
    const currency = input.currencyCode;
    const credit = input.applyCreditMinor ?? 0;
    const allocated = input.amount + credit - (input.parkedAmountMinor ?? 0);
    mutate(
      (data) => ({
        ...data,
        products: product
          ? data.products.map((row) =>
              row.id === product.id ? { ...row, paid: row.paid + allocated, balance: row.balance - allocated } : row,
            )
          : data.products,
        debts: data.debts.map((debt) =>
          debt.currencyCode === currency
            ? {
                ...debt,
                debtMinor: debt.debtMinor - input.amount,
                openOrderDebtMinor: debt.openOrderDebtMinor - (view === "pending" ? allocated : 0),
                unrecordedPaymentsMinor: debt.unrecordedPaymentsMinor - (view === "received" ? allocated : 0),
                activePaidMinor: debt.activePaidMinor + (view === "pending" ? allocated : 0),
                unassignedMinor: debt.unassignedMinor - credit + (input.parkedAmountMinor ?? 0),
              }
            : debt,
        ),
      }),
      async () => {
        if (product && credit && !input.amount) {
          const result = await applyProductCreditAction({
            storeId: store.id,
            productId: product.id,
            currencyCode: product.currencyCode,
            paymentDate: input.paymentDate,
            amount: credit,
          });
          if (result.ok) announceProgression(result.progression);
          addToast(t(result.ok ? "creditApplied" : "error"), { variant: result.ok ? "success" : "error" });
          return result;
        }
        const result = await createStorePaymentAction(input);
        if (!result.ok) {
          const key = `error.${result.error}` as const;
          addToast(tPayment.has(key) ? tPayment(key) : t("error"), { variant: "error" });
          return result;
        }
        announceProgression(result.progression);
        const parked =
          result.payment.amount - result.payment.allocations.reduce((sum, row) => sum + row.amountMinor, 0);
        addToast(parked > 0 ? t("paymentCredit", { amount: money(parked, result.currencyCode) }) : t("paymentSaved"), {
          variant: "success",
        });
        return result;
      },
    );
  }

  function handleArrival(input: QuickArrivalSubmitInput) {
    const submission = storeArrivalAction({ storeId: store.id, ...input }).then(
      (result) => {
        if (!result.ok) {
          if (result.error === "STALE_PREVIEW") return "STALE_PREVIEW" as const;
          const key = `error.${result.error}`;
          addToast(tArrival.has(key) ? tArrival(key) : t("error"), { variant: "error" });
          return;
        }
        setSelected([]);
        announceProgression(result.progression);
        const settled = formatSettledTotals(result.moneyOutcomes, locale);
        addToast(
          settled
            ? tArrival("settlement.confirmation", { amount: settled })
            : tArrival("toast.success", { count: result.productCount }),
          { variant: "success" },
        );
      },
      () => addToast(t("error"), { variant: "error" }),
    );
    startTransition(async () => {
      applyOptimistic((data) => removeProducts(data, input.productIds));
      if ((await submission) !== "STALE_PREVIEW") startTransition(() => router.refresh());
    });
    return submission;
  }

  function handleReceiveDelivery(deliveryId: string, receivedDate: Date, settleRemainder?: boolean) {
    const ids = products.filter((row) => row.deliveryId === deliveryId).map((row) => row.id);
    mutate(
      (data) => removeProducts(data, ids),
      async () => {
        const result = await markDeliveredAction(deliveryId, receivedDate, settleRemainder);
        if (result.ok) {
          announceProgression(result.progression);
          const settled = formatSettledTotals(result.moneyOutcomes, locale);
          addToast(settled ? tArrival("settlement.confirmation", { amount: settled }) : t("deliveryReceived"), {
            variant: "success",
          });
        } else {
          addToast(t("error"), { variant: "error" });
        }
        return result;
      },
    );
  }

  function handleReady(product: ProductRow) {
    mutate(
      (data) => ({
        ...data,
        products: data.products.map((row) =>
          row.id === product.id
            ? { ...row, readyAtStore: !row.readyAtStore, deliveryState: row.readyAtStore ? "open" : "arrived_at_store" }
            : row,
        ),
      }),
      async () => {
        const result = await setOrderItemArrivedAction(product.id, product.id, !product.readyAtStore);
        if (!result.ok) addToast(t("error"), { variant: "error" });
        return result;
      },
    );
  }

  function handleCancel(product: ProductRow, reason: string, choice: "lost" | "credit") {
    mutate(
      (data) => removeProducts(data, [product.id]),
      async () => {
        const result = await cancelOrderAction(product.id, reason, choice, product.paid);
        if (!result.ok)
          addToast(t(result.error === "PAYMENT_CONFIRMATION_REQUIRED" ? "amountChanged" : "error"), {
            variant: "error",
          });
        else addToast(t("cancelledSuccess"), { variant: "success" });
        return result;
      },
    );
  }

  function handleReopen(product: ProductRow) {
    const deliveryId = product.deliveryId;
    const ids = deliveryId
      ? products.filter((row) => row.deliveryId === deliveryId).map((row) => row.id)
      : [product.id];
    mutate(
      (data) => removeProducts(data, ids),
      async () => {
        if (deliveryId) {
          const result = await reopenDeliveryAction(deliveryId);
          if (!result.ok) {
            addToast(t("error"), { variant: "error" });
            return result;
          }
          const reverted = formatCurrencyTotals(Object.entries(result.revertedSettlements.totalsByCurrency), locale);
          const retained = formatCurrencyTotals(Object.entries(result.revertedSettlements.consumedByCurrency), locale);
          if (reverted) addToast(t("reverted", { amount: reverted }), { variant: "success" });
          if (retained) addToast(t("retained", { amount: retained }), { variant: "neutral" });
          if (!reverted && !retained) addToast(t("reopened"), { variant: "success" });
          return result;
        }
        const result = await reactivateOrderAction(product.id);
        addToast(t(result.ok ? "reopened" : "error"), { variant: result.ok ? "success" : "error" });
        return result;
      },
    );
  }

  return (
    <section className="border-border rounded-[var(--radius-xl)] border bg-[var(--surface)]" aria-busy={busy}>
      <h2>
        <button
          type="button"
          onClick={toggleGroup}
          aria-expanded={open}
          aria-controls={bodyId}
          data-ph-event={
            open ? POSTHOG_EVENTS.ORDER.LIST_STORE_GROUP_COLLAPSED : POSTHOG_EVENTS.ORDER.LIST_STORE_GROUP_EXPANDED
          }
          data-ph-props={JSON.stringify({ store_id: store.id })}
          className="flex min-h-14 w-full items-center gap-3 rounded-[var(--radius-xl)] p-4 text-left focus-visible:outline-2 focus-visible:[outline-color:var(--focus-ring)]"
        >
          {store.logoUrl ? (
            <StoreAvatar store={{ name: store.name, logo: { src: store.logoUrl, aspect: "square" } }} size={32} />
          ) : (
            <StoreAvatar store={{ name: store.name }} size={32} isPerson={store.sellerType === "PERSON"} />
          )}
          <span className="min-w-0 flex-1">
            <span className="block [font-weight:var(--font-weight-title)] break-words">{store.name}</span>
            <span className="text-text-muted block text-sm">
              {t("count", { count: products.length })}
              {overdue > 0 && ` · ${t("overdueCount", { count: overdue })}`}
            </span>
          </span>
          <ChevronDown aria-hidden className={cn("text-text-muted shrink-0", open && "rotate-180")} size={18} />
        </button>
      </h2>
      <div id={bodyId} hidden={!open} className="border-border space-y-4 border-t p-4">
        {open && (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-wrap gap-x-6 gap-y-3">
                {debts.map((debt) => (
                  <div key={debt.currencyCode} className="min-w-32 text-sm">
                    <dl className="space-y-1 tabular-nums">
                      {MONEY_FIELDS.filter(([field]) => debt[field] !== 0 || field === "openOrderDebtMinor").map(
                        ([field, label]) => (
                          <div key={field} className="flex flex-wrap gap-x-2">
                            <dt className="text-text-muted">{t(label)}</dt>
                            <dd>{money(debt[field], debt.currencyCode)}</dd>
                          </div>
                        ),
                      )}
                    </dl>
                    {debt.activeCommittedMinor > 0 && (
                      <ProgressBar
                        className="mt-2"
                        size="xs"
                        label={t("activePaid")}
                        value={(100 * debt.activePaidMinor) / debt.activeCommittedMinor}
                        valueText={t("paidOfTotal", {
                          paid: money(debt.activePaidMinor, debt.currencyCode),
                          total: money(debt.activeCommittedMinor, debt.currencyCode),
                        })}
                      />
                    )}
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || !canPayStore}
                  onClick={() => setDialog({ kind: "payment" })}
                  data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_PAYMENT_OPENED}
                >
                  {t("registerPayment")}
                </Button>
                <Button as="a" size="sm" variant="ghost" href={`/${locale}${ROUTES.stores}/${store.slug}`}>
                  {t("viewStore")}
                </Button>
              </div>
            </div>
            {selection.length > 0 && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => setDialog({ kind: "arrival", products: selection })}
                  data-ph-event={POSTHOG_EVENTS.DELIVERY.QUICK_ARRIVAL_OPENED}
                >
                  {t("arriveSelected", { count: selection.length })}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelected([])}>
                  {t("clearSelection")}
                </Button>
              </div>
            )}
            <ul className="divide-border divide-y">
              {products.map((product) => {
                const canArrive = view === "pending" && !product.deliveryId;
                const from =
                  product.expectedDeliveryFrom && formatDomainShortDate(product.expectedDeliveryFrom, locale);
                const to = product.expectedDeliveryTo && formatDomainShortDate(product.expectedDeliveryTo, locale);
                const window =
                  from && to && from !== to ? t("arrivalRange", { from, to }) : from || to || t("unspecified");
                return (
                  <li key={product.id} className="flex flex-wrap items-start gap-3 py-3">
                    {canArrive && (
                      <Checkbox
                        checked={selected.includes(product.id)}
                        disabled={busy}
                        onChange={() => toggleSelection(product.id)}
                        ariaLabel={t("selectProduct", { name: product.name })}
                      />
                    )}
                    <div className="min-w-0 flex-1 basis-56 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/${locale}${ROUTES.orders}/product/${product.id}?returnTo=${encodeURIComponent(returnTo)}`}
                          className="text-link min-w-0 [font-weight:var(--font-weight-title)] break-words underline-offset-4 hover:underline"
                          data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_OPENED}
                        >
                          {product.name}
                        </a>
                        {product.quantity > 1 && (
                          <span className="text-text-muted text-sm">
                            {t("quantityCount", { count: product.quantity })}
                          </span>
                        )}
                        {product.isEstimated && (
                          <Chip size="sm" variant="neutral">
                            {t("estimated")}
                          </Chip>
                        )}
                        {canArrive && product.readyAtStore && (
                          <Chip size="sm" variant="info">
                            {t("ready")}
                          </Chip>
                        )}
                        {view === "pending" && product.deliveryId && (
                          <Chip size="sm" variant="info">
                            {t("inTransit")}
                          </Chip>
                        )}
                      </div>
                      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        <div>
                          <dt className="text-text-muted">{t("purchaseDate")}</dt>
                          <dd>{formatDomainShortDate(product.purchaseDate, locale)}</dd>
                        </div>
                        <div>
                          <dt className="text-text-muted">{t("arrivalWindow")}</dt>
                          <dd>{window}</dd>
                        </div>
                        <div>
                          <dt className="text-text-muted">{t("paid")}</dt>
                          <dd>{money(product.paid, product.currencyCode)}</dd>
                        </div>
                        <div>
                          <dt className="text-text-muted">{t("balance")}</dt>
                          <dd>{money(view === "cancelled" ? 0 : product.balance, product.currencyCode)}</dd>
                        </div>
                        {view === "cancelled" && product.cancellationDisposition && (
                          <div>
                            <dt className="text-text-muted">{t("disposition")}</dt>
                            <dd>{t(product.cancellationDisposition === "LOST" ? "lost" : "credit")}</dd>
                          </div>
                        )}
                      </dl>
                    </div>
                    <div className="flex flex-wrap items-center gap-1">
                      {view !== "cancelled" && product.balance > 0 && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setDialog({ kind: "payment", product })}
                          data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_PAYMENT_OPENED}
                        >
                          {t("payBalance")}
                        </Button>
                      )}
                      {canArrive && (
                        <>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => setDialog({ kind: "arrival", products: [product] })}
                            data-ph-event={POSTHOG_EVENTS.DELIVERY.QUICK_ARRIVAL_OPENED}
                          >
                            {t("arrived")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            aria-pressed={product.readyAtStore}
                            onClick={() => handleReady(product)}
                          >
                            {t(product.readyAtStore ? "undoReady" : "ready")}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => setDialog({ kind: "cancel", product })}
                            data-ph-event={POSTHOG_EVENTS.ORDER.PRODUCT_CANCEL_OPENED}
                          >
                            {t("cancelProduct")}
                          </Button>
                        </>
                      )}
                      {view === "pending" && product.deliveryId && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            if (product.deliveryId)
                              setDialog({ kind: "receive-delivery", deliveryId: product.deliveryId });
                          }}
                          data-ph-event={POSTHOG_EVENTS.DELIVERY.QUICK_ARRIVAL_OPENED}
                        >
                          {t("arrived")}
                        </Button>
                      )}
                      {view !== "pending" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => setDialog({ kind: "reopen", product })}
                        >
                          {t("reopen")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>
      {dialog?.kind === "payment" && (
        <ProductPaymentDialog
          group={current}
          product={dialog.product}
          today={today}
          view={view}
          baseCurrencyCode={baseCurrencyCode}
          onClose={() => setDialog(null)}
          onSubmit={handlePayment}
        />
      )}
      {dialog?.kind === "arrival" && (
        <QuickArrivalModal
          isOpen
          onClose={() => setDialog(null)}
          subtitle={store.name}
          items={dialog.products.map((p) => ({ id: p.id, orderId: p.id, name: p.name }))}
          alwaysListItems
          initiallySettled={false}
          baseCurrencyCode={baseCurrencyCode}
          locale={locale}
          storeName={store.name}
          onSubmit={handleArrival}
        />
      )}
      {dialog?.kind === "receive-delivery" && (
        <MarkDeliveredModal
          isOpen
          onClose={() => setDialog(null)}
          storeName={store.name}
          allowSettlement
          onSubmit={(date, settleRemainder) => handleReceiveDelivery(dialog.deliveryId, date, settleRemainder)}
        />
      )}
      {dialog?.kind === "cancel" && (
        <ProductCancelDialog
          product={dialog.product}
          locale={locale}
          onClose={() => setDialog(null)}
          onConfirm={handleCancel}
        />
      )}
      {dialog?.kind === "reopen" && (
        <Modal
          isOpen
          onClose={() => setDialog(null)}
          title={t("reopen")}
          subtitle={dialog.product.deliveryId ? t("reopenDelivery") : dialog.product.name}
          tone="warning"
          icon={<RotateCcw aria-hidden />}
          primaryAction={{ label: t("reopen"), onClick: () => handleReopen(dialog.product) }}
          secondaryAction={{ label: t("back"), onClick: () => setDialog(null) }}
        />
      )}
    </section>
  );
}

function ProductPaymentDialog({
  group,
  product,
  today,
  view,
  baseCurrencyCode,
  onClose,
  onSubmit,
}: {
  group: ProductGroup;
  product?: ProductRow;
  today: Date;
  view: ProductView;
  baseCurrencyCode: string | null;
  onClose: () => void;
  onSubmit: (input: CreateStorePaymentActionInput, product?: ProductRow) => void;
}) {
  const t = useTranslations("orders.products");
  const currencies = [
    ...new Set([
      ...group.debts.map((debt) => debt.currencyCode),
      ...group.products.map((p) => p.currencyCode),
      ...(baseCurrencyCode ? [baseCurrencyCode] : []),
    ]),
  ];
  const [currency, setCurrency] = useState(product?.currencyCode ?? currencies[0] ?? "");
  const [amountText, setAmountText] = useState("");
  const [date, setDate] = useState(domainDateToIsoString(today) ?? "");
  const [allocate, setAllocate] = useState(view !== "cancelled");
  const paymentDate = new Date(`${date}T00:00:00.000Z`);
  const credit = product
    ? Math.min(
        product.balance,
        (group.credits ?? []).reduce(
          (sum, c) => sum + (eligibleCredit(c, product, paymentDate) ? c.remainderMinor : 0),
          0,
        ),
      )
    : 0;
  const amount = product ? product.balance - credit : (parseDecimalToMinorUnits(amountText, currency) ?? 0);
  const targets = group.products.filter(
    (row) => row.balance > 0 && row.currencyCode === currency && row.purchaseDate <= paymentDate,
  );
  const capacity = allocate ? targets.reduce((sum, row) => sum + row.balance, 0) : 0;
  const invalid =
    !currency ||
    amount + credit <= 0 ||
    !Number.isFinite(paymentDate.getTime()) ||
    paymentDate > today ||
    Boolean(product && product.purchaseDate > paymentDate);

  function handleSubmit() {
    if (invalid) return;
    onSubmit(
      {
        storeId: group.store.id,
        amount,
        currencyCode: currency,
        paymentDate,
        ...(product
          ? { applyCreditMinor: credit, allocations: [{ orderId: product.id, amountMinor: amount }] }
          : {
              productIds: allocate ? targets.map((row) => row.id) : [],
              parkedAmountMinor: Math.max(0, amount - capacity),
            }),
      },
      product,
    );
  }

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t(product ? "payBalance" : "registerPayment")}
      subtitle={product ? `${product.name} · ${formatAmountWithSymbol(amount, currency)}` : group.store.name}
      icon={<CircleDollarSign aria-hidden />}
      primaryAction={{
        label: t(credit && !amount ? "applyCredit" : "registerPayment"),
        onClick: handleSubmit,
        disabled: invalid,
      }}
      secondaryAction={{ label: t("back"), onClick: onClose }}
    >
      <div className="space-y-3">
        {credit > 0 && <p role="status">{t("creditUsed", { amount: formatAmountWithSymbol(credit, currency) })}</p>}
        {!product && (
          <>
            <div>
              <label htmlFor="store-payment-currency">{t("currency")}</label>
              <Select
                id="store-payment-currency"
                value={currency}
                onChange={setCurrency}
                options={currencies.map((code) => ({ label: code, value: code }))}
              />
            </div>
            <div>
              <label htmlFor="store-payment-amount">{t("amount")}</label>
              <Input
                id="store-payment-amount"
                inputMode="decimal"
                value={amountText}
                onChange={(event) => setAmountText(event.target.value)}
              />
            </div>
            {view !== "cancelled" && (
              <Checkbox checked={allocate} onChange={() => setAllocate(!allocate)} label={t("allocateVisible")} />
            )}
            {amount > capacity && (
              <p className="text-text-muted text-sm">
                {t("paymentCredit", { amount: formatAmountWithSymbol(amount - capacity, currency) })}
              </p>
            )}
          </>
        )}
        <div>
          <label htmlFor="store-payment-date">{t("paymentDate")}</label>
          <Input
            id="store-payment-date"
            type="date"
            value={date}
            max={domainDateToIsoString(today)}
            min={domainDateToIsoString(product?.purchaseDate)}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </div>
    </Modal>
  );
}

function ProductCancelDialog({
  product,
  locale,
  onClose,
  onConfirm,
}: {
  product: ProductRow;
  locale: string;
  onClose: () => void;
  onConfirm: (product: ProductRow, reason: string, choice: "lost" | "credit") => void;
}) {
  const t = useTranslations("orders.products");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<"lost" | "credit" | null>(product.paid ? null : "lost");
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
        onClick: () => {
          if (choice) onConfirm(product, reason, choice);
        },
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
