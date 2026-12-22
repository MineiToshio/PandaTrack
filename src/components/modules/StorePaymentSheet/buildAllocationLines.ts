import type { AssignableOrder } from "@/lib/data/orders/storePaymentAssignableOrdersQueries";
import { itemLineKey, resolveLineState, type AllocationLineState } from "@/lib/orders/storePaymentSheetValidation";

export type AllocationLine = {
  /** Stable identity, shared with the validation module's `blockingLines` keys. */
  key: string;
  orderId: string;
  humanReadableId: string;
  itemId: string;
  name: string;
  lineCeilingMinor: number;
  state: AllocationLineState;
};

export function buildAllocationLines(orders: AssignableOrder[]): AllocationLine[] {
  const lines: AllocationLine[] = [];

  for (const order of orders) {
    for (const item of order.items) {
      const remainingBaseMinor = item.basePagableMinor - item.allocatedMinor;
      lines.push({
        key: itemLineKey(order.orderId, item.itemId),
        orderId: order.orderId,
        humanReadableId: order.humanReadableId,
        itemId: item.itemId,
        name: item.name,
        lineCeilingMinor: remainingBaseMinor,
        state: resolveLineState({
          remainingBaseMinor,
        }),
      });
    }
  }

  return lines;
}
