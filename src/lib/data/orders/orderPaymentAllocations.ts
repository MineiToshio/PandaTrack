import type { Product } from "./productQueries";

export type OrderPaymentRecord = {
  id: string;
  amount: number;
  paymentDate: Date;
  paymentId: string;
  paymentTotalMinor: number;
  isShared: boolean;
  isPartialClaim: boolean;
  detailedLineCount: number;
};

export function paymentRecords(product: Product): OrderPaymentRecord[] {
  const records = new Map<string, OrderPaymentRecord>();
  for (const { payment, amountMinor } of product.allocations) {
    const amount = (records.get(payment.id)?.amount ?? 0) + amountMinor;
    const isShared = payment.allocations.some((a) =>
      a.purchasedProductId
        ? a.purchasedProductId !== product.id
        : a.splits.some((s) => s.purchasedProductId !== product.id),
    );
    records.set(payment.id, {
      id: payment.id,
      paymentId: payment.id,
      paymentDate: payment.paymentDate,
      amount,
      paymentTotalMinor: payment.amount,
      isShared,
      isPartialClaim: !isShared && amount < payment.amount,
      detailedLineCount: 1,
    });
  }
  return [...records.values()].sort((a, b) => b.paymentDate.getTime() - a.paymentDate.getTime());
}
