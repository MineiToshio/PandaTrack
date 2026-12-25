import type { PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { domainDateToIsoString } from "@/lib/domainDate";
import type { PayableProduct } from "./payProducts.types";
import { needsSearch } from "./payProductsDraft";
import type { ShownStore, StoreFigure } from "./payProductsShownStore";
import { compareByArrivalAsc } from "./storeViewSort";

type Row = Omit<PayableProduct, "balanceMinor">;

/** The order of the payment screen: received products last, soonest arrival first. */
export function comparePayableProducts(a: PayableProduct, b: PayableProduct): number {
  return Number(a.isReceived) - Number(b.isReceived) || compareByArrivalAsc(a, b);
}

function listRows({ pendingProducts, historyProducts = [] }: PendingProductsByStoreGroup): Row[] {
  const pending = pendingProducts
    // Money on the purchase that nobody assigned to its products makes this balance unknowable here.
    .filter((row) => !row.isCancelled && !row.orderHasUndetailedMoney)
    .map((row): Row => ({
      id: row.itemId,
      name: row.name,
      quantity: row.quantity,
      currencyCode: row.currencyCode,
      lineTotalMinor: row.basePagableMinor,
      paidMinor: row.allocatedMinor,
      isEstimated: row.isEstimated ?? false,
      // A product is in transit exactly while it belongs to a live delivery, which locks its price.
      canEditPrice: row.deliveryState !== "in_transit",
      isReceived: false,
      deliveryState: row.deliveryState,
      purchaseDate: row.orderDate,
      expectedDeliveryFrom: row.expectedDeliveryFrom,
      expectedDeliveryTo: row.expectedDeliveryTo,
    }));
  const received = historyProducts.flatMap((row): Row[] =>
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
  return [...pending, ...received];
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
 * own figures, those are held back until the read.
 */
export function buildPaySeed(group: PendingProductsByStoreGroup, today: Date): ShownStore | null {
  const products = listRows(group)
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
    areFiguresKnown: hasEveryBalance && group.debts.every((debt) => debt.unassignedMinor !== undefined),
    reservedFigures: figures,
    // More products are on their way, so the field is there from the start instead of pushing rows.
    hasSearch: !hasEveryBalance || needsSearch(products),
    isUnread: true,
    isFromList: true,
  };
}
