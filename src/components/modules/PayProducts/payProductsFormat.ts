import { formatAmount, formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import type { PayableStore } from "@/lib/orders/payProducts.types";

export type MoneyFormatter = (minorUnits: number, currencyCode: string) => string;

export function hasManyCurrencies(store: PayableStore): boolean {
  // What is owed counts too: products of another currency may still be on their way to the screen.
  const owed = store.currencies.filter((entry) => entry.owedMinor > 0);
  return new Set([...store.products, ...owed].map((entry) => entry.currencyCode)).size > 1;
}

/** The ISO code only earns its space when the store holds more than one currency. */
export function createMoneyFormatter(store: PayableStore | null, locale: string): MoneyFormatter {
  const format = store && hasManyCurrencies(store) ? formatAmountWithSymbol : formatAmountSymbolOnly;
  return (minorUnits, currencyCode) => keepTogether(format(minorUnits, currencyCode, locale));
}

/** "S/ 1,904.00" must never break after its symbol at the end of a line. */
export function keepTogether(text: string): string {
  return text.replaceAll(" ", "\u00a0");
}

/** The figure alone ("1,904.00"), for a column whose neighbour already states the currency. */
export function formatFigure(minorUnits: number, currencyCode: string): string {
  return formatAmount(minorUnits, currencyCode).replace(` ${currencyCode}`, "");
}

export function formatNames(names: readonly string[], locale: string): string {
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(names);
}
