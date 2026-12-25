import { allocateProducts } from "@/lib/orders/productAllocation";

/**
 * One product of the manual form as the split sees it: counted, keyed by its form row, and priced
 * unless the purchase total covers it (`null`).
 */
export type SplitProduct = { key: string; unitPrice: number | null; quantity: number };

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
