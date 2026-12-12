import { readProducts } from "./productQueries";
export type AssignableOrderItem = {
  itemId: string;
  name: string;

  basePagableMinor: number | null;

  allocatedMinor: number;

  settledByDeclaration: boolean;

  paidDeclared: boolean;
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

  restCeilingMinor: number;
  items: AssignableOrderItem[];
};

type RestCeilingInput = {
  assignableMinor: number;
  items: { basePagableMinor: number | null; allocatedMinor: number }[];
};

export function computeRestCeilingMinor(order: RestCeilingInput): number {
  const itemsCapacityMinor = order.items.reduce(
    (sum, item) =>
      sum +
      (item.basePagableMinor == null
        ? order.assignableMinor
        : Math.max(item.basePagableMinor - item.allocatedMinor, 0)),
    0,
  );
  return Math.max(0, order.assignableMinor - itemsCapacityMinor);
}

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
      restCeilingMinor: 0,
      items: [
        {
          itemId: p.id,
          name: p.name,
          basePagableMinor: p.lineTotal,
          allocatedMinor: p.paid,
          settledByDeclaration: false,
          paidDeclared: false,
        },
      ],
    }));
}
