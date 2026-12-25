import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { orderCreateSchema } from "@/lib/orders/orderValidation";
import { createOrder, editOrder } from "../orderMutations";
import { localDatabase, paymentFixture } from "./paymentFixtures";

function purchase(storeId: string, submissionKey?: string) {
  return orderCreateSchema.parse({
    storeId,
    submissionKey,
    orderDate: "2026-05-02",
    currencyCode: "PEN",
    totalCost: 3000,
    items: [
      { name: "One", quantity: 1, unitPrice: 1000, position: 1 },
      { name: "Two", quantity: 2, unitPrice: 1000, position: 2 },
    ],
    initialPayment: {
      amount: 1500,
      paymentDate: "2026-05-02",
      lines: [
        { position: 1, amountMinor: 500 },
        { position: 2, amountMinor: 1000 },
      ],
    },
  });
}

describe.skipIf(!localDatabase)("sending a purchase in PostgreSQL", () => {
  const stored = async (userId: string) => [
    await prisma.purchasedProduct.count({ where: { userId } }),
    await prisma.storePayment.count({ where: { userId } }),
  ];

  it("stores one purchase and one payment when the same save arrives several times at once", async () => {
    const f = await paymentFixture();
    const input = purchase(f.storeId, randomUUID());
    const results = await Promise.all([1, 2, 3].map(() => createOrder(f.userId, input)));
    const receipts = results.map((result) => {
      if (!result.ok) throw new Error(result.error);
      return [result.batchId, result.productIds, result.paymentIds];
    });
    expect(receipts).toEqual([receipts[0], receipts[0], receipts[0]]);
    expect(results.filter((result) => result.ok && !result.replayed)).toHaveLength(1);
    expect(await stored(f.userId)).toEqual([2, 1]);
  });

  it("keeps a later edit when the first save is sent again", async () => {
    const f = await paymentFixture();
    const input = purchase(f.storeId, randomUUID());
    const first = await createOrder(f.userId, input);
    if (!first.ok) throw new Error(first.error);
    const [id] = first.productIds;
    const items = [{ id, name: "Edited", quantity: 1, unitPrice: 4000, position: 1 }];
    expect(await editOrder(id, f.userId, { items })).toEqual({ ok: true });
    expect(await createOrder(f.userId, input)).toMatchObject({ ok: true, replayed: true, orderId: id });
    expect(await f.current(id)).toMatchObject({ name: "Edited", lineTotal: 4000, paid: 500 });
    expect(await stored(f.userId)).toEqual([2, 1]);
  });

  it("stores equal purchases apart when each save has its own key or its own owner", async () => {
    const [f, other] = [await paymentFixture(), await paymentFixture()];
    const key = randomUUID();
    await createOrder(f.userId, purchase(f.storeId, key));
    await createOrder(f.userId, purchase(f.storeId, randomUUID()));
    expect(await createOrder(other.userId, purchase(other.storeId, key))).toMatchObject({ ok: true, replayed: false });
    expect(await stored(f.userId)).toEqual([4, 2]);
    expect(await stored(other.userId)).toEqual([2, 1]);
  });
});
