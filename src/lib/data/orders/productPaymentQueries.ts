import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { mapToItemDeliveryState } from "@/lib/deliveries/deliveryState";
import type { PayableProduct, PayableStore } from "@/lib/orders/payProducts.types";
import { compareByArrivalAsc } from "@/lib/orders/storeViewSort";
import { getTodayStart } from "../dashboard/dashboardPeriods";
import { readProducts } from "./productQueries";
import { getStoreDebtByCurrency } from "./storePaymentQueries";

export async function getCollectorToday(userId: string, tx: Prisma.TransactionClient = prisma): Promise<Date> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { timezone: true } });
  return getTodayStart(new Date(), user?.timezone);
}

export async function getPayableProducts(userId: string, storeId: string): Promise<PayableStore | null> {
  // The header and the balances used for conflict detection must share one snapshot.
  return prisma.$transaction(
    async (tx) => {
      const rows = await readProducts(userId, { storeId, cancelledAt: null }, tx);
      if (!rows.length) return null;
      const today = await getCollectorToday(userId, tx);
      const debts = await getStoreDebtByCurrency(userId, storeId, tx);
      const products: PayableProduct[] = [];
      for (const p of rows) {
        const unpriced = p.unitPrice === null && p.isEstimated && p.lineTotal === 0;
        if (!unpriced && !p.balance) continue;
        const inTransit = p.deliveryState === "IN_TRANSIT";
        products.push({
          id: p.id,
          name: p.name,
          quantity: p.quantity,
          currencyCode: p.currencyCode,
          lineTotalMinor: unpriced ? null : p.lineTotal,
          paidMinor: p.paid,
          balanceMinor: p.balance,
          isEstimated: p.isEstimated,
          canEditPrice: !p.delivery,
          isReceived: p.deliveryState === "DELIVERED",
          deliveryState:
            p.deliveryState === "ARRIVED_AT_STORE" ? "arrived_at_store" : mapToItemDeliveryState(p.deliveryState),
          purchaseDate: p.purchaseDate,
          expectedDeliveryFrom: inTransit ? (p.delivery?.expectedArrivalFrom ?? null) : p.expectedDeliveryFrom,
          expectedDeliveryTo: inTransit ? (p.delivery?.expectedArrivalTo ?? null) : p.expectedDeliveryTo,
        });
      }
      return {
        store: { id: storeId, name: rows[0].store.name },
        today: today.toISOString().slice(0, 10),
        currencies: debts
          .map(({ currencyCode, openOrderDebtMinor, unrecordedPaymentsMinor, unassignedMinor }) => ({
            currencyCode,
            owedMinor: openOrderDebtMinor + unrecordedPaymentsMinor,
            unassignedMinor,
          }))
          .filter(({ owedMinor, unassignedMinor }) => owedMinor > 0 || unassignedMinor > 0),
        products: products.sort((a, b) => Number(a.isReceived) - Number(b.isReceived) || compareByArrivalAsc(a, b)),
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}
