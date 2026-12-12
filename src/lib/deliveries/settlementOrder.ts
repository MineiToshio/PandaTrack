type SettlementOrder = {
  closesOrder: boolean;
  orderDate: Date;
  humanReadableId: string;
};

/** Closed orders drain the shared pool first; date and readable id keep every attempt deterministic. */
export function compareSettlementOrders(a: SettlementOrder, b: SettlementOrder): number {
  return (
    Number(b.closesOrder) - Number(a.closesOrder) ||
    a.orderDate.getTime() - b.orderDate.getTime() ||
    a.humanReadableId.localeCompare(b.humanReadableId)
  );
}

type Credit = { paymentId: string; paymentDate: Date; remainderMinor: number; currencyCode: string; storeId: string };
type SettlementProduct = {
  id: string;
  storeId: string;
  currencyCode: string;
  purchaseDate: Date;
  batchId: string;
  position: number;
  balance: number;
};

export function eligibleCredit(
  credit: Pick<Credit, "currencyCode" | "paymentDate">,
  product: Pick<SettlementProduct, "currencyCode" | "purchaseDate">,
  date: Date,
) {
  return (
    credit.currencyCode === product.currencyCode &&
    credit.paymentDate >= product.purchaseDate &&
    credit.paymentDate <= date
  );
}

/** Allocate each dated transfer once. Names and selection order never affect cash. */
export function planSettlement<T extends SettlementProduct>(products: T[], credits: Credit[], receivedDate: Date) {
  const pool = credits
    .map((c) => ({ ...c }))
    .sort((a, b) => a.paymentDate.getTime() - b.paymentDate.getTime() || a.paymentId.localeCompare(b.paymentId));
  const ordered = [...products].sort(
    (a, b) =>
      a.purchaseDate.getTime() - b.purchaseDate.getTime() ||
      a.batchId.localeCompare(b.batchId) ||
      a.position - b.position ||
      a.id.localeCompare(b.id),
  );
  return ordered.map((product) => {
    let remaining = product.balance;
    let unassignedMinor = 0;
    const claims = [];
    for (const credit of pool) {
      if (credit.storeId !== product.storeId || !eligibleCredit(credit, product, receivedDate)) continue;
      unassignedMinor += credit.remainderMinor;
      const amountMinor = Math.min(remaining, credit.remainderMinor);
      if (amountMinor <= 0) continue;
      claims.push({ paymentId: credit.paymentId, purchasedProductId: product.id, amountMinor });
      credit.remainderMinor -= amountMinor;
      remaining -= amountMinor;
    }
    return { product, claims, remaining, unassignedMinor };
  });
}
