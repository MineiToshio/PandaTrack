"use client";

import { useTranslations } from "next-intl";
import { formatDomainDate } from "@/lib/domainDate";
import { cn } from "@/lib/styles";

/**
 * The purchase day, with its year. On a search result or a history row it is the answer to "when
 * did I order this", and most of what is found is from earlier years, so the year is never dropped.
 * `compact` is the phone's shape ("Compra 3 mar 2022"), whose slot cannot wrap (FR-05-72).
 *
 * `delivered` is the received product's version: the status leads ("Entregado · compra 3 mar 2022")
 * and the purchase date stays, because the list holds no delivery date to put in its place. It must
 * never read "Entregado el {date}", which would pin the purchase day on the arrival. One short
 * string for both shapes: the long one wrapped a received row to three lines at `lg`.
 */
export function PurchaseDateMeta({
  date,
  locale,
  compact = false,
  delivered = false,
  className,
}: {
  date: Date;
  locale: string;
  compact?: boolean;
  delivered?: boolean;
  className?: string;
}) {
  const t = useTranslations("orderListing");
  const formatted = formatDomainDate(date, locale);
  return (
    <span className={cn("[color:var(--text-muted)]", className)}>
      {delivered
        ? t("storeView.history.deliveredPurchasedOn", { date: formatted })
        : compact
          ? t("storeView.history.purchasedOnShort", { date: formatted })
          : t("storeView.history.purchasedOn", { date: formatted })}
    </span>
  );
}

/**
 * `≈` before a derived price. The glyph is visual only; a screen reader hears "Precio estimado"
 * instead, since "approximately equal to" read aloud means nothing next to an amount.
 */
export function EstimatedMark() {
  const t = useTranslations("orderListing");
  return (
    <>
      <span aria-hidden>≈ </span>
      <span className="sr-only">{t("storeView.estimatedPrice")} </span>
    </>
  );
}

/** "×2" after a product name when it was bought more than once; the price is the product's total. */
export function QuantityMark({ quantity }: { quantity: number }) {
  const t = useTranslations("orderListing");
  if (quantity <= 1) return null;
  return (
    <span className="[color:var(--text-muted)] tabular-nums">
      {" "}
      <span aria-hidden>{t("storeView.quantityShort", { count: quantity })}</span>
      <span className="sr-only">{t("storeView.quantityLabel", { count: quantity })}</span>
    </span>
  );
}
