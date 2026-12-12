import type { SellerType, StoreStatus } from "../../../../generated/prisma/client";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import { readProducts } from "./productQueries";
import { prisma } from "@/lib/prisma";
import { getStorePaymentRemainders, getStoreDebtByCurrency, type StoreDebtRow } from "./storePaymentQueries";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
export type PendingProductRow = {
  itemId: string;
  name: string;
  quantity: number;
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
  const credits = debts.some((row) => row.unassignedMinor > 0)
    ? (await getStorePaymentRemainders(prisma, userId))
        .filter((c) => c.remainderMinor > 0)
        .map(({ storeId, currencyCode, paymentDate, remainderMinor }) => ({
          storeId,
          currencyCode,
          paymentDate,
          remainderMinor,
        }))
    : [];
  type Group = {
    credits: typeof credits;
    store: PendingProductsByStoreGroup["store"];
    products: typeof products;
    debts: StoreDebtRow[];
  };
  const groups = new Map<string, Group>();
  for (const p of products) {
    const group: Group = groups.get(p.storeId) ?? {
      credits: credits.filter((c) => c.storeId === p.storeId),
      store: p.store,
      products: [],
      debts: debts.filter((d) => d.storeId === p.storeId),
    };
    group.products.push(p);
    groups.set(p.storeId, group);
  }
  return [...groups.values()].sort((a, b) => a.store.name.localeCompare(b.store.name));
}

export async function getPendingProductsByStore(userId: string): Promise<PendingProductsByStoreGroup[]> {
  return (await getProductsByStore(userId)).map(({ store, products, debts }) => ({
    store,
    openOrdersCount: products.length,
    debts,
    undetailedByOrder: [],
    pendingProducts: products.map((p) => ({
      itemId: p.id,
      name: p.name,
      quantity: p.quantity,
      deliveryState: p.readyAtStore && !p.delivery ? "arrived_at_store" : mapToItemDeliveryState(p.deliveryState),
      unitPrice: p.unitPrice,
      allocatedMinor: p.paid,
      paidDeclared: false,
      orderId: p.id,
      orderHumanReadableId: p.name,
      orderDate: p.purchaseDate,
      expectedDeliveryFrom: p.expectedDeliveryFrom,
      expectedDeliveryTo: p.expectedDeliveryTo,
      orderTotalCost: p.lineTotal,
      orderAllocatedAmountMinor: p.paid,
      orderHasUndetailedMoney: false,
      orderItemCount: 1,
      currencyCode: p.currencyCode,
      basePagableMinor: p.lineTotal,
    })),
  }));
}
