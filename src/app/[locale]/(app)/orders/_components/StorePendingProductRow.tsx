"use client";

import { CheckCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import Chip from "@/components/core/Chip";
import ProgressBar from "@/components/core/ProgressBar";
import { formatAmountWithSymbol } from "@/lib/currency";
import { calculatePaymentSummary } from "@/lib/orders/paymentSummary";
import { cn } from "@/lib/styles";
import { isItemEligibleForDelivery, type ItemDeliveryState } from "@/lib/orders/orderState";
import type { PendingProductRow } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { ArrivalMeta } from "./share/ArrivalMeta";
import ProductDetailLink from "./ProductDetail/ProductDetailLink";
import { productEditHref } from "../_utils/productListing";
import OrderItemStateChip from "./share/OrderItemStateChip";
import PendingProductSelectToggle from "./PendingProductSelectToggle";

/** Desktop grid: Producto (flexible) | Precio | Estado | Pagado. Shared with the header row. */
export const STORE_PRODUCT_ROW_GRID = "[grid-template-columns:minmax(0,1fr)_120px_150px_140px]";

/**
 * The tile's box and the gap that follows it, reused verbatim by the column-header strip so its
 * master checkbox indents by exactly the same amount and "Producto" keeps sitting over the names.
 */
export const STORE_PRODUCT_TILE_BOX = "h-8 w-8";
export const STORE_PRODUCT_TILE_GAP = "gap-2.5";

type StorePendingProductRowProps = {
  product: PendingProductRow;
  locale: string;
  returnTo: string;
  /** Shown in the product modal's header while its detail loads. */
  storeName?: string;
  isSelected: boolean;
  /** True once the group has a live selection: the tiles stop waiting for hover. */
  isArmed: boolean;
  /** Server said this product was no longer eligible when the last batch was refused. */
  isFlaggedIneligible: boolean;
  /**
   * The collector's civil day at UTC midnight, computed on the SERVER from their timezone. Never
   * derived here: a client-side `new Date()` would disagree with the server render (hydration) and
   * would carry a wall-clock time into a comparison against midnight-UTC domain dates.
   */
  today: Date;
  onToggleSelect: (itemId: string, shiftKey: boolean) => void;
};

export default function StorePendingProductRow({
  product,
  locale,
  returnTo,
  storeName,
  isSelected,
  isArmed,
  isFlaggedIneligible,
  today,
  onToggleSelect,
}: StorePendingProductRowProps) {
  const t = useTranslations("orderListing");
  // The delivery state the row is CURRENTLY showing, which is the chip's optimistic one and not the
  // server prop: pressing "Marcar como listo en tienda" answers the arrival prediction on the spot,
  // and until the page revalidates `product.deliveryState` still says `open`. The chip reports every
  // transition, the rollback included, so this never lags behind a refusal.
  const [liveDeliveryState, setLiveDeliveryState] = useState<ItemDeliveryState>(product.deliveryState);
  const editHref = productEditHref(locale, product.itemId, returnTo);
  const base = product.basePagableMinor;
  const paidRatio =
    base != null && product.allocatedMinor > 0
      ? calculatePaymentSummary(base, [{ amount: product.allocatedMinor }])
      : null;
  const isPaid = base !== null && product.allocatedMinor >= base;

  return (
    <li
      className={cn(
        "grid items-center gap-3 py-3 [border-bottom:1px_solid_var(--border)] last:border-b-0",
        STORE_PRODUCT_ROW_GRID,
        isSelected && "state-selected",
      )}
    >
      <div className={cn("flex min-w-0 items-center", STORE_PRODUCT_TILE_GAP)}>
        <PendingProductSelectToggle
          itemId={product.itemId}
          label={t("storeView.selection.itemAriaLabel", { name: product.name })}
          checked={isSelected}
          selectable={!product.isCancelled && isItemEligibleForDelivery(product.deliveryState)}
          disabledReason={t("storeView.selection.notSelectable")}
          armed={isArmed}
          variant="row"
          onToggle={onToggleSelect}
        />
        <div className="min-w-0">
          {/* Line 1 carries the name and, at most, the ineligible flag. The arrival state has no
              pill of its own: it is line 2's text, so the two can never compete for this line. */}
          <p className="flex min-w-0 items-center gap-1.5 [font-size:var(--text-body)] [color:var(--text-primary)]">
            <ProductDetailLink
              productId={product.itemId}
              name={product.name}
              storeName={storeName}
              listHref={returnTo}
              // The name is the row's primary identifier and opens the product modal over the list.
              // It is NOT inside the select toggle's `<label>`, so no invalid markup is created. No
              // hit-area expansion: this row only renders from `lg` up; the touch surface is
              // `StorePendingProductCard`, and the expansion lives there.
              className="inline-flex min-w-0 items-center gap-1 rounded-sm hover:[color:var(--text-secondary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
            >
              <span className="min-w-0 truncate">{product.name}</span>
            </ProductDetailLink>
            {isFlaggedIneligible && (
              <Chip variant="warning" size="sm">
                {t("storeView.selection.ineligibleRow")}
              </Chip>
            )}
          </p>
          <ArrivalMeta
            product={product}
            deliveryState={liveDeliveryState}
            today={today}
            locale={locale}
            className="[font-size:var(--text-caption)]"
          />
        </div>
      </div>

      <div className="text-right [font-size:var(--text-caption)] [color:var(--text-secondary)] tabular-nums">
        {base != null ? (
          formatAmountWithSymbol(base, product.currencyCode, locale)
        ) : (
          <a href={editHref} className="[color:var(--accent)] underline-offset-4 hover:underline">
            {t("storeView.addPrice")}
          </a>
        )}
      </div>

      <div className="flex justify-center">
        <OrderItemStateChip
          orderId={product.itemId}
          itemId={product.itemId}
          initialState={product.deliveryState}
          lockedByCancellation={Boolean(product.isCancelled)}
          onStateChange={setLiveDeliveryState}
        />
      </div>

      <div className="group flex items-center justify-end gap-2">
        {isPaid ? (
          <Chip variant="success" size="sm" icon={<CheckCircle width={11} height={11} aria-hidden />}>
            {t("storeView.settled")}
          </Chip>
        ) : paidRatio ? (
          <>
            <ProgressBar
              value={paidRatio.paymentPercentage}
              size="xs"
              label={t("card.paymentBarLabel")}
              valueText={t("card.paymentBarValueText", {
                paid: formatAmountWithSymbol(product.allocatedMinor, product.currencyCode, locale),
                total: formatAmountWithSymbol(base ?? 0, product.currencyCode, locale),
                pct: paidRatio.paymentPercentage,
              })}
              className="w-[44px]"
            />
            <span className="[font-size:var(--text-caption)] [color:var(--text-secondary)] tabular-nums">
              {t("card.paymentPercentage", { pct: paidRatio.paymentPercentage })}
            </span>
          </>
        ) : null}
      </div>
    </li>
  );
}
