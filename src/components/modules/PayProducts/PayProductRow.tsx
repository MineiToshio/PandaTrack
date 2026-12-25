"use client";

import { Package } from "lucide-react";
import { useTranslations } from "next-intl";
import type { FocusEvent, KeyboardEvent, MouseEvent } from "react";
import { ArrivalMeta } from "@/app/[locale]/(app)/orders/_components/share/ArrivalMeta";
import { EstimatedMark, QuantityMark } from "@/app/[locale]/(app)/orders/_components/share/ProductListingMeta";
import Checkbox from "@/components/core/Checkbox";
import MoneyAmountInput from "@/components/core/MoneyAmountInput";
import { formatDomainDate } from "@/lib/domainDate";
import type { PayableProduct } from "@/lib/orders/payProducts.types";
import { isRowError, type PayRowStatus } from "@/lib/orders/payProductsDraft";
import { cn } from "@/lib/styles";
import type { MoneyFormatter } from "./payProductsFormat";

/**
 * Desktop grid: product (flexible) | price | left | this payment. Shared with the header strip. Each
 * row is its own grid, so the list sets the two money widths from its longest figures.
 */
export const PAY_ROW_GRID =
  "md:grid md:gap-3.5 md:[grid-template-columns:minmax(0,1fr)_max(104px,var(--pay-price-width,0px))_max(84px,var(--pay-left-width,0px))_128px]";

export function payRowIds(baseId: string, productId: string) {
  const id = `${baseId}-${productId}`;
  return { check: `${id}-check`, status: `${id}-status`, facts: `${id}-facts` };
}

type PayProductRowProps = {
  baseId: string;
  product: PayableProduct;
  status: PayRowStatus;
  /** The amount as written, or `null` while the product is not ticked. */
  raw: string | null;
  today: Date;
  locale: string;
  formatMoney: MoneyFormatter;
  /** What is left, which only states its currency when the store has several. */
  formatRemaining: MoneyFormatter;
  /** The product's own page, for the one row whose way out is there. */
  detailHref: string;
  onToggle: (productId: string) => void;
  onAmountChange: (productId: string, raw: string) => void;
  /** Enter in the amount: done with this row. */
  onAmountDone: () => void;
  onOpenDetail: (href: string) => void;
};

/**
 * One product of the orders list, while paying: the checkbox stands where the package was, and the
 * amount where the price and the state were.
 */
