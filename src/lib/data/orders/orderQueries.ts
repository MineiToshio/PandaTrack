import { prisma } from "@/lib/prisma";
import { buildNeedsFxReconciliationWhere, needsFxReconciliation } from "@/lib/fx/reconciliation";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { deriveHasUnpaidBalance } from "@/lib/orders/orderState";
import { computeOrderEligibility, type OrderEligibilityResult } from "@/lib/orders/orderLifecycle";
import { calculatePaymentSummary } from "@/lib/orders/paymentSummary";
import { paymentRecords, type OrderPaymentRecord } from "./orderPaymentAllocations";
import { readProducts, type Product } from "./productQueries";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import type { OrderStatus } from "@/types/productStatus";
import type { StoreRemovalReason, StoreStatus } from "../../../../generated/prisma/client";

type OrderItem = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number | null;
  productTypeKey: string | null;
  position: number;
};

type OrderListItem = {
  id: string;
  humanReadableId: string;
  storeId: string;
  storeName: string;
  orderDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  currencyCode: string;
  exchangeRate: number | null;
  totalCost: number;
  status: OrderStatus;
  createdAt: Date;
};

type OrderDetail = OrderListItem & {
  note: string | null;
  cancellationReason: string | null;
  needsExchangeRateUpdate: boolean;
  updatedAt: Date;
  hasUnpaidBalance: boolean;
  paidAmount: number;
  remainingAmount: number;
  paymentPercentage: number;
  items: OrderItem[];
  payments: OrderPaymentRecord[];
};

type OrderItemWithDeliveryState = OrderItem & {
  deliveryState: ItemDeliveryState;
  allocatedMinor: number;
  basePagableMinor: number | null;
};

type OrderFlags = {
  hasPayments: boolean;
  hasNonCancelledDeliveryLinks: boolean;
};

type OrderDetailFull = Omit<OrderDetail, "items"> & {
  store: {
    id: string;
    name: string;
    slug: string;
    status: StoreStatus;
    removalReason: StoreRemovalReason | null;
    logoUrl: string | null;
  };
  items: OrderItemWithDeliveryState[];
  eligibility: OrderEligibilityResult;
  flags: OrderFlags;
};

function listItem(p: Product): OrderListItem {
  return {
    id: p.id,
    humanReadableId: p.name,
    storeId: p.storeId,
    storeName: p.store.name,
    orderDate: p.purchaseDate,
    expectedDeliveryFrom: p.expectedDeliveryFrom,
    expectedDeliveryTo: p.expectedDeliveryTo,
    currencyCode: p.currencyCode,
    exchangeRate: p.exchangeRate ? Number(p.exchangeRate) : null,
    totalCost: p.lineTotal,
    status: p.status,
    createdAt: p.createdAt,
  };
}
function item(p: Product): OrderItemWithDeliveryState {
  return {
    id: p.id,
    name: p.name,
    quantity: p.quantity,
    unitPrice: p.unitPrice,
    productTypeKey: p.productTypeKey,
    position: p.position,
    deliveryState:
      p.deliveryState === "ARRIVED_AT_STORE" ? "arrived_at_store" : mapToItemDeliveryState(p.deliveryState),
    allocatedMinor: p.paid,
    basePagableMinor: p.lineTotal,
  };
}
export async function getOrderDetail(orderId: string, userId: string): Promise<OrderDetailFull | null> {
  const [p] = await readProducts(userId, { id: orderId });
  if (!p) return null;
  const preferences = await getCollectorPreferencesSnapshot(userId);
  const payments = paymentRecords(p);
  const items = [item(p)];
  return {
    ...listItem(p),
    note: p.note,
    cancellationReason: p.cancellationReason,
    updatedAt: p.updatedAt,
    store: p.store,
    items,
    payments,
    ...calculatePaymentSummary(p.lineTotal, payments),
    needsExchangeRateUpdate: needsFxReconciliation(
      { ...listItem(p), exchangeRateBaseCode: p.exchangeRateBaseCode },
      preferences?.baseCurrencyCode ?? null,
    ),
    eligibility: computeOrderEligibility(items),
    flags: { hasPayments: !!payments.length, hasNonCancelledDeliveryLinks: !!p.delivery },
    hasUnpaidBalance: deriveHasUnpaidBalance(p.lineTotal, p.paid),
  };
}

function buildFxPendingWhere(userId: string, baseCurrencyCode: string | null | undefined) {
  const fxWhere = buildNeedsFxReconciliationWhere(baseCurrencyCode);
  if (!fxWhere) return null;

  return {
    userId,
    cancelledAt: null,
    ...fxWhere,
  };
}

export async function countOrdersPendingFxReconciliation(
  userId: string,
  baseCurrencyCode: string | null,
): Promise<number> {
  const where = buildFxPendingWhere(userId, baseCurrencyCode);
  if (!where) return 0;
  return prisma.purchasedProduct.count({ where });
}

type FxReconciliationOrder = {
  id: string;
  humanReadableId: string;
  totalCost: number;
  currencyCode: string;
};

export async function listOrdersPendingFxReconciliation(
  userId: string,
  baseCurrencyCode: string | null,
): Promise<FxReconciliationOrder[]> {
  const where = buildFxPendingWhere(userId, baseCurrencyCode);
  if (!where) return [];
  const rows = await prisma.purchasedProduct.findMany({
    where,
    select: { id: true, name: true, lineTotal: true, currencyCode: true },
    orderBy: { purchaseDate: "desc" },
    take: 500,
  });
  return rows.map((p) => ({ id: p.id, humanReadableId: p.name, currencyCode: p.currencyCode, totalCost: p.lineTotal }));
}

type OrdersHeadingCounts = {
  activeCount: number;
  closedCount: number;
};

export async function getOrdersHeadingCounts(userId: string): Promise<OrdersHeadingCounts> {
  const [totalAcrossUser, closedCount] = await Promise.all([
    prisma.purchasedProduct.count({ where: { userId } }),
    prisma.purchasedProduct.count({
      where: {
        userId,
        OR: [{ cancelledAt: { not: null } }, { deliveryItems: { some: { delivery: { status: "DELIVERED" } } } }],
      },
    }),
  ]);
  return {
    activeCount: Math.max(0, totalAcrossUser - closedCount),
    closedCount,
  };
}
