import { resolveSplitStep } from "./splitPaymentAmount";

type ProductWeight = { id: string; unitPrice: number | null; quantity: number };

/** A discount or an unknown original price makes the stored cost independent of the unit price. */
export function defaultEditedTotal(
  original: { lineTotal: number; unitPrice: number | null; quantity: number },
  unitPrice: number | null,
  quantity: number,
): number {
  return original.unitPrice !== null &&
    original.unitPrice * original.quantity === original.lineTotal &&
    unitPrice !== null &&
    Number.isSafeInteger(quantity) &&
    quantity > 0
    ? unitPrice * quantity
    : original.lineTotal;
}

type SourceAllocation = {
  id: string;
  orderItemId: string | null;
  amountMinor: number;
  eligibleIds?: ReadonlySet<string>;
};

function checkAmount(value: number, step: number): void {
  if (!Number.isSafeInteger(value) || value < 0 || value % step !== 0) throw new Error("Invalid monetary amount");
}

/** Exact largest remainders. Input order is the stable tie breaker, even above Number's safe product range. */
export function apportion(total: number, weights: number[], step = 1): number[] {
  checkAmount(total, step);
  if (!weights.length) throw new Error("Empty batch");
  weights.forEach((weight) => checkAmount(weight, 1));
  const effective = weights.some(Boolean) ? weights : weights.map(() => 1);
  const sum = effective.reduce((acc, weight) => acc + BigInt(weight), BigInt(0));
  const numerators = effective.map((weight) => BigInt(total / step) * BigInt(weight));
  const shares = numerators.map((value) => Number(value / sum) * step);
  const ranking = numerators.map((value, index) => ({ index, remainder: value % sum }));
  ranking.sort((a, b) => Number(b.remainder - a.remainder) || a.index - b.index);
  const extra = (total - shares.reduce((acc, share) => acc + share, 0)) / step;
  for (let i = 0; i < extra; i++) shares[ranking[i].index] += step;
  return shares;
}

function lineTotals(total: number, items: ProductWeight[], step: number): number[] {
  const prices = items.map(({ unitPrice, quantity }) => {
    if (!Number.isSafeInteger(quantity) || quantity < 1) throw new Error("Invalid quantity");
    if (unitPrice === null) return null;
    checkAmount(unitPrice, step);
    return unitPrice * quantity;
  });
  const missing = prices.filter((price) => price === null).length;
  const known = prices.reduce<number>((sum, price) => sum + (price ?? 0), 0);
  // In a mixed batch the known amounts consume their face value first. Never invent a unit price.
  // With no residual the missing lines would all appear free. Keep the whole split provisional.
  if (missing && known >= total)
    return apportion(
      total,
      items.map(() => 1),
      step,
    );
  const residual = missing ? apportion(total - known, Array(missing).fill(1), step) : [];
  let next = 0;
  return missing
    ? prices.map((price) => price ?? residual[next++])
    : apportion(
        total,
        prices.map((price) => price ?? 0),
        step,
      );
}

/** Products arrive in position order and common allocations in payment date, creation and ID order. */
export function allocateProducts(
  total: number,
  currency: string,
  items: ProductWeight[],
  allocations: SourceAllocation[],
) {
  const step = resolveSplitStep(currency);
  const totals = lineTotals(total, items, step);
  const remaining = totals.slice();
  const destinations: { allocationId: string; purchasedProductId: string; amountMinor: number }[] = [];
  function reserve(allocationId: string, index: number, amountMinor: number): void {
    if (index < 0 || remaining[index] < amountMinor) throw new Error("Allocation exceeds product capacity");
    remaining[index] -= amountMinor;
    if (amountMinor) destinations.push({ allocationId, purchasedProductId: items[index].id, amountMinor });
  }
  for (const allocation of allocations) {
    checkAmount(allocation.amountMinor, step);
    if (!allocation.amountMinor) throw new Error("Empty allocation");
    if (allocation.orderItemId !== null) {
      reserve(
        allocation.id,
        items.findIndex((item) => item.id === allocation.orderItemId),
        allocation.amountMinor,
      );
    }
  }
  // Reserve parcel-bound money before unrestricted advances can consume that capacity.
  const shared = allocations
    .filter((a) => a.orderItemId === null)
    .sort((a, b) => Number(!!b.eligibleIds) - Number(!!a.eligibleIds));
  for (const allocation of shared) {
    const capacity = remaining.map((amount, i) =>
      !allocation.eligibleIds || allocation.eligibleIds.has(items[i].id) ? amount : 0,
    );
    if (allocation.amountMinor > capacity.reduce((sum, amount) => sum + amount, 0)) {
      throw new Error("Allocation exceeds batch capacity");
    }
    apportion(allocation.amountMinor, capacity, step).forEach((amount, index) => reserve(allocation.id, index, amount));
  }
  return { totals, remaining, destinations };
}

/** Pass one source batch and reporting period at a time, in product position order. */
export function allocateConvertedMinor(amounts: number[], rate: number): number[] {
  if (!Number.isFinite(rate) || rate <= 0) throw new Error("Invalid exchange rate");
  const total = amounts.reduce((sum, amount) => sum + amount, 0);
  return apportion(Math.round(total * rate), amounts);
}
