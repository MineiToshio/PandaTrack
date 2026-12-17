"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import type { HistoryProductKind, HistoryProductRow } from "@/lib/data/orders/productHistoryQueries";
import { StoreHistoryProductCard } from "./StorePendingProductCard";
import { StoreHistoryProductRow } from "./StorePendingProductRow";

type StoreGroupHistorySectionProps = {
  rows: HistoryProductRow[];
  kind: HistoryProductKind;
  layout: "row" | "card";
  locale: string;
  returnTo: string;
  storeName: string;
  showCurrencyCode: boolean;
};

/**
 * One band of a store group's history, after its pending products: "Ya recibidos · 12" or
 * "Cancelados · 2". The heading reuses the column-header eyebrow of the group (mono, uppercase,
 * muted), so the band reads as a section of the same table rather than as a new surface, and the
 * list is labelled by it for a screen reader moving list by list.
 *
 * Every row is rendered: the group is closed until the collector opens it, so the DOM only grows
 * for the store they asked to see.
 */
export default function StoreGroupHistorySection({
  rows,
  kind,
  layout,
  locale,
  returnTo,
  storeName,
  showCurrencyCode,
}: StoreGroupHistorySectionProps) {
  const t = useTranslations("orderListing");
  const headingId = useId();
  if (rows.length === 0) return null;
  return (
    <div className="pt-3">
      <p
        id={headingId}
        className="pb-1 [font-family:var(--font-mono)] [font-size:11px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase"
      >
        {kind === "received"
          ? t("storeView.history.receivedHeading", { count: rows.length })
          : t("storeView.history.cancelledHeading", { count: rows.length })}
      </p>
      <ul role="list" aria-labelledby={headingId} className="flex flex-col">
        {rows.map((product) =>
          layout === "row" ? (
            <StoreHistoryProductRow
              key={product.itemId}
              product={product}
              locale={locale}
              returnTo={returnTo}
              storeName={storeName}
            />
          ) : (
            <StoreHistoryProductCard
              key={product.itemId}
              product={product}
              locale={locale}
              returnTo={returnTo}
              storeName={storeName}
              showCurrencyCode={showCurrencyCode}
            />
          ),
        )}
      </ul>
    </div>
  );
}
