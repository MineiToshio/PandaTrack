import type { SellerType, StoreStatus } from "../../../../generated/prisma/client";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import { matchesPaymentDue, parsePaymentDue } from "@/lib/orders/paymentDue";
import { resolveProductArrival } from "@/lib/orders/productArrivalWindow";
import { prisma } from "@/lib/prisma";
import { OPEN_PRODUCT_WHERE, readProducts } from "./productQueries";
import { readProductHistory, type HistoryProductKind, type HistoryProductRow } from "./productHistoryQueries";
import { getStoreDebtByCurrency } from "./storePaymentQueries";

export type PendingProductRow = {
  itemId: string;
  name: string;
  quantity: number;
  isCancelled?: boolean;
  deliveryState: ItemDeliveryState;
  unitPrice: number | null;

  allocatedMinor: number;

  orderId: string;

  orderHumanReadableId: string;
  orderDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  orderTotalCost: number;

  orderAllocatedAmountMinor: number;

  orderHasUndetailedMoney: boolean;
  orderItemCount: number;
  currencyCode: string;

  basePagableMinor: number | null;
  /** The price was derived rather than typed; the list marks it with `≈`. */
  isEstimated?: boolean;
};

export type StoreDebtEntry = {
  currencyCode: string;
  debtMinor: number;

  openOrderDebtMinor: number;
  unrecordedPaymentsMinor: number;
};

export type UndetailedOrderPayment = {
  orderId: string;
  humanReadableId: string;
  amountMinor: number;
  currencyCode: string;
};

export type PendingProductsByStoreGroup = {
  store: {
    id: string;
    slug: string;
    name: string;
    logoUrl: string | null;
    sellerType: SellerType;
    status: StoreStatus;
  };

  openOrdersCount: number;
  pendingProducts: PendingProductRow[];
  /**
   * Received and cancelled products, shown after the pending ones when the scope includes them.
   * Selection and store arrival only use pending products. Pay Products loads payable products
   * separately, including received products with a balance.
   */
  historyProducts?: HistoryProductRow[];
  debts: StoreDebtEntry[];

  undetailedByOrder: UndetailedOrderPayment[];
};

export type ProductView = "pending" | "received" | "cancelled";
type StoreListingScope = {
  /** The product states selected by the listing URL. */
  views?: readonly ProductView[];
  stores?: readonly string[];
  productTypes?: readonly string[];
  /** Calendar days (`YYYY-MM-DD`), inclusive. */
  purchaseFrom?: string;
  purchaseTo?: string;
  /** Calendar days (`YYYY-MM-DD`), inclusive: keeps products whose arrival window touches them. */
  arrivalFrom?: string;
  arrivalTo?: string;
  balance?: boolean;
  overdue?: boolean;
  /** Only products waiting at the store. */
  ready?: boolean;
  /** `overdue`, `none` or `YYYY-MM`: open balances by when the money is needed. */
  due?: string;
  /** Calendar days (`YYYY-MM-DD`), inclusive: keeps products with a payment dated in them. */
  paidFrom?: string;
  paidTo?: string;
  fx?: boolean;
  pendingFxIds?: ReadonlySet<string>;
  today: Date;
};

