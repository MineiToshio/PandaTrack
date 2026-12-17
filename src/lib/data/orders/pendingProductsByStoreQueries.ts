import type { SellerType, StoreStatus } from "../../../../generated/prisma/client";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import { prisma } from "@/lib/prisma";
import { readProducts } from "./productQueries";
import { getStoreDebtByCurrency, type StoreDebtRow } from "./storePaymentQueries";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
export type PendingProductRow = {
  itemId: string;
  name: string;
  quantity: number;
  isCancelled?: boolean;
  deliveryState: ItemDeliveryState;
  unitPrice: number | null;

  allocatedMinor: number;

  paidDeclared: boolean;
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
};

export type StoreDebtEntry = {
  currencyCode: string;
  debtMinor: number;

  openOrderDebtMinor: number;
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
  debts: StoreDebtEntry[];

  undetailedByOrder: UndetailedOrderPayment[];
};

export type ProductView = "pending" | "received" | "cancelled";
export async function getProductsByStore(userId: string, view: ProductView = "pending", search = "") {
  const query = search.trim();
  // The store debts are independent of the listing filter, so both reads run at once.
  const [products, debts] = await Promise.all([
    readProducts(userId, {
      ...(view === "cancelled"
        ? { cancelledAt: { not: null } }
        : {
            cancelledAt: null,
            deliveryItems: { [view === "received" ? "some" : "none"]: { delivery: { status: "DELIVERED" } } },
          }),
      ...(query
        ? {
            OR: [
              { name: { contains: query, mode: "insensitive" } },
              { store: { name: { contains: query, mode: "insensitive" } } },
            ],
          }
        : {}),
    }),
    getStoreDebtByCurrency(userId),
  ]);
  type Group = {
    store: PendingProductsByStoreGroup["store"];
    products: typeof products;
    debts: StoreDebtRow[];
  };
  const groups = new Map<string, Group>();
  for (const p of products) {
    const group: Group = groups.get(p.storeId) ?? {
      store: p.store,
      products: [],
      debts: debts.filter((d) => d.storeId === p.storeId),
    };
    group.products.push(p);
    groups.set(p.storeId, group);
  }
  return [...groups.values()].sort((a, b) => a.store.name.localeCompare(b.store.name));
}

type StoreListingScope = {
  view?: ProductView;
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
  fx?: boolean;
  pendingFxIds?: ReadonlySet<string>;
  today: Date;
};

export async function getPendingProductsByStore(
  userId: string,
  scope: StoreListingScope,
): Promise<PendingProductsByStoreGroup[]> {
  const { view, stores = [], productTypes = [], balance, overdue, fx, pendingFxIds, today } = scope;
  const purchaseFrom = dayStart(scope.purchaseFrom);
  const purchaseTo = dayStart(scope.purchaseTo);
  const arrivalFrom = dayStart(scope.arrivalFrom);
  const arrivalTo = dayStart(scope.arrivalTo);
  return (await getProductsByStore(userId, view))
    .filter(({ store }) => !stores.length || stores.includes(store.id))
    .flatMap(({ store, products, debts }) => {
      const pendingProducts = products
        .filter(
          (product) =>
            (!productTypes.length ||
              (product.productTypeKey !== null && productTypes.includes(product.productTypeKey))) &&
            (!purchaseFrom || product.purchaseDate >= purchaseFrom) &&
            (!purchaseTo || product.purchaseDate <= purchaseTo) &&
            (!balance || product.balance > 0) &&
            (!fx || pendingFxIds?.has(product.id)),
        )
        .map((product): PendingProductRow => ({
          itemId: product.id,
          name: product.name,
          quantity: product.quantity,
          isCancelled: Boolean(product.cancelledAt),
          deliveryState:
            product.deliveryState === "ARRIVED_AT_STORE"
              ? "arrived_at_store"
              : mapToItemDeliveryState(product.deliveryState),
          unitPrice: product.unitPrice,
          allocatedMinor: product.paid,
          paidDeclared: false,
          orderId: product.batchId,
          orderHumanReadableId: "",
          orderDate: product.purchaseDate,
          expectedDeliveryFrom:
            product.deliveryState === "IN_TRANSIT"
              ? (product.delivery?.expectedArrivalFrom ?? null)
              : product.expectedDeliveryFrom,
          expectedDeliveryTo:
            product.deliveryState === "IN_TRANSIT"
              ? (product.delivery?.expectedArrivalTo ?? null)
              : product.expectedDeliveryTo,
          orderTotalCost: product.lineTotal,
          orderAllocatedAmountMinor: product.paid,
          orderHasUndetailedMoney: false,
          orderItemCount: 1,
          currencyCode: product.currencyCode,
          basePagableMinor:
            product.unitPrice === null && product.isEstimated && product.lineTotal === 0 ? null : product.lineTotal,
        }))
        .filter(
          (product) =>
            (!overdue ||
              resolveArrivalState({ ...product, isParcelWindow: product.deliveryState === "in_transit" }, today) ===
                "overdue") &&
            arrivalWindowTouches(product, arrivalFrom, arrivalTo),
        );
      if (!pendingProducts.length) return [];

      return [
        {
          store,
          openOrdersCount: new Set(pendingProducts.map((product) => product.orderId)).size,
          debts,
          undetailedByOrder: [],
          pendingProducts,
        },
      ];
    });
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
