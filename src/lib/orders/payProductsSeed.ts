import type { PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { domainDateToIsoString } from "@/lib/domainDate";
import type { PayableProduct } from "./payProducts.types";
import { needsSearch } from "./payProductsDraft";
import { getReceivedIds, type ShownStore, type StoreFigure } from "./payProductsShownStore";
import { compareByArrivalAsc } from "./storeViewSort";

/** A product before its balance is worked out, which is always the price minus what was paid. */
export type PayableRow = Omit<PayableProduct, "balanceMinor">;

/** The order of the payment screen: received products last, soonest arrival first. */
export function comparePayableProducts(a: PayableProduct, b: PayableProduct): number {
  return Number(a.isReceived) - Number(b.isReceived) || compareByArrivalAsc(a, b);
}

function listRows({ pendingProducts, historyProducts = [] }: PendingProductsByStoreGroup): PayableRow[] {
  const pending = pendingProducts
    // Money on the purchase that nobody assigned to its products makes this balance unknowable here.
    .filter((row) => !row.isCancelled && !row.orderHasUndetailedMoney)
    .map((row): PayableRow => ({
      id: row.itemId,
      name: row.name,
      quantity: row.quantity,
      currencyCode: row.currencyCode,
      lineTotalMinor: row.basePagableMinor,
      paidMinor: row.allocatedMinor,
      isEstimated: row.isEstimated ?? false,
      canEditPrice: false,
      isReceived: false,
      deliveryState: row.deliveryState,
      purchaseDate: row.orderDate,
      expectedDeliveryFrom: row.expectedDeliveryFrom,
      expectedDeliveryTo: row.expectedDeliveryTo,
    }));
  const received = historyProducts.flatMap((row): PayableRow[] =>
    row.kind === "received" && row.forecast
      ? [
          {
            id: row.itemId,
            name: row.name,
            quantity: row.quantity,
            currencyCode: row.currencyCode,
            lineTotalMinor: row.totalMinor,
            paidMinor: row.paidMinor,
            isEstimated: row.isEstimated,
            canEditPrice: false,
            isReceived: true,
            deliveryState: "delivered",
            purchaseDate: row.orderDate,
            expectedDeliveryFrom: row.forecast.from,
            expectedDeliveryTo: row.forecast.to,
          },
        ]
      : [],
  );
  // Both lists are read apart, so a receipt in between puts a product in the two. Nobody here knows
  // which one is true.
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const { itemId } of [...pendingProducts, ...historyProducts]) {
    if (seen.has(itemId)) repeated.add(itemId);
    seen.add(itemId);
  }
  return [...pending, ...received].filter((row) => !repeated.has(row.id));
}

/** One product read after the list, with what its store held without a product in that currency. */
export type LatestProduct = { product: PayableRow; unassignedMinor: number };

/** The money and the section of a product: what the figures of the store are made of. */
function hasSameFigures(a: PayableRow, b: PayableRow): boolean {
  return (
    a.lineTotalMinor === b.lineTotalMinor &&
    a.paidMinor === b.paidMinor &&
    a.currencyCode === b.currencyCode &&
    a.isReceived === b.isReceived
  );
}

function isUpToDate(
  { debts }: PendingProductsByStoreGroup,
  listed: readonly PayableRow[],
  { product, unassignedMinor }: LatestProduct,
): boolean {
  const row = listed.find(({ id }) => id === product.id);
  const debt = debts.find(({ currencyCode }) => currencyCode === product.currencyCode);
  return row !== undefined && hasSameFigures(row, product) && (debt?.unassignedMinor ?? 0) === unassignedMinor;
}

function addsUp(figures: readonly StoreFigure[], products: readonly PayableProduct[]): boolean {
  const left = new Map(figures.map((figure) => [figure.currencyCode, { ...figure }]));
  for (const { currencyCode, isReceived, balanceMinor } of products) {
    const figure = left.get(currencyCode);
    if (!figure) {
      if (balanceMinor > 0) return false;
    } else if (isReceived) figure.unrecordedMinor -= balanceMinor;
    else figure.owedMinor -= balanceMinor;
  }
  return [...left.values()].every((figure) => figure.owedMinor === 0 && figure.unrecordedMinor === 0);
}

/**
 * What the Orders list already knows about paying one store, by the rules of `getPayableProducts`,
 * so the payment screen opens with it while the server is read. Returns `null` when nothing payable
 * is known. The list may be filtered or mid-change: when its products do not add up to the store's
 * own figures, those are held back until the read. Whether a price can still be edited is only known
 * to the server, so no product offers it.
 *
 * `latest` replaces the list's own product. If they differ, or the money without a product does, the
 * list is out of date and its figures wait too.
 */
export function buildPaySeed(
  group: PendingProductsByStoreGroup,
  today: Date,
  latest: LatestProduct | null = null,
): ShownStore | null {
  const listed = listRows(group);
  const isListCurrent = !latest || isUpToDate(group, listed, latest);
  const rows = latest
    ? [...listed.filter((row) => row.id !== latest.product.id), { ...latest.product, canEditPrice: false }]
    : listed;
  const products = rows
    .map((row): PayableProduct => ({ ...row, balanceMinor: (row.lineTotalMinor ?? 0) - row.paidMinor }))
    .filter(({ lineTotalMinor, balanceMinor }) => (lineTotalMinor === null ? balanceMinor === 0 : balanceMinor > 0))
    .sort(comparePayableProducts);
  if (products.length === 0) return null;

  const figures = group.debts
    .map((debt) => ({
      currencyCode: debt.currencyCode,
      owedMinor: debt.openOrderDebtMinor,
      unrecordedMinor: debt.unrecordedPaymentsMinor,
      unassignedMinor: debt.unassignedMinor ?? 0,
    }))
    .filter((figure) => figure.owedMinor > 0 || figure.unrecordedMinor > 0 || figure.unassignedMinor > 0);
  const hasEveryBalance = addsUp(figures, products);
  return {
    store: { id: group.store.id, name: group.store.name },
    today: domainDateToIsoString(today) ?? "",
    currencies: figures.map(({ currencyCode, owedMinor, unrecordedMinor, unassignedMinor }) => ({
      currencyCode,
      owedMinor: owedMinor + unrecordedMinor,
      unassignedMinor,
    })),
    products,
    figures,
    areFiguresKnown:
      isListCurrent && hasEveryBalance && group.debts.every((debt) => debt.unassignedMinor !== undefined),
    reservedFigures: figures,
    receivedIds: getReceivedIds(products),
    // More products are on their way, so the field is there from the start instead of pushing rows.
    hasSearch: !isListCurrent || !hasEveryBalance || needsSearch(products),
    isUnread: true,
    isFromList: true,
  };
}