export async function getPendingProductsByStore(
  userId: string,
  scope: StoreListingScope,
): Promise<PendingProductsByStoreGroup[]> {
  const {
    views = ["pending"],
    stores = [],
    productTypes = [],
    balance,
    overdue,
    ready,
    fx,
    pendingFxIds,
    today,
  } = scope;
  const purchaseFrom = dayStart(scope.purchaseFrom);
  const purchaseTo = dayStart(scope.purchaseTo);
  const arrivalFrom = dayStart(scope.arrivalFrom);
  const arrivalTo = dayStart(scope.arrivalTo);
  const paidFrom = dayStart(scope.paidFrom);
  const paidTo = dayStart(scope.paidTo);
  const hasPaidRange = Boolean(paidFrom || paidTo);
  const due = parsePaymentDue(scope.due ?? "");
  // Late, waiting at the store and still to pay are facts about something not received yet, so none
  // of them reads history. A balance or a payment range leaves only cancelled products out: nothing
  // is owed on them, and the spend figures exclude what was paid for them.
  const historyKinds: HistoryProductKind[] =
    overdue || ready || due
      ? []
      : views.filter(
          (view): view is HistoryProductKind =>
            view === "received" || (view === "cancelled" && !balance && !hasPaidRange),
        );

  const [products, history, debts] = await Promise.all([
    views.includes("pending") ? readProducts(userId, OPEN_PRODUCT_WHERE) : [],
    readProductHistory(userId, {
      kinds: historyKinds,
      stores,
      productTypes,
      purchaseFrom,
      purchaseTo,
      paidFrom,
      paidTo,
    }),
    getStoreDebtByCurrency(userId),
  ]);

  type Group = PendingProductsByStoreGroup & { historyProducts: HistoryProductRow[] };
  const groups = new Map<string, Group>();
  function groupOf(store: PendingProductsByStoreGroup["store"]): Group {
    const existing = groups.get(store.id);
    if (existing) return existing;
    const created: Group = {
      store: {
        id: store.id,
        slug: store.slug,
        name: store.name,
        logoUrl: store.logoUrl,
        sellerType: store.sellerType,
        status: store.status,
      },
      openOrdersCount: 0,
      pendingProducts: [],
      historyProducts: [],
      debts: debts.filter((debt) => debt.storeId === store.id),
      undetailedByOrder: [],
    };
    groups.set(store.id, created);
    return created;
  }

  for (const product of products) {
    if (
      (stores.length && !stores.includes(product.storeId)) ||
      (productTypes.length && (product.productTypeKey === null || !productTypes.includes(product.productTypeKey))) ||
      (purchaseFrom && product.purchaseDate < purchaseFrom) ||
      (purchaseTo && product.purchaseDate > purchaseTo) ||
      ((balance || due) && product.balance <= 0) ||
      (ready && product.deliveryState !== "ARRIVED_AT_STORE") ||
      // The product's own window, never the parcel's: it is the one the debt figures read.
      (due && !matchesPaymentDue(product, due, today)) ||
      (hasPaidRange &&
        !product.allocations.some(
          ({ payment }) => (!paidFrom || payment.paymentDate >= paidFrom) && (!paidTo || payment.paymentDate <= paidTo),
        )) ||
      (fx && !pendingFxIds?.has(product.id))
    )
      continue;
    const arrival = resolveProductArrival({ ...product, parcel: product.delivery });
    const row: PendingProductRow = {
      itemId: product.id,
      name: product.name,
      quantity: product.quantity,
      isCancelled: false,
      deliveryState: arrival.deliveryState,
      unitPrice: product.unitPrice,
      allocatedMinor: product.paid,
      orderId: product.batchId,
      orderHumanReadableId: "",
      orderDate: product.purchaseDate,
      expectedDeliveryFrom: arrival.expectedDeliveryFrom,
      expectedDeliveryTo: arrival.expectedDeliveryTo,
      orderTotalCost: product.lineTotal,
      orderAllocatedAmountMinor: product.paid,
      orderHasUndetailedMoney: false,
      orderItemCount: 1,
      currencyCode: product.currencyCode,
      basePagableMinor:
        product.unitPrice === null && product.isEstimated && product.lineTotal === 0 ? null : product.lineTotal,
      isEstimated: product.isEstimated,
    };
    if (
      (overdue && resolveArrivalState(arrival, today) !== "overdue") ||
      !arrivalWindowTouches(row, arrivalFrom, arrivalTo)
    )
      continue;
    groupOf(product.store).pendingProducts.push(row);
  }

  for (const entry of history) {
    const { row } = entry;
    if (
      (balance && (row.totalMinor === null || row.paidMinor >= row.totalMinor)) ||
      (fx && !pendingFxIds?.has(row.itemId)) ||
      !arrivalWindowTouches(entry, arrivalFrom, arrivalTo)
    )
      continue;
    groupOf(entry.store).historyProducts.push(row);
  }

  return [...groups.values()]
    .map((group) => ({
      ...group,
      openOrdersCount: new Set(group.pendingProducts.map((product) => product.orderId)).size,
    }))
    .sort((a, b) => a.store.name.localeCompare(b.store.name));
}

function dayStart(day: string | undefined): Date | null {
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

/**
 * Whether a product's expected arrival window shares at least one day with the requested range. A
 * product with no window at all cannot answer "does it arrive in these days", so a range excludes
 * it; a one-sided window is read as that single day.
 */
function arrivalWindowTouches(
  product: Pick<PendingProductRow, "expectedDeliveryFrom" | "expectedDeliveryTo">,
  from: Date | null,
  to: Date | null,
): boolean {
  if (!from && !to) return true;
  const windowStart = product.expectedDeliveryFrom ?? product.expectedDeliveryTo;
  const windowEnd = product.expectedDeliveryTo ?? product.expectedDeliveryFrom;
  if (!windowStart || !windowEnd) return false;
  return (!to || windowStart <= to) && (!from || windowEnd >= from);
}

export type ProductListingFacets = {
  stores: { id: string; name: string }[];
  productTypeKeys: string[];
};

/** The stores and product types the collector has bought from or in: the Orders filter's choices. */
export async function getProductListingFacets(userId: string): Promise<ProductListingFacets> {
  const [storeRows, typeRows] = await Promise.all([
    prisma.purchasedProduct.findMany({
      where: { userId },
      distinct: ["storeId"],
      select: { store: { select: { id: true, name: true } } },
    }),
    prisma.purchasedProduct.findMany({
      where: { userId, productTypeKey: { not: null } },
      distinct: ["productTypeKey"],
      select: { productTypeKey: true },
    }),
  ]);
  return {
    stores: storeRows.map((row) => row.store).sort((a, b) => a.name.localeCompare(b.name)),
    productTypeKeys: typeRows.flatMap((row) => (row.productTypeKey ? [row.productTypeKey] : [])).sort(),
  };
}
