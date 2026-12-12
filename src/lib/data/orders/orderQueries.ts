import { prisma } from "@/lib/prisma";
import { buildNeedsFxReconciliationWhere, needsFxReconciliation } from "@/lib/fx/reconciliation";
import { getCollectorPreferencesSnapshot } from "@/lib/data/user-settings/userSettingsQueries";
import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";
import { deriveHasUnpaidBalance } from "@/lib/orders/orderState";
import { computeOrderEligibility, type OrderEligibilityResult } from "@/lib/orders/orderLifecycle";
import { calculatePaymentSummary } from "@/lib/orders/paymentSummary";
import { paymentRecords, type OrderPaymentRecord } from "./orderPaymentAllocations";
import { readProducts, type Product } from "./productQueries";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import type { ItemDeliveryState } from "@/lib/orders/orderState";
import type { OrderListSort } from "@/lib/orders/orderListSort";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/constants";
import { type OrderStatus, type StoreRemovalReason, type StoreStatus } from "../../../../generated/prisma/client";

export type OrderItem = {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number | null;
  productTypeKey: string | null;
  position: number;
};

export type OrderListItem = {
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

export type OrderPayment = OrderPaymentRecord;
export type { OrderPaymentRecord };

export type OrderDetail = OrderListItem & {
  note: string | null;
  cancellationReason: string | null;

  needsExchangeRateUpdate: boolean;
  updatedAt: Date;
  hasUnpaidBalance: boolean;
  paidAmount: number;
  remainingAmount: number;
  paymentPercentage: number;
  items: OrderItem[];
  payments: OrderPayment[];
  history: Array<{
    id: string;
    eventType: string;
    metadata: unknown;
    createdAt: Date;
  }>;
};

export type OrderListFilters = {
  status?: OrderStatus;
  storeId?: string;
};

export type OrderItemWithDeliveryState = OrderItem & {
  deliveryState: ItemDeliveryState;

  paidDeclared: boolean;

  allocatedMinor: number;

  basePagableMinor: number | null;
};

export type OrderEligibility = OrderEligibilityResult;

export type OrderFlags = {
  hasPayments: boolean;
  hasNonCancelledDeliveryLinks: boolean;
};

export type OrderDetailFull = Omit<OrderDetail, "items"> & {
  store: {
    id: string;
    name: string;
    slug: string;
    status: StoreStatus;
    removalReason: StoreRemovalReason | null;
    logoUrl: string | null;
  };
  items: OrderItemWithDeliveryState[];
  eligibility: OrderEligibility;
  flags: OrderFlags;

  undetailedPaidMinor: number;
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
    paidDeclared: false,
    allocatedMinor: p.paid,
    basePagableMinor: p.lineTotal,
  };
}
export async function getOrderHeader(orderId: string, userId: string) {
  const p = await prisma.purchasedProduct.findFirst({
    where: { id: orderId, userId },
    select: { id: true, name: true },
  });
  return p ? { id: p.id, humanReadableId: p.name } : null;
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
    history: [],
    ...calculatePaymentSummary(p.lineTotal, payments),
    needsExchangeRateUpdate: needsFxReconciliation(
      { ...listItem(p), exchangeRateBaseCode: p.exchangeRateBaseCode },
      preferences?.baseCurrencyCode ?? null,
    ),
    eligibility: computeOrderEligibility(items),
    flags: { hasPayments: !!payments.length, hasNonCancelledDeliveryLinks: !!p.delivery },
    undetailedPaidMinor: 0,
    hasUnpaidBalance: deriveHasUnpaidBalance(p.lineTotal, p.paid),
  };
}
export const getOrderById = getOrderDetail;
export type OrdersListPageItem = {
  id: string;
  humanReadableId: string;
  orderDate: Date;
  expectedDeliveryFrom: Date | null;
  expectedDeliveryTo: Date | null;
  currencyCode: string;
  exchangeRate: number | null;
  totalCost: number;
  status: OrderStatus;
  store: {
    id: string;
    name: string;
    slug: string;
    status: StoreStatus;
    removalReason: StoreRemovalReason | null;
    logoUrl: string | null;
  };
  itemCount: number;
  items: Array<{
    id: string;
    name: string;
    quantity: number;
    productTypeKey: string | null;
    unitPrice: number | null;
    deliveryState: ItemDeliveryState;
  }>;
  paidAmount: number;
  paymentPercentage: number;
  hasUnpaidBalance: boolean;
};

export { ORDER_LIST_SORT_VALUES } from "@/lib/orders/orderListSort";
export type { OrderListSort } from "@/lib/orders/orderListSort";

