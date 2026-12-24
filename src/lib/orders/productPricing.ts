import { resolveSplitStep } from "./splitPaymentAmount";

export type PricedLine = { unitPrice?: number | null; quantity: number };

function measureUnpriced(totalMinor: number, currencyCode: string, lines: PricedLine[]) {
  const missing = lines.flatMap((line, index) => (line.unitPrice == null ? [index] : []));
  const known = lines.reduce((sum, line) => sum + (line.unitPrice ?? 0) * line.quantity, 0);
  const remainingMinor = totalMinor - known;
  return {
    missing,
    remainingMinor,
    isCovered: remainingMinor >= missing.length * resolveSplitStep(currencyCode),
  };
}

/**
 * Indexes of the unpriced lines when the total cannot give each one at least one currency step.
 *
 * A product may only be stored without a unit price while the purchase total leaves a real amount
 * for it. Below that, the split would store it at zero (which reads as a gift) or eat into a price
 * the collector typed. With every price known there is nothing to cover, whatever the total says.
 */
export function findUncoveredLines(totalMinor: number, currencyCode: string, lines: PricedLine[]): number[] {
  const { missing, isCovered } = measureUnpriced(totalMinor, currencyCode, lines);
  return isCovered ? [] : missing;
}

/**
 * Whether a purchase total of zero contradicts its own lines. Zero is what a purchase made only of
 * gifts costs, so beside a line priced above zero it would store that product as if it were free.
 */
export function isZeroTotalWithPrices(totalMinor: number, lines: PricedLine[]): boolean {
  return totalMinor === 0 && lines.some((line) => (line.unitPrice ?? 0) > 0);
}

/** What the unpriced lines will share, or null when none is missing or the total falls short. */
export function describeUnpricedShare(
  totalMinor: number,
  currencyCode: string,
  lines: PricedLine[],
): { amountMinor: number; count: number } | null {
  const { missing, remainingMinor, isCovered } = measureUnpriced(totalMinor, currencyCode, lines);
  return missing.length && isCovered ? { amountMinor: remainingMinor, count: missing.length } : null;
}
