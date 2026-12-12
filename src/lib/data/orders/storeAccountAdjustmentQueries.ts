import type { OrderStatus } from "../../../../generated/prisma/client";
export type StoreReconciliationOrderRow = {
  orderId: string;
  orderDate: Date;
  humanReadableId: string;
  totalCost: number;

  openBalanceMinor: number;

  writtenOffMinor: number;
  status: OrderStatus;
};

export type StoreReconciliationPreview = {
  openOrders: StoreReconciliationOrderRow[];

  deliveredOrders: StoreReconciliationOrderRow[];

  unassignedMinor: number;
};

export type StoreAccountAdjustmentLineRow = {
  orderId: string;
  amountMinor: number;
  orderDate: Date;
  orderHumanReadableId: string;

  orderActive: boolean;
};

export type StoreAccountAdjustmentListRow = {
  id: string;
  adjustmentDate: Date;
  reason: string;

  magnitudeMinor: number;
  lines: StoreAccountAdjustmentLineRow[];
};

// The retired adjustment surfaces remain mounted until the store screen switches to products.
export async function listStoreAccountAdjustments(...args: string[]): Promise<StoreAccountAdjustmentListRow[]> {
  void args;
  return [];
}
export async function listStoreAccountAdjustmentCurrencyCodes(...args: string[]): Promise<string[]> {
  void args;
  return [];
}
