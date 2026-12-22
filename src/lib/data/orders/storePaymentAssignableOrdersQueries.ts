import { readProducts } from "./productQueries";

export type AssignableOrderItem = {
  itemId: string;
  name: string;
  basePagableMinor: number;
  allocatedMinor: number;
};

export type AssignableOrder = {
  orderId: string;
  humanReadableId: string;
  orderDate: Date;
  currencyCode: string;
  totalCost: number;
  isActive: boolean;
  allocatedAmountMinor: number;
  assignableMinor: number;
  items: AssignableOrderItem[];
};

export async function getAssignableOrdersByStore(userId: string, storeId: string): Promise<AssignableOrder[]> {
  const products = await readProducts(userId, { storeId, cancelledAt: null });
  return products
    .filter((p) => p.balance > 0)
    .map((p) => ({
      orderId: p.id,
      humanReadableId: p.name,
      orderDate: p.purchaseDate,
      currencyCode: p.currencyCode,
      totalCost: p.lineTotal,
      isActive: p.status !== "COMPLETED",
      allocatedAmountMinor: p.paid,
      assignableMinor: p.balance,
      items: [
        {
          itemId: p.id,
          name: p.name,
          basePagableMinor: p.lineTotal,
          allocatedMinor: p.paid,
        },
      ],
    }));
}
