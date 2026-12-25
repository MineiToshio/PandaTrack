import { isZeroDecimalCurrency } from "@/lib/currency";
import { allocateProducts } from "@/lib/orders/productAllocation";
import { planInitialPaymentSplit, type SplitProduct } from "./initialPaymentSplit";

/** How the collector said what they already paid. */
export type PaidChoice =
  | { kind: "percent"; value: number }
  | { kind: "amount"; amountMinor: number }
  /** At least one cell was typed by hand: the column belongs to the collector from then on. */
  | { kind: "custom" };

/** One product as the column sees it: what it costs, never what was typed as its unit price. */
export type PaidRow = { id: string; lineTotalMinor: number };

const FULL_PERCENT = 100;
const CENTIPERCENT = 100;
/** 0 to 100 with up to two decimals, written with a comma or a dot. */
const PERCENT_PATTERN = /^\d{1,3}(?:[.,]\d{0,2})?$/;

/** Reads a typed percentage. `null` when it is not one from 0 to 100 with up to two decimals. */
export function parsePaidPercent(raw: string): number | null {
  const text = raw.trim();
  if (!PERCENT_PATTERN.test(text)) return null;
  const value = Number(text.replace(",", "."));
  return value <= FULL_PERCENT ? value : null;
}

/**
 * What a choice adds up to before it is split. A percentage is rounded once, on the total and in the
 * currency's own step, so rounding each product never moves the sum. `null` for a hand-made column,
 * whose sum is its cells.
 */
export function resolvePaidTarget(choice: PaidChoice, totalMinor: number, currencyCode: string): number | null {
  if (choice.kind === "custom") return null;
  if (choice.kind === "amount") return choice.amountMinor;
  const step = isZeroDecimalCurrency(currencyCode) ? 100 : 1;
  const centipercent = Math.round(choice.value * CENTIPERCENT);
  const exact = (totalMinor * centipercent) / (FULL_PERCENT * CENTIPERCENT);
  return Math.min(totalMinor, Math.round(exact / step) * step);
}

/**
 * Fills the Paid column. The split is the one the create transaction runs, so the cells always add up
 * to exactly what was paid and none goes over its product. An amount above the total fills nothing:
 * the field names that error, and a full column would look like an accepted payment.
 *
 * A hand-made column is never recalculated, so `custom` returns no cells.
 */
export function fillPaidColumn(rows: PaidRow[], choice: PaidChoice, currencyCode: string): Record<string, number> {
  const payable = rows.filter(({ lineTotalMinor }) => lineTotalMinor > 0);
  const totalMinor = payable.reduce((sum, { lineTotalMinor }) => sum + lineTotalMinor, 0);
  const target = resolvePaidTarget(choice, totalMinor, currencyCode);
  if (target === null) return {};
  const plan =
    target > 0 && target <= totalMinor
      ? planInitialPaymentSplit({
          products: payable.map(({ id, lineTotalMinor }) => ({ key: id, unitPrice: lineTotalMinor, quantity: 1 })),
          advanceMinor: target,
          currencyCode,
        })
      : null;
  const byId = new Map(payable.map(({ id }, index) => [id, plan?.automatic[index] ?? 0]));
  return Object.fromEntries(rows.map(({ id }) => [id, byId.get(id) ?? 0]));
}

/**
 * What each product costs within the purchase total, which is the ceiling of its Paid cell. It differs
 * from price by quantity when the total carries a discount or covers a missing price. Until the prices
 * and the total fit together, each priced product stands on its own price.
 */
export function resolvePaidRows(products: SplitProduct[], totalMinor: number, currencyCode: string): PaidRow[] {
  const ownPrice = products.map(({ key, unitPrice, quantity }) => ({
    id: key,
    lineTotalMinor: unitPrice !== null && Number.isSafeInteger(quantity) && quantity > 0 ? unitPrice * quantity : 0,
  }));
  const isUnpricedLeftOut =
    products.some(({ unitPrice }) => unitPrice === null) &&
    ownPrice.reduce((sum, { lineTotalMinor }) => sum + lineTotalMinor, 0) >= totalMinor;
  if (
    !products.length ||
    isUnpricedLeftOut ||
    products.some(({ quantity }) => !Number.isSafeInteger(quantity) || quantity < 1)
  )
    return ownPrice;
  try {
    const { totals } = allocateProducts(
      totalMinor,
      currencyCode,
      products.map(({ key, unitPrice, quantity }) => ({ id: key, unitPrice, quantity })),
      [],
    );
    return products.map(({ key }, index) => ({ id: key, lineTotalMinor: totals[index] }));
  } catch {
    return ownPrice;
  }
}

/** Share of a product already paid, to one decimal. Only a fully paid product reads 100. */
export function paidShare(paidMinor: number, lineTotalMinor: number): number | null {
  if (paidMinor <= 0 || lineTotalMinor <= 0 || paidMinor > lineTotalMinor) return null;
  if (paidMinor === lineTotalMinor) return FULL_PERCENT;
  return Math.min(99.9, Math.max(0.1, Math.round((paidMinor / lineTotalMinor) * 1000) / 10));
}

/**
 * Whether the column states where every cent went. A loose amount over several products does not: it
 * travels without its split, and the server marks that split as approximate. It does state it when only
 * one product can hold the money, or when the amount pays for everything.
 */
export function isPaidColumnExact(choice: PaidChoice, rows: PaidRow[], paidMinor: number): boolean {
  if (choice.kind !== "amount") return true;
  const payable = rows.filter(({ lineTotalMinor }) => lineTotalMinor > 0);
  return payable.length === 1 || paidMinor === payable.reduce((sum, { lineTotalMinor }) => sum + lineTotalMinor, 0);
}

export type DatedPayment = { amountMinor: number; dateIso: string | null };

/**
 * Splits several payments of different days over the products, one after another. Together
 * they fill the same column one payment of their sum would, and each keeps its own lines. `null` when
 * they do not fit in the purchase.
 */
export function splitDatedPayments(
  payments: DatedPayment[],
  rows: PaidRow[],
  currencyCode: string,
): { cells: Record<string, number>; lines: { id: string; amountMinor: number }[][] } | null {
  const payable = rows.filter(({ lineTotalMinor }) => lineTotalMinor > 0);
  if (!payable.length) return null;
  try {
    const { destinations } = allocateProducts(
      payable.reduce((sum, { lineTotalMinor }) => sum + lineTotalMinor, 0),
      currencyCode,
      payable.map(({ id, lineTotalMinor }) => ({ id, unitPrice: lineTotalMinor, quantity: 1 })),
      payments.map(({ amountMinor }, index) => ({ id: String(index), orderItemId: null, amountMinor })),
    );
    const cells = Object.fromEntries(rows.map(({ id }) => [id, 0]));
    for (const { purchasedProductId, amountMinor } of destinations) cells[purchasedProductId] += amountMinor;
    return {
      cells,
      lines: payments.map((_, index) =>
        destinations
          .filter(({ allocationId }) => allocationId === String(index))
          .map(({ purchasedProductId, amountMinor }) => ({ id: purchasedProductId, amountMinor })),
      ),
    };
  } catch {
    return null;
  }
}