export default function PayProductRow({
  baseId,
  product,
  status,
  raw,
  today,
  locale,
  formatMoney,
  formatRemaining,
  detailHref,
  onToggle,
  onAmountChange,
  onAmountDone,
  onOpenDetail,
}: PayProductRowProps) {
  const t = useTranslations("payProducts");
  const ids = payRowIds(baseId, product.id);
  const isTicked = raw !== null;
  const canTick = status.kind !== "noPrice" && status.kind !== "otherCurrency" && status.kind !== "settled";
  const hasError = isRowError(status);
  const message = describeStatus();

  function describeStatus(): string | null {
    const left = formatMoney(product.balanceMinor, product.currencyCode);
    switch (status.kind) {
      case "idle":
      case "noPrice":
        return null;
      case "changed":
        return t("balanceChanged", { amount: left });
      case "settled":
        return t("settled");
      case "otherCurrency":
        return t("otherCurrency");
      case "full":
        return t("willBePaid");
      case "partial":
        return t("willRemain", { amount: formatMoney(status.leftMinor, product.currencyCode) });
      case "empty":
        return t("amountEmpty");
      case "malformed":
        return status.wholeOnly ? t("amountWholeOnly") : t("amountMalformed");
      case "overBalance":
        return status.canFixPrice
          ? `${t("onlyRemaining", { amount: left })} ${t("fixPrice")}`
          : t("onlyRemaining", { amount: left });
      case "beforePurchase":
        return t("boughtOn", { date: formatDomainDate(product.purchaseDate, locale) });
    }
  }

  const handleDetailClick = (event: MouseEvent<HTMLAnchorElement>) => {
    // A modified click opens the page elsewhere and leaves this screen, and its draft, alone.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpenDetail(detailHref);
  };

  const handleAmountFocus = (event: FocusEvent<HTMLDivElement>) => {
    // The whole figure is selected, so a deposit is typed over it without deleting first.
    if (event.target instanceof HTMLInputElement) event.target.select();
  };

  const handleAmountKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    onAmountDone();
  };

  const price =
    product.lineTotalMinor === null ? (
      t("withoutPrice")
    ) : (
      <span className="whitespace-nowrap">
        {product.isEstimated && <EstimatedMark />}
        {formatMoney(product.lineTotalMinor, product.currencyCode)}
      </span>
    );
  const remaining = formatRemaining(product.balanceMinor, product.currencyCode);

  const name = (
    <span
      className={cn(
        "[display:-webkit-box] overflow-hidden [font-size:var(--text-body)] [line-height:1.25rem] [overflow-wrap:anywhere] [-webkit-box-orient:vertical] [-webkit-line-clamp:2]",
        status.kind === "otherCurrency" || status.kind === "settled"
          ? "[color:var(--text-secondary)]"
          : "[color:var(--text-primary)]",
      )}
    >
      {product.name}
      <QuantityMark quantity={product.quantity} />
    </span>
  );

  const statusLine =
    status.kind === "noPrice" ? (
      <span className="block">
        {product.canEditPrice ? (
          <a
            href={detailHref}
            aria-label={t("noPriceLabel", { name: product.name })}
            onClick={handleDetailClick}
            className="relative inline-block rounded-sm [font-weight:var(--font-weight-medium-body)] [color:var(--accent)] underline-offset-4 before:absolute before:[inset:-6px_-8px_-14px] before:content-[''] hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
          >
            {t("noPrice")}
          </a>
        ) : (
          <span className="[color:var(--text-secondary)]">{t("noPriceLocked")}</span>
        )}
      </span>
    ) : (
      <span id={ids.status} className="block">
        {message ? (
          <span
            className={cn(
              "block",
              status.kind === "full" && "[color:var(--success-chip-text)]",
              (status.kind === "partial" || status.kind === "changed") &&
                "[font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]",
              (status.kind === "otherCurrency" || status.kind === "settled") && "[color:var(--text-secondary)]",
              hasError && "[font-weight:var(--font-weight-medium-body)] [color:var(--destructive-chip-text)]",
            )}
          >
            {message}
          </span>
        ) : (
          <>
            <span className="block [color:var(--text-secondary)] md:hidden">{price}</span>
            <ArrivalMeta
              product={product}
              deliveryState={product.deliveryState}
              today={today}
              locale={locale}
              className="hidden md:inline"
            />
          </>
        )}
        {/* An approximate price stays in sight on a phone, where a status would replace it. */}
        {message && isTicked && product.isEstimated && (
          <span className="block [color:var(--text-secondary)] md:hidden">{price}</span>
        )}
      </span>
    );

  const text = (
    <>
      {name}
      <span className="mt-0.5 block [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] tabular-nums">
        {statusLine}
      </span>
    </>
  );

  return (
    <li
      data-product-id={product.id}
      // Takes the focus when the field that had it goes away.
      tabIndex={-1}
      className={cn(
        "relative flex min-h-16 items-center gap-3 px-4 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
        "after:absolute after:inset-x-4 after:bottom-0 after:h-px after:content-[''] after:[background:var(--border)] last:after:hidden",
        PAY_ROW_GRID,
        isTicked && "state-selected",
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        {canTick ? (
          <>
            <Checkbox
              id={ids.check}
              checked={isTicked}
              ariaLabel={product.quantity > 1 ? `${product.name} ×${product.quantity}` : product.name}
              ariaDescribedById={`${ids.facts} ${ids.status}`}
              onChange={() => onToggle(product.id)}
              className="relative shrink-0 before:absolute before:[inset:-12px] before:content-['']"
            />
            <label htmlFor={ids.check} className="min-w-0 flex-1 cursor-pointer py-1 select-none">
              {text}
            </label>
            <span id={ids.facts} hidden>
              {t("rowFacts", {
                price: formatMoney(product.lineTotalMinor ?? 0, product.currencyCode),
                remaining: formatMoney(product.balanceMinor, product.currencyCode),
              })}
            </span>
          </>
        ) : (
          <>
            <span aria-hidden className="grid size-5 shrink-0 place-items-center [color:var(--text-muted)]">
              {status.kind === "noPrice" ? (
                <Package size={16} />
              ) : (
                <span className="size-5 rounded-[var(--radius-sm)] [border:1.5px_dashed_var(--border-strong)]" />
              )}
            </span>
            <div className="min-w-0 flex-1 py-1">{text}</div>
          </>
        )}
      </div>

      <div className="hidden text-right [font-size:var(--text-body)] [color:var(--text-secondary)] tabular-nums md:block">
        {price}
      </div>
      <div className="hidden text-right [font-size:var(--text-body)] whitespace-nowrap [color:var(--text-secondary)] tabular-nums md:block">
        {status.kind !== "noPrice" && remaining}
      </div>

      <div className="shrink-0 text-right tabular-nums">
        {raw !== null ? (
          <div onFocus={handleAmountFocus} onKeyDown={handleAmountKeyDown} className="ml-auto w-28 md:w-full">
            <MoneyAmountInput
              value={raw}
              onChange={(next) => onAmountChange(product.id, next)}
              error={hasError && status.kind !== "beforePurchase"}
              ariaLabel={t("amountLabel", { name: product.name })}
              describedById={ids.status}
              placeholder="0"
            />
          </div>
        ) : (
          <div className="md:hidden">
            {status.kind === "noPrice" ? (
              <span className="[font-size:var(--text-caption)] [color:var(--text-secondary)]">{t("withoutPrice")}</span>
            ) : (
              <>
                <span className="block [font-size:var(--text-body)] [font-weight:var(--font-weight-medium-body)] whitespace-nowrap [color:var(--text-primary)]">
                  {remaining}
                </span>
                <span className="block [font-size:0.75rem] [line-height:1rem] [color:var(--text-secondary)]">
                  {t("remaining")}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
}
