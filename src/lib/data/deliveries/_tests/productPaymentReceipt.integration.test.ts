import { describe, expect, it } from "vitest";
import { localDatabase, paymentDay, paymentFixture } from "../../orders/_tests/paymentFixtures";
import { payProducts } from "../../orders/productPaymentMutations";
import { getStoreDebtByCurrency } from "../../orders/storePaymentQueries";
import { prisma } from "@/lib/prisma";
import {
  correctArrival,
  markDeliveryDelivered,
  recordArrival,
  reopenDelivery,
  undoArrival,
} from "../deliveryMutations";

describe.skipIf(!localDatabase)("receipt with unassigned money in PostgreSQL", () => {
  it.each([true, false])("settles and restores only the product balance (payment first: %s)", async (paymentFirst) => {
    const f = await paymentFixture();
    const a = await f.product(2000),
      b = await f.product();
    await f.cash(3000, new Date("2026-05-01"));
    const pay = () => payProducts(f.userId, f.input(b));
    if (paymentFirst) expect(await pay()).toMatchObject({ ok: true });
    const arrival = await f.receive(a, true);
    if (!arrival.ok) throw new Error(arrival.error);
    expect(arrival.moneyOutcomes).toMatchObject([{ consumedMinor: 0, settledAmountMinor: 2000 }]);
    if (!paymentFirst) expect(await pay()).toMatchObject({ ok: true });
    expect(await getStoreDebtByCurrency(f.userId)).toMatchObject([{ debtMinor: -3000, unassignedMinor: 3000 }]);
    const reopen = await reopenDelivery(arrival.deliveryId, f.userId);
    if (!reopen.ok) throw new Error(reopen.error);
    expect(await getStoreDebtByCurrency(f.userId)).toMatchObject([{ debtMinor: -1000, unassignedMinor: 3000 }]);
    expect((await f.current(a)).paid).toBe(0);
    const restore = reopen.revertedSettlements.payments;
    expect(await markDeliveryDelivered(arrival.deliveryId, f.userId, paymentDay, { restore })).toMatchObject({
      ok: true,
    });
    expect(await f.current(a)).toMatchObject({
      paid: 2000,
      balance: 0,
      allocations: [{ payment: { id: restore[0].id } }],
    });
    expect(await f.current(b)).toMatchObject({ paid: 10000, balance: 0 });
    expect(await f.payments()).toBe(3);
    expect(await getStoreDebtByCurrency(f.userId)).toMatchObject([{ debtMinor: -3000, unassignedMinor: 3000 }]);
  });

  it("still consumes eligible credit without settling the rest", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    await f.cash(3000);
    expect(await f.receive(id)).toMatchObject({
      ok: true,
      moneyOutcomes: [{ consumedMinor: 3000, settledAmountMinor: null }],
    });
    expect(await f.current(id)).toMatchObject({ paid: 3000, balance: 7000 });
    expect(await f.payments()).toBe(1);
  });

  /** Everything the undo of an undo has to bring back, except when each row was last written. */
  async function account(userId: string) {
    const withoutUpdatedAt = <T extends { updatedAt: Date }>({ updatedAt: _updatedAt, ...row }: T) => row;
    const [deliveries, payments, allocations, links, points] = await Promise.all([
      prisma.delivery.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.storePayment.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.paymentAllocation.findMany({ where: { userId }, orderBy: { id: "asc" } }),
      prisma.deliveryPurchasedProduct.findMany({
        where: { delivery: { userId } },
        orderBy: { purchasedProductId: "asc" },
      }),
      prisma.pointLedgerEntry.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    ]);
    return {
      deliveries: deliveries.map(withoutUpdatedAt),
      payments: payments.map(withoutUpdatedAt),
      allocations,
      links,
      points,
    };
  }
  async function arrivalOf(f: Awaited<ReturnType<typeof paymentFixture>>, productIds: string[]) {
    const arrival = await recordArrival(f.userId, {
      storeId: f.storeId,
      productIds,
      receivedDate: paymentDay,
      settleRemainder: true,
    });
    if (!arrival.ok) throw new Error(arrival.error);
    return arrival.deliveryId;
  }

  it("undoes an arrival and brings back the very same rows", async () => {
    const f = await paymentFixture();
    const ids = [await f.product(), await f.product(4000)];
    const deliveryId = await arrivalOf(f, ids);
    const before = await account(f.userId);

    const undone = await undoArrival(deliveryId, f.userId);
    if (!undone.ok) throw new Error(undone.error);
    expect(undone.revertedSettlements.totalsByCurrency).toEqual({ PEN: 14000 });
    expect(await f.payments()).toBe(0);
    for (const id of ids) expect(await f.current(id)).toMatchObject({ status: "OPEN", paid: 0 });

    const restore = undone.revertedSettlements.payments;
    expect(await markDeliveryDelivered(deliveryId, f.userId, paymentDay, { restore })).toMatchObject({ ok: true });
    expect(await account(f.userId)).toEqual(before);
  });

  it.each([true, false])("brings an arrival back with the points it had (credited before: %s)", async (isCredited) => {
    const f = await paymentFixture();
    await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED", visibility: "PUBLIC" } });
    const id = await f.product();
    const deliveryId = await arrivalOf(f, [id]);
    // An imported arrival was never credited: its history belongs to the backfill, not to today.
    if (!isCredited) await prisma.pointLedgerEntry.deleteMany({ where: { userId: f.userId } });
    const before = await account(f.userId);
    expect(before.points.length > 0).toBe(isCredited);

    const undone = await undoArrival(deliveryId, f.userId);
    if (!undone.ok) throw new Error(undone.error);
    const restore = undone.revertedSettlements.payments;
    expect(await markDeliveryDelivered(deliveryId, f.userId, paymentDay, { restore })).toMatchObject({ ok: true });
    expect(await account(f.userId)).toEqual(before);
  });

  it("does not bring an arrival back over money paid in between", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const deliveryId = await arrivalOf(f, [id]);
    const undone = await undoArrival(deliveryId, f.userId);
    if (!undone.ok) throw new Error(undone.error);
    expect(await payProducts(f.userId, f.input(id))).toMatchObject({ ok: true });
    const before = await account(f.userId);

    const restore = undone.revertedSettlements.payments;
    expect(await markDeliveryDelivered(deliveryId, f.userId, paymentDay, { restore })).toMatchObject({ ok: false });
    expect(await account(f.userId)).toEqual(before);
  });

  it("applies only one of two simultaneous corrections", async () => {
    const f = await paymentFixture();
    const [a, b, c] = [await f.product(), await f.product(2000), await f.product(3000)];
    const deliveryId = await arrivalOf(f, [a, b, c]);
    const expected = {
      productIds: [a, b, c],
      receivedDate: paymentDay,
      cost: 0,
      currencyCode: "PEN",
      exchangeRate: null,
    };
    const results = await Promise.all(
      [
        [a, b],
        [a, c],
      ].map((productIds) => correctArrival(deliveryId, f.userId, { ...expected, productIds, expected })),
    );

    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, error: "ARRIVAL_CHANGED" });
    expect(await f.payments()).toBe(2);
    expect(await f.current(a)).toMatchObject({ status: "COMPLETED", balance: 0 });
    const statuses = [(await f.current(b)).status, (await f.current(c)).status];
    expect(statuses.sort()).toEqual(["COMPLETED", "OPEN"]);
  });
});
