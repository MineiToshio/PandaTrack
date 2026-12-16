import type { SellerType, StoreStatus } from "../../../../generated/prisma/client";
import { resolveArrivalState } from "@/lib/arrivalWindow";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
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
  const products = await readProducts(userId, {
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
  });
  const debts = await getStoreDebtByCurrency(userId);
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
  store?: string;
  productType?: string;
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
  const { view, store: storeId, productType, balance, overdue, fx, pendingFxIds, today } = scope;
  return (await getProductsByStore(userId, view))
    .filter(({ store }) => !storeId || store.id === storeId)
    .flatMap(({ store, products, debts }) => {
      const pendingProducts = products
        .filter(
          (product) =>
            (!productType || product.productTypeKey === productType) &&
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
            !overdue ||
            resolveArrivalState({ ...product, isParcelWindow: product.deliveryState === "in_transit" }, today) ===
              "overdue",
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