export type OrdersListPageFilters = {
  nameQuery?: string;
  productTypeKeys?: string[];
  storeId?: string;
  statuses?: OrderStatus[];
  dateFrom?: Date;
  dateTo?: Date;

  deliveryFrom?: Date;
  deliveryTo?: Date;

  deliveryOverdueOnly?: boolean;

  deliveryLateOnly?: boolean;

  withBalanceOnly?: boolean;

  fxPendingOnly?: boolean;

  baseCurrencyCode?: string | null;

  timeZone?: string | null;
  sort?: OrderListSort;
  page: number;
  pageSize: number;
};

export type OrdersListPageResult = {
  orders: OrdersListPageItem[];
  totalCount: number;
  totalPages: number;
  page: number;
  pageSize: number;
  pendingFxCount: number;
};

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

export type FxReconciliationOrder = {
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

export type OrdersHeadingCounts = {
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

export type OrderStoreOption = { id: string; name: string };

export async function getOrderStoreOptions(userId: string): Promise<OrderStoreOption[]> {
  const rows = await prisma.purchasedProduct.findMany({
    where: { userId },
    select: { store: { select: { id: true, name: true } } },
    distinct: ["storeId"],
    orderBy: { store: { name: "asc" } },
  });
  return rows.map((row) => ({ id: row.store.id, name: row.store.name }));
}

export async function getOrdersList(userId: string, f: OrdersListPageFilters): Promise<OrdersListPageResult> {
  const { timeZone } = f;
  const now = getTodayStart(new Date(), timeZone);
  const query = f.nameQuery?.trim();
  const fx = buildFxPendingWhere(userId, f.baseCurrencyCode);
  const rows = await readProducts(userId, {
    storeId: f.storeId,
    purchaseDate: { gte: f.dateFrom, lte: f.dateTo },
    ...(f.productTypeKeys?.length ? { productTypeKey: { in: f.productTypeKeys } } : {}),
    ...(query
      ? {
          OR: [
            { name: { contains: query, mode: "insensitive" } },
            { store: { name: { contains: query, mode: "insensitive" } } },
          ],
        }
      : {}),
    ...(f.fxPendingOnly ? { AND: fx ?? { id: { in: [] } } } : {}),
  });
  const filtered = rows.filter((p) => {
    if (f.statuses?.length && !f.statuses.includes(p.status)) return false;
    if (f.withBalanceOnly && (p.cancelledAt || !p.balance)) return false;
    const from = p.expectedDeliveryFrom,
      end = p.expectedDeliveryTo ?? from;
    if (f.deliveryLateOnly) return p.status === "OPEN" && !p.readyAtStore && end && end < now;
    if (f.deliveryOverdueOnly) return !p.cancelledAt && p.status !== "COMPLETED" && from && from <= now;
    return (!f.deliveryFrom || (end && end >= f.deliveryFrom)) && (!f.deliveryTo || (from && from <= f.deliveryTo));
  });
  filtered.sort((a, b) => {
    const date = b.purchaseDate.getTime() - a.purchaseDate.getTime();
    switch (f.sort) {
      case "oldest":
        return -date;
      case "store-asc":
        return a.store.name.localeCompare(b.store.name) || date;
      case "store-desc":
        return b.store.name.localeCompare(a.store.name) || date;
      case "total-desc":
        return b.lineTotal - a.lineTotal || date;
      default:
        return date;
    }
  });
  const pageSize = PAGE_SIZE_OPTIONS.some((n) => n === f.pageSize) ? f.pageSize : DEFAULT_PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.max(1, Math.min(f.page, totalPages));
  const orders = filtered.slice((page - 1) * pageSize, page * pageSize).map((p) => ({
    ...listItem(p),
    store: p.store,
    itemCount: 1,
    items: [item(p)],
    paidAmount: p.paid,
    paymentPercentage: calculatePaymentSummary(p.lineTotal, paymentRecords(p)).paymentPercentage,
    hasUnpaidBalance: p.balance > 0,
  }));
  return {
    orders,
    totalCount: filtered.length,
    totalPages,
    page,
    pageSize,
    pendingFxCount: await countOrdersPendingFxReconciliation(userId, f.baseCurrencyCode ?? null),
  };
}
export async function listOrders(userId: string, filters: OrderListFilters = {}): Promise<OrderListItem[]> {
  return (await readProducts(userId, { storeId: filters.storeId }))
    .filter((p) => !filters.status || filters.status === p.status)
    .reverse()
    .map(listItem);
}
