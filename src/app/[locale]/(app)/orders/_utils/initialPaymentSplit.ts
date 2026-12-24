import { allocateProducts } from "@/lib/orders/productAllocation";

/**
 * One product of the manual form as the split sees it: counted, keyed by its form row, and priced
 * unless the purchase total covers it (`null`).
 */
export type SplitProduct = { key: string; unitPrice: number | null; quantity: number };

/** One line of the advance as the create action receives it: the product's 1-based position. */
export type InitialPaymentLine = { position: number; amountMinor: number };

export type InitialPaymentSplitPlan = {
  /** What each product costs, in the same order as the products. The ceiling of its line. */
  capacities: number[];
  /** The automatic split of the advance, in the same order as the products. */
  automatic: number[];
};

/**
 * The automatic split of an advance across the products of a purchase that does not exist yet,
 * computed by the very function the create transaction runs (`allocateProducts`): a shared
 * allocation apportioned by remaining capacity, largest remainder, in the currency's own step. What
 * the form previews is therefore exactly what the write path stores when the collector leaves the
 * split alone.
 *
 * `null` when there is nothing honest to preview: no products, a missing price with no total to cover
 * it, or an advance the products cannot absorb (the form's own validation names that case).
 */
export function planInitialPaymentSplit(input: {
  products: SplitProduct[];
  totalMinor?: number;
  advanceMinor: number;
  currencyCode: string;
}): InitialPaymentSplitPlan | null {
  const { products, advanceMinor, currencyCode } = input;
  if (!products.length || advanceMinor <= 0) return null;
  const items = products.map(({ key, unitPrice, quantity }) => ({ id: key, unitPrice, quantity }));
  const total =
    input.totalMinor ??
    products.reduce<number | null>(
      (sum, { unitPrice, quantity }) => (sum === null || unitPrice === null ? null : sum + unitPrice * quantity),
      0,
    );
  if (total === null) return null;
  try {
    const plan = allocateProducts(total, currencyCode, items, [
      { id: "advance", orderItemId: null, amountMinor: advanceMinor },
    ]);
    const byKey = new Map<string, number>();
    for (const destination of plan.destinations) {
      byKey.set(
        destination.purchasedProductId,
        (byKey.get(destination.purchasedProductId) ?? 0) + destination.amountMinor,
      );
    }
    return { capacities: plan.totals, automatic: products.map(({ key }) => byKey.get(key) ?? 0) };
  } catch {
    return null;
  }
}

export type ManualSplitCheck = {
  /** Sum of every typed amount. */
  assignedMinor: number;
  /** `advance - assigned`: positive while something is left to place, negative when over. */
  remainingMinor: number;
  /** Index of every line typed above its own product's price. */
  overIndexes: number[];
  /** Every typed amount is a valid one (empty counts as zero). */
  allParsed: boolean;
  /** The split can be submitted as it stands. */
  isValid: boolean;
};

/**
 * Checks the collector's own split against the two rules the server enforces too: no line above
 * its product's price, and the lines add up to the advance exactly. `null` amounts are fields
 * holding text that is not a valid amount in this currency.
 */
export function checkManualSplit(input: {
  amounts: (number | null)[];
  capacities: number[];
  advanceMinor: number;
}): ManualSplitCheck {
  const { amounts, capacities, advanceMinor } = input;
  const assignedMinor = amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0);
  const overIndexes = amounts.flatMap((amount, index) => ((amount ?? 0) > capacities[index] ? [index] : []));
  const allParsed = amounts.every((amount) => amount !== null && amount >= 0);
  const remainingMinor = advanceMinor - assignedMinor;
  return {
    assignedMinor,
    remainingMinor,
    overIndexes,
    allParsed,
    isValid: allParsed && overIndexes.length === 0 && remainingMinor === 0,
  };
}

/**
 * The wire payload: one line per product that receives money, keyed by its 1-based position among
 * the products being created. Zero lines are dropped here and nowhere else, because the server
 * refuses a declaration that covers nothing.
 */
export function toInitialPaymentLines(amounts: (number | null)[]): InitialPaymentLine[] {
  return amounts.flatMap((amount, index) =>
    amount !== null && amount > 0 ? [{ position: index + 1, amountMinor: amount }] : [],
  );
}
