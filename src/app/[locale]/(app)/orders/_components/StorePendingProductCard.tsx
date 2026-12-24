"use client";

import { CheckCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import Chip from "@/components/core/Chip";
import { formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import { calculatePaymentSummary } from "@/lib/orders/paymentSummary";
import { cn } from "@/lib/styles";
import { isItemEligibleForDelivery, type ItemDeliveryState } from "@/lib/orders/orderState";
import type { PendingProductRow } from "@/lib/data/orders/pendingProductsByStoreQueries";
import type { HistoryProductRow } from "@/lib/data/orders/productHistoryQueries";
import { ArrivalMeta } from "./share/ArrivalMeta";
import { EstimatedMark, PurchaseDateMeta, QuantityMark } from "./share/ProductListingMeta";
import ProductDetailLink from "./ProductDetail/ProductDetailLink";
import { productEditHref } from "../_utils/productListing";
import OrderItemStateChip from "./share/OrderItemStateChip";
import PendingProductSelectToggle from "./PendingProductSelectToggle";

type StorePendingProductCardProps = {
  product: PendingProductRow;
  locale: string;
  returnTo: string;
  /** Shown in the product modal's header while its detail loads. */
  storeName?: string;
  /**
   * Touch has no hover to reveal a control with, so the tile only exists once the group's own
   * "Seleccionar" strip has been pressed.
   */
  isSelectable: boolean;
  isSelected: boolean;
  isFlaggedIneligible: boolean;
  /** The collector's civil day at UTC midnight, computed on the SERVER. See the desktop row's note. */
  today: Date;
  /** True when this store group holds more than one currency, which is the only case the code earns. */
  showCurrencyCode: boolean;
  /** A search is active: the date slot answers "when did I order this" instead of the arrival. */
  datesByPurchase?: boolean;
  onToggleSelect: (itemId: string, shiftKey: boolean) => void;
};

/**
 * Mobile row for one pending product inside a store group.
 *
 * The anatomy is Material's leading / content / trailing, and every part of it was measured at 375px
 * against the collector's own 66 products before it was drawn:
 *
 * - **The name may take two lines** (`line-clamp-2`). It is the row's whole identity and it used to
 *   be truncated on 43 of the 66 rows: the longest needs 505px and one line here is 275. Two lines
 *   are 550, so almost every name lands whole, and the ones that do not now lose their tail rather
 *   than their middle. This is the wrap-when-the-text-is-the-decision case, against
 *   truncate-when-it-is-secondary; line 2 below is the secondary half and still truncates.
 * - **Line 2 is two fixed slots**, money left and arrival right, never a wrapping run of three or
 *   four things. Widest real pairing measures 238px of the 275 available, so it cannot wrap.
 * - **The state chip is the trailing slot**, top-aligned, and no longer sits inside line 1. It was
 *   competing with the name for the row's most valuable line while carrying, on 61 of 67 rows, the
 *   one value this list is entirely about.
 *
 * The `gap-4` before the trailing slot is load-bearing, not spacing taste: `OrderItemStateChip`
 * buys its 44px target with `after:[inset:-13px]` around an 18px box, so anything under 13px of
 * clearance would put that invisible band on top of the product link's own hit area, and the chip,
 * being later in the DOM, would win it (`interface-patterns.md` §12).
 */
export default function StorePendingProductCard({
  product,
  locale,
  returnTo,
  storeName,
  isSelectable,
  isSelected,
  isFlaggedIneligible,
  today,
  showCurrencyCode,
  datesByPurchase = false,
  onToggleSelect,
}: StorePendingProductCardProps) {
  const t = useTranslations("orderListing");
  // The state this card is CURRENTLY showing, reported by the chip that owns the optimistic toggle.
  const [liveDeliveryState, setLiveDeliveryState] = useState<ItemDeliveryState>(product.deliveryState);
  const editHref = productEditHref(locale, product.itemId, returnTo);
  const base = product.basePagableMinor;
  const money = (amountMinor: number) =>
    showCurrencyCode
      ? formatAmountWithSymbol(amountMinor, product.currencyCode, locale)
      : formatAmountSymbolOnly(amountMinor, product.currencyCode, locale);
  const paidRatio =
    base != null && product.allocatedMinor > 0
      ? calculatePaymentSummary(base, [{ amount: product.allocatedMinor }])
      : null;
  const isPaid = base !== null && product.allocatedMinor >= base;
  const keepsAmountWhole = datesByPurchase || isPaid;

  return (
    <li
      className={cn(
        "flex items-start gap-4 py-2.5 [border-bottom:1px_solid_var(--border)] last:border-b-0",
        isSelected && "state-selected",
      )}
    >
      {isSelectable && (
        <PendingProductSelectToggle
          itemId={product.itemId}
          label={t("storeView.selection.itemAriaLabel", { name: product.name })}
          checked={isSelected}
          selectable={!product.isCancelled && isItemEligibleForDelivery(product.deliveryState)}
          disabledReason={t("storeView.selection.notSelectable")}
          armed
          variant="card"
          onToggle={onToggleSelect}
        />
      )}

      <div className="flex min-w-0 grow flex-col gap-1">
        {/* Line 1: the name, up to two lines, and nothing else competing for it. */}
        <p className="min-w-0 [font-size:var(--text-body)] [color:var(--text-primary)]">
          <ProductDetailLink
            productId={product.itemId}
            name={product.name}
            storeName={storeName}
            listHref={returnTo}
            // `[display:-webkit-box]` is THE display here and must stay the only one: a stray `block`
            // beside it silently wins on source order and takes the clamp with it, which renders as
            // names running to three and four lines with nothing in the class list looking wrong.
            // Guarded in the card's test rather than left to review.
            //
            // A clamped box, not an `inline-flex` that truncates. The hit area
            // still needs the `::before` for the one-line case (22px of text is under the touch
            // floor); with two lines the box is already 44px and the pseudo only adds clearance.
            // The expansion stays vertical and asymmetric, sized to the space that actually exists:
            // 10px of the row's own top padding above, the 4px inter-line gap below, and it stops
            // there because line 2 carries its own controls directly underneath.
            className="relative [display:-webkit-box] overflow-hidden [-webkit-box-orient:vertical] [-webkit-line-clamp:2] before:absolute before:[inset:-10px_0_-4px] before:content-[''] hover:[color:var(--text-secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
          >
            {product.name}
            <QuantityMark quantity={product.quantity} />
          </ProductDetailLink>
          {isFlaggedIneligible && (
            <Chip variant="warning" size="sm" className="mt-1">
              {t("storeView.selection.ineligibleRow")}
            </Chip>
          )}
        </p>

        {/* Line 2: money left, arrival right. Two slots, always the same two, never a wrap. A search
            result is the exception: its slots are the amount and the dated purchase, the two halves
            of the answer, so neither may be cut. They wrap onto a second line instead when a narrow
            screen or enlarged text cannot hold both. So does a settled row, whose chip would
            otherwise push the price into an ellipsis next to a dated arrival. */}
        <div
          className={cn(
            "flex min-w-0 items-center justify-between gap-2.5 [font-size:var(--text-caption)] [color:var(--text-secondary)] tabular-nums",
            keepsAmountWhole && "flex-wrap gap-y-0.5",
          )}
        >
          <span
            className={cn(
              "flex items-center gap-1.5",
              keepsAmountWhole ? "shrink-0 whitespace-nowrap" : "min-w-0 truncate",
            )}
          >
            {base == null ? (
              <a href={editHref} className="[color:var(--accent)] underline-offset-4 hover:underline">
                {t("storeView.addPrice")}
              </a>
            ) : !isPaid && paidRatio ? (
              // One string rather than price + gap + percentage: "24% pagado" is 79px of a 275px
              // line, and the word repeats on every priced row. The figure keeps the precision a
              // 34px bar could not carry anyway.
              <span className={cn(!keepsAmountWhole && "truncate")}>
                {product.isEstimated && <EstimatedMark />}
                {t("storeView.priceWithPaidPercent", {
                  price: money(base),
                  pct: paidRatio.paymentPercentage,
                })}
              </span>
            ) : (
              <span className={cn(!keepsAmountWhole && "truncate")}>
                {product.isEstimated && <EstimatedMark />}
                {money(base)}
              </span>
            )}

            {isPaid && (
              <Chip variant="success" size="sm" icon={<CheckCircle width={11} height={11} aria-hidden />}>
                {t("storeView.settled")}
              </Chip>
            )}
          </span>

          {/* The one piece of line 2 that must not wrap. An overdue row is the CHEAPEST case here,
              not the most expensive: "Atrasado 17 días" replaces "Llega 20 sep a 31 oct" rather
              than joining it, so the widest string this slot can hold is a future irregular window. */}
          {datesByPurchase ? (
            <PurchaseDateMeta date={product.orderDate} locale={locale} compact className="shrink-0 whitespace-nowrap" />
          ) : (
            <ArrivalMeta
              product={product}
              deliveryState={liveDeliveryState}
              today={today}
              locale={locale}
              className="shrink-0 whitespace-nowrap"
            />
          )}
        </div>
      </div>

      {/* Trailing slot. It steps aside entirely while selecting: marking one product at a time and
          marking several at once are the same decision, and offering both on one row is what made
          this row crowded in the first place. The row's height does not change either way. */}
      {!isSelectable && (
        <span className="shrink-0 pt-0.5">
          <OrderItemStateChip
            orderId={product.itemId}
            itemId={product.itemId}
            initialState={product.deliveryState}
            lockedByCancellation={Boolean(product.isCancelled)}
            // This card only ever renders below `lg` and it is a list of PENDING products, so
            // "Pendiente en tienda" is the value 61 of 67 rows carry. Below `md` those rows keep
            // the control and drop the words; "Listo en tienda", the state worth scanning for,
            // keeps them.
            labelDisplay="exceptional"
            onStateChange={setLiveDeliveryState}
          />
        </span>
      )}
    </li>
  );
}

type StoreHistoryProductCardProps = {
  product: HistoryProductRow;
  locale: string;
  returnTo: string;
  storeName?: string;
  showCurrencyCode: boolean;
};

/**
 * Mobile row for a received or cancelled product: the pending card's two lines, minus everything
 * that acts. There is no selection tile and no trailing state chip; the band heading above it
 * ("Ya recibidos · 3") already says the state in words, and dropping the chip is what gives line 2
 * the width for the amount AND the dated purchase at 320px.
 */
export function StoreHistoryProductCard({
  product,
  locale,
  returnTo,
  storeName,
  showCurrencyCode,
}: StoreHistoryProductCardProps) {
  const t = useTranslations("orderListing");
  const total = product.totalMinor;
  const money = (amountMinor: number) =>
    showCurrencyCode
      ? formatAmountWithSymbol(amountMinor, product.currencyCode, locale)
      : formatAmountSymbolOnly(amountMinor, product.currencyCode, locale);
  const isReceived = product.kind === "received";
  const paidRatio =
    isReceived && total != null && product.paidMinor > 0
      ? calculatePaymentSummary(total, [{ amount: product.paidMinor }])
      : null;
  const isPaid = isReceived && total !== null && product.paidMinor >= total;

  return (
    <li className="flex items-start gap-4 py-2.5 [border-bottom:1px_solid_var(--border)] last:border-b-0">
      <div className="flex min-w-0 grow flex-col gap-1">
        <p className="min-w-0 [font-size:var(--text-body)] [color:var(--text-primary)]">
          <ProductDetailLink
            productId={product.itemId}
            name={product.name}
            storeName={storeName}
            listHref={returnTo}
            fromHistory
            className="relative [display:-webkit-box] overflow-hidden [-webkit-box-orient:vertical] [-webkit-line-clamp:2] before:absolute before:[inset:-10px_0_-4px] before:content-[''] hover:[color:var(--text-secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
          >
            {product.name}
            <QuantityMark quantity={product.quantity} />
          </ProductDetailLink>
        </p>

        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2.5 gap-y-0.5 [font-size:var(--text-caption)] [color:var(--text-secondary)] tabular-nums">
          {/* The amount and the dated purchase are the answer, so neither truncates: when both do
              not fit (enlarged text) the date wraps below. "Saldado" is its icon here rather than
              the chip, which is what keeps both on one line at 320px. */}
          <span className="flex shrink-0 items-center gap-1.5 whitespace-nowrap">
            {total == null ? (
              <a
                href={productEditHref(locale, product.itemId, returnTo)}
                className="[color:var(--accent)] underline-offset-4 hover:underline"
              >
                {t("storeView.addPrice")}
              </a>
            ) : (
              <span>
                {product.isEstimated && <EstimatedMark />}
                {!isPaid && paidRatio
                  ? t("storeView.priceWithPaidPercent", { price: money(total), pct: paidRatio.paymentPercentage })
                  : money(total)}
              </span>
            )}
            {isPaid && (
              <span className="inline-flex [color:var(--success-chip-text)]" title={t("storeView.settled")}>
                <CheckCircle width={13} height={13} aria-hidden />
                <span className="sr-only">{t("storeView.settled")}</span>
              </span>
            )}
          </span>
          <PurchaseDateMeta
            date={product.orderDate}
            locale={locale}
            compact
            delivered={isReceived}
            className="shrink-0 whitespace-nowrap"
          />
        </div>
      </div>
    </li>
  );
}
