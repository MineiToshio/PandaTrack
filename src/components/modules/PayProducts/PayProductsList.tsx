"use client";

import { Info, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type CSSProperties } from "react";
import Eyebrow from "@/components/core/Eyebrow";
import Input from "@/components/core/Input";
import type { PayableProduct, PayableStore } from "@/lib/orders/payProducts.types";
import {
  filterProducts,
  getDraftCurrency,
  getUnassignedNotices,
  needsSearch,
  splitReceived,
  type PayDraftView,
  type PayProductsDraft,
} from "@/lib/orders/payProductsDraft";
import { cn } from "@/lib/styles";
import { civilDayToDomainDate } from "./payDate";
import PayProductRow, { PAY_ROW_GRID } from "./PayProductRow";
import { formatFigure, hasManyCurrencies, type MoneyFormatter } from "./payProductsFormat";

type PayProductsListProps = {
  baseId: string;
  store: PayableStore;
  draft: PayProductsDraft;
  view: PayDraftView;
  query: string;
  locale: string;
  formatMoney: MoneyFormatter;
  getDetailHref: (productId: string) => string;
  onQueryChange: (query: string) => void;
  onToggle: (productId: string) => void;
  onAmountChange: (productId: string, raw: string) => void;
  onAmountDone: () => void;
  onOpenDetail: (href: string) => void;
};

export default function PayProductsList({
  baseId,
  store,
  draft,
  view,
  query,
  locale,
  formatMoney,
  getDetailHref,
  onQueryChange,
  onToggle,
  onAmountChange,
  onAmountDone,
  onOpenDetail,
}: PayProductsListProps) {
  const t = useTranslations("payProducts");
  const receivedHeadingId = useId();
  const hasSearch = needsSearch(store.products);
  // A search nobody can see or clear must not hide anything.
  const { visible, hasMatches } = filterProducts(store.products, hasSearch ? query : "", draft);
  const { pending, received } = splitReceived(visible);
  const notices = getUnassignedNotices(store.currencies, getDraftCurrency(draft));
  const rawById = new Map(draft.lines.map((line) => [line.productId, line.raw]));
  const today = civilDayToDomainDate(store.today);

  const formatRemaining = hasManyCurrencies(store) ? formatMoney : formatFigure;

  // In characters of the row's own tabular figures; the two extra are the "≈ " of an estimate.
  const priceChars = Math.max(
    0,
    ...store.products.map(
      ({ lineTotalMinor, currencyCode, isEstimated }) =>
        formatMoney(lineTotalMinor ?? 0, currencyCode).length + (isEstimated ? 2 : 0),
    ),
  );
  const leftChars = Math.max(
    0,
    ...store.products.map(({ balanceMinor, currencyCode }) => formatRemaining(balanceMinor, currencyCode).length),
  );
  const columnWidths = {
    "--pay-price-width": `${priceChars}ch`,
    "--pay-left-width": `${leftChars}ch`,
  } as CSSProperties;

  const renderRow = (product: PayableProduct) => (
    <PayProductRow
      key={product.id}
      baseId={baseId}
      product={product}
      status={view.rows.get(product.id) ?? { kind: "idle" }}
      raw={rawById.get(product.id) ?? null}
      today={today}
      locale={locale}
      formatMoney={formatMoney}
      formatRemaining={formatRemaining}
      detailHref={getDetailHref(product.id)}
      onToggle={onToggle}
      onAmountChange={onAmountChange}
      onAmountDone={onAmountDone}
      onOpenDetail={onOpenDetail}
    />
  );

  return (
    <div style={columnWidths} className="[font-size:var(--text-body)] tabular-nums">
      {notices.map((notice) => (
        <p
          key={notice.currencyCode}
          className="mx-4 mb-3 flex gap-2 rounded-[var(--radius-md)] px-3 py-2 [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [color:var(--text-primary)] [background:color-mix(in_oklch,var(--info)_10%,var(--surface-elevated))] [@container_pay-sheet_(max-height:500px)]:hidden"
        >
          <Info size={16} aria-hidden className="mt-px shrink-0 [color:var(--info-chip-text)]" />
          <span>
            {t(`unassigned.${notice.kind}`, {
              amount: formatMoney(notice.unassignedMinor, notice.currencyCode),
              net: formatMoney(notice.netMinor, notice.currencyCode),
            })}
          </span>
        </p>
      ))}

      <div className="sticky top-0 z-10 [background:var(--surface-elevated)] [border-bottom:1px_solid_var(--border)]">
        {hasSearch && (
          <div className="px-4 pb-2.5 [@container_pay-sheet_(max-height:500px)]:not-focus-within:hidden">
            <Input
              id={`${baseId}-search`}
              type="search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              aria-label={t("search")}
              placeholder={t("search")}
              leadingIcon={<Search size={16} />}
              autoComplete="off"
              enterKeyHint="search"
              inputClassName="max-md:[font-size:16px]"
            />
          </div>
        )}
        {/* The rows say all of this to a screen reader, so the strip is only for the eye. */}
        <div aria-hidden className={cn("hidden items-center px-4 py-2.5", PAY_ROW_GRID)}>
          <Eyebrow className="pl-8">{t("columns.product")}</Eyebrow>
          <Eyebrow className="text-right">{t("columns.price")}</Eyebrow>
          <Eyebrow className="text-right">{t("columns.remaining")}</Eyebrow>
          <Eyebrow tone="accent" className="text-right">
            {t("columns.thisPayment")}
          </Eyebrow>
        </div>
      </div>

      {!hasMatches && (
        <p role="status" className="px-4 py-5 [font-size:var(--text-body)] [color:var(--text-secondary)]">
          {t("noMatches")}
        </p>
      )}
      {pending.length > 0 && (
        <ul aria-label={t("productsLabel", { store: store.store.name })}>{pending.map(renderRow)}</ul>
      )}
      {received.length > 0 && (
        <section aria-labelledby={receivedHeadingId}>
          <h3
            id={receivedHeadingId}
            className={cn(
              "px-4 pt-5 pb-2 [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [font-weight:var(--font-weight-title)] [color:var(--text-secondary)] [border-bottom:1px_solid_var(--border)]",
              pending.length === 0 && "pt-3",
            )}
          >
            {t("receivedHeading")} · {received.length}
          </h3>
          <ul aria-labelledby={receivedHeadingId}>{received.map(renderRow)}</ul>
        </section>
      )}
    </div>
  );
}
