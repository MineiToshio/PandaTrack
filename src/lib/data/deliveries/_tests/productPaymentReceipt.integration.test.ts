import { describe, expect, it } from "vitest";
import { localDatabase, paymentDay, paymentFixture } from "../../orders/_tests/paymentFixtures";
import { payProducts } from "../../orders/productPaymentMutations";
import { getStoreDebtByCurrency } from "../../orders/storePaymentQueries";
import { markDeliveryDelivered, reopenDelivery } from "../deliveryMutations";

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
});
