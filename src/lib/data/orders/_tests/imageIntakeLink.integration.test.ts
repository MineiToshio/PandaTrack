import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createTestUserData } from "@/test/createTestUserData";
import { createDelivery, reopenDelivery } from "../../deliveries/deliveryMutations";
import { payProducts } from "../productPaymentMutations";
import { getStoreDebtByCurrency } from "../storePaymentQueries";
import { createOrder, cancelOrder } from "../orderMutations";

const databaseUrl = process.env.DATABASE_URL;
const localDatabase = databaseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname);

it.skipIf(!localDatabase)(
  "serializes two confirmations against the same photo attempt in PostgreSQL",
  async () => {
    const id = randomUUID();
    const user = await prisma.user.create({ data: createTestUserData({ id, email: `intake-${id}@example.test` }) });

    try {
      const country = await prisma.country.findFirstOrThrow({ select: { code: true } });
      const store = await prisma.store.create({
        data: {
          slug: `intake-${id}`,
          name: "Intake test store",
          sellerType: "RETAILER",
          countryCode: country.code,
          createdByUserId: user.id,
        },
      });
      const attempt = await prisma.imageIntakeUsage.create({
        select: { id: true },
        data: {
          userId: user.id,
          periodKey: "2026-07",
          dayKey: "2026-07-29",
          entrySource: "IN_APP",
          status: "SUCCEEDED",
          imageCount: 1,
          model: "fixture",
          inputTokens: 1,
          outputTokens: 1,
          costMicroUsd: 1,
        },
      });
      const input = {
        storeId: store.id,
        orderDate: new Date("2026-07-29T00:00:00.000Z"),
        currencyCode: "PEN",
        totalCost: 15000,
        items: [
          { name: "Figure", quantity: 1, position: 1, unitPrice: 10000 },
          { name: "Book", quantity: 1, position: 2, unitPrice: 5000 },
        ],
        initialPayment: { amount: 3000, paymentDate: new Date("2026-07-29") },
      };

      const outcomes = await Promise.all([
        createOrder(user.id, input, attempt.id),
        createOrder(user.id, input, attempt.id),
      ]);

      const [first, second] = outcomes;
      if (!first.ok || !second.ok) throw new Error("Confirmation refused");
      expect(first.productIds).toEqual(second.productIds);
      expect(first.paymentIds).toEqual(second.paymentIds);
      expect(await prisma.purchasedProduct.count({ where: { userId: id } })).toBe(2);
      expect(await prisma.storePayment.count({ where: { userId: id } })).toBe(1);
      const [figure, book] = first.productIds;
      const payment = await payProducts(id, {
        storeId: store.id,
        key: randomUUID(),
        currencyCode: "PEN",
        paymentDate: "2026-07-29",
        lines: [
          { productId: figure, amountMinor: 1000, balanceMinor: 8000 },
          { productId: book, amountMinor: 500, balanceMinor: 4000 },
        ],
      });
      expect(payment).toMatchObject({ ok: true, receipt: { totalMinor: 1500 } });
      await prisma.storePayment.create({
        data: { userId: id, storeId: store.id, currencyCode: "PEN", amount: 500, paymentDate: input.orderDate },
      });
      const delivery = await createDelivery(id, {
        storeId: store.id,
        productIds: [figure],
        deliveryDate: input.orderDate,
        receivedDate: input.orderDate,
        cost: 0,
        currencyCode: "PEN",
        settleRemainder: true,
      });
      if (!delivery.ok) throw new Error(delivery.error);
      expect(delivery.moneyOutcomes).toMatchObject([{ orderId: figure, consumedMinor: 500, settledAmountMinor: 6500 }]);
      expect(await cancelOrder(figure, id)).toMatchObject({ ok: false });
      expect(await reopenDelivery(delivery.deliveryId, id)).toMatchObject({
        ok: true,
        revertedSettlements: { totalsByCurrency: { PEN: 6500 }, consumedByCurrency: { PEN: 500 } },
      });
      expect(await cancelOrder(book, id, null, "credit", 1500)).toEqual({ ok: true });
      expect(await getStoreDebtByCurrency(id)).toMatchObject([
        { openOrderDebtMinor: 6500, unassignedMinor: 1500, debtMinor: 5000 },
      ]);
    } finally {
      await prisma.storePayment.deleteMany({ where: { userId: id } });
      await prisma.delivery.deleteMany({ where: { userId: id } });
      await prisma.store.deleteMany({ where: { slug: `intake-${id}`, createdByUserId: user.id } });
      await prisma.user.delete({ where: { id: user.id } });
    }
  },
  15_000,
);
