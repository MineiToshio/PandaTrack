import { vi } from "vitest";
import type { projectProduct } from "../productQueries";

export const day = new Date("2026-06-01T00:00:00Z");
export const store = { id: "s", name: "Collector", status: "PENDING", visibility: "PUBLIC", isPrivate: false };
export function allocation(id: string, amountMinor: number, settledByDeliveryId: string | null = null) {
  const line = { id, userId: "u", amountMinor, purchasedProductId: "p", splits: [] };
  return {
    ...line,
    consumedByDeliveryId: null,
    payment: {
      id,
      userId: "u",
      storeId: "s",
      amount: amountMinor,
      currencyCode: "PEN",
      paymentDate: day,
      allocations: [line],
      settledByDeliveryId,
    },
  };
}
export function product(overrides: Record<string, unknown> = {}) {
  return {
    id: "p",
    batchId: "batch",
    userId: "u",
    store,
    storeId: "s",
    currencyCode: "PEN",
    lineTotal: 1000,
    unitPrice: 1000,
    name: "Kit",
    quantity: 1,
    position: 1,
    purchaseDate: day,
    deliveryItems: [],
    paymentAllocations: [],
    allocationSplits: [],
    ...overrides,
  } as unknown as Parameters<typeof projectProduct>[0];
}
export const delivered = {
  id: "d",
  storeId: "s",
  userId: "u",
  store,
  status: "DELIVERED",
  deliveryDate: day,
  receivedDate: day,
  purchasedProducts: [{ purchasedProductId: "p" }],
};
export function transaction(rows = [product()]) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ status: "SUCCEEDED" }]),
    imageIntakeUsage: { update: vi.fn() },
    purchasedProduct: {
      findMany: vi.fn().mockResolvedValue(rows),
      createMany: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    store: { findFirst: vi.fn().mockResolvedValue(store) },
    storeProductType: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findUnique: vi.fn().mockResolvedValue({ baseCurrencyCode: "PEN" }) },
    storePayment: {
      create: vi.fn().mockResolvedValue({ id: "cash" }),
      findFirst: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      deleteMany: vi.fn(),
      delete: vi.fn(),
    },
    paymentAllocation: {
      create: vi.fn(),
      createMany: vi.fn(),
      delete: vi.fn(),
      update: vi.fn(),
      groupBy: vi.fn().mockResolvedValue([]),
    },
    paymentAllocationSplit: { delete: vi.fn() },
    delivery: {
      create: vi.fn().mockResolvedValue({ id: "d" }),
      findFirst: vi.fn().mockResolvedValue(delivered),
      findMany: vi.fn().mockResolvedValue([]),
      update: vi.fn(),
      delete: vi.fn(),
    },
    deliveryPurchasedProduct: { createMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn().mockResolvedValue(0) },
  };
}
export const intake = {
  storeId: "s",
  currencyCode: "PEN",
  orderDate: day,
  totalCost: 1000,
  items: [
    { position: 1, name: "a", quantity: 1, unitPrice: 400 },
    { position: 2, name: "b", quantity: 1, unitPrice: 600 },
  ],
};
