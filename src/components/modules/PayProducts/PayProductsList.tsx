"use client";

import { Info, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, type CSSProperties } from "react";
import Eyebrow from "@/components/core/Eyebrow";
import Input from "@/components/core/Input";
import type { PayableProduct } from "@/lib/orders/payProducts.types";
import {
  filterProducts,
  getDraftCurrency,
  getUnassignedNotices,
  groupSections,
  isSettled,
  type HeldRows,
  type PayDraftView,
  type PayProductsDraft,
  type UnassignedNotice,
} from "@/lib/orders/payProductsDraft";
import type { ShownStore } from "@/lib/orders/payProductsShownStore";
import { cn } from "@/lib/styles";
import { civilDayToDomainDate } from "./payDate";
import PayProductRow, { PAY_ROW_GRID } from "./PayProductRow";
import { formatFigure, hasManyCurrencies, type MoneyFormatter } from "./payProductsFormat";

type PayProductsListProps = {
  baseId: string;
  store: ShownStore;
  draft: PayProductsDraft;
  view: PayDraftView;
  query: string;
  heldRows: HeldRows;
  /** Products may still be on their way: false once the read has landed or failed. */
  isLoadingMore: boolean;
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
  heldRows,
  isLoadingMore,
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
  const headingId = useId();
  const { hasSearch } = store;
  // A search nobody can see or clear must not hide anything.
  const { visible, hasMatches } = filterProducts(store.products, hasSearch ? query : "", draft, heldRows);
  const visibleIds = new Set(visible.map((product) => product.id));
  const sections = groupSections(store.products, store.receivedIds).map((section) => ({
    ...section,
    products: section.products.filter((product) => visibleIds.has(product.id)),
  }));
  const firstShown = sections.findIndex((section) => section.products.length > 0);

  // A notice above the rows keeps the space it opened with, and one that turns up later goes below:
  // either way no row moves under the collector's finger.
  const paymentCurrency = getDraftCurrency(draft);
  const notices = store.areFiguresKnown ? getUnassignedNotices(store.figures, paymentCurrency) : [];
  const reservedNotices = getUnassignedNotices(store.reservedFigures, paymentCurrency);
  const findNotice = (list: UnassignedNotice[], currencyCode: string) =>
    list.find((notice) => notice.currencyCode === currencyCode);
  const lateNotices = notices.filter((notice) => !findNotice(reservedNotices, notice.currencyCode));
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

  const renderNotice = (notice: UnassignedNotice, className?: string) => (
    <p
      key={notice.currencyCode}
      className={cn(
        "mx-4 mb-3 flex gap-2 rounded-[var(--radius-md)] px-3 py-2 [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [color:var(--text-primary)] [background:color-mix(in_oklch,var(--info)_10%,var(--surface-elevated))] [@container_pay-sheet_(max-height:500px)]:hidden",
        className,
      )}
    >
      <Info size={16} aria-hidden className="mt-px shrink-0 [color:var(--info-chip-text)]" />
      <span>
        {t(`unassigned.${notice.kind}`, {
          amount: formatMoney(notice.unassignedMinor, notice.currencyCode),
          net: formatMoney(notice.netMinor, notice.currencyCode),
        })}
      </span>
    </p>
  );

  return (
    <div style={columnWidths} className="[font-size:var(--text-body)] tabular-nums">
      {reservedNotices.map((reserved) => {
        const notice = findNotice(notices, reserved.currencyCode);
        return renderNotice(notice ?? reserved, notice ? undefined : "invisible");
      })}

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

      {sections.map(({ isReceived, title, products }, index) => {
        if (products.length === 0) return null;
        // A section never changes its position nor its elements, so its rows keep their fields and the focus.
        const id = `${headingId}-${index}`;
        // The list starts with what is still to come, which needs no title.
        const hasTitle = isReceived || index > 0 || title !== "pending";
        return (
          <section key={id} aria-labelledby={hasTitle ? id : undefined}>
            {hasTitle && (
              <h3
                id={id}
                className={cn(
                  "px-4 pt-5 pb-2 [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [font-weight:var(--font-weight-title)] [color:var(--text-secondary)] [border-bottom:1px_solid_var(--border)]",
                  index === firstShown && "pt-3",
                )}
              >
                {t(`${title}Heading`)} · {products.filter((product) => !isSettled(product)).length}
              </h3>
            )}
            <ul
              aria-labelledby={hasTitle ? id : undefined}
              aria-label={hasTitle ? undefined : t("productsLabel", { store: store.store.name })}
            >
              {products.map(renderRow)}
            </ul>
          </section>
        );
      })}
      {/* Below the rows that stay ticked, so nothing moves when it goes away. */}
      {!hasMatches && (
        <p role="status" className="px-4 py-5 [font-size:var(--text-body)] [color:var(--text-secondary)]">
          {/* The product may be among those still on their way. */}
          {isLoadingMore ? t("loading") : t("noMatches")}
        </p>
      )}
      {lateNotices.map((notice) => renderNotice(notice, "mt-3"))}
    </div>
  );
}
