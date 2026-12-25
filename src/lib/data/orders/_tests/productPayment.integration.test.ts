import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  payProductsAction,
  resolvePaymentAttemptAction,
  undoPaymentAction,
} from "@/app/[locale]/(app)/_actions/productPaymentActions";
import { createDelivery, markDeliveryDelivered } from "../../deliveries/deliveryMutations";
import { recomputeUserProgress } from "../../progression/recompute";
import { cancelOrder, editOrder } from "../orderMutations";
import { getPayableProducts } from "../productPaymentQueries";
import { payProducts, resolvePaymentAttempt, undoPayment } from "../productPaymentMutations";
import { applyProductCredit, deleteStorePayment } from "../storePaymentMutations";
import { getStoreDebtByCurrency } from "../storePaymentQueries";
import { applyProductCreditAction, deleteStorePaymentAction } from "@/app/[locale]/(app)/_actions/storePaymentActions";
import { localDatabase, paymentDay, paymentFixture } from "./paymentFixtures";
import { GET } from "@/app/api/stores/[storeId]/payable-products/route";
import { EXPECTED_ACCOUNT_HEADER } from "@/lib/orders/payableProductsRequest";

const readFromRoute = async ({ storeId, userId }: { storeId: string; userId: string }) => {
  const request = new Request("https://app.test", { headers: { [EXPECTED_ACCOUNT_HEADER]: userId } });
  return (await GET(request, { params: Promise.resolve({ storeId }) })).json();
};

const effects = vi.hoisted(() => ({
  auth: vi.fn(),
  analytics: vi.fn(),
  refresh: vi.fn(),
  report: vi.fn(),
  settle: vi.fn(),
  credit: vi.fn(),
  deliveryCredit: vi.fn(),
  after: vi.fn<(callback: () => Promise<void>) => void>(),
}));
vi.mock("next/server", () => ({ after: effects.after }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: effects.auth }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: effects.analytics }));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: effects.refresh }));
vi.mock("@sentry/nextjs", () => ({ captureException: effects.report }));
vi.mock("../../progression/accrual", async (original) => {
  const actual = await original<typeof import("../../progression/accrual")>();
  return {
    ...actual,
    creditDeliveryReceived: effects.deliveryCredit.mockImplementation(actual.creditDeliveryReceived),
    creditOrderPayment: effects.credit.mockImplementation(actual.creditOrderPayment),
    settleProgression: effects.settle.mockImplementation(actual.settleProgression),
  };
});

describe.skipIf(!localDatabase)("product payments in PostgreSQL", () => {
  it("records one transfer and one replay on concurrent identical requests", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product(), 3500);
    const [a, b] = await Promise.all([payProducts(f.userId, input), payProducts(f.userId, input)]);
    if (!a.ok || !b.ok) throw new Error("Duplicate submission failed");
    expect(a.receipt).toEqual(b.receipt);
    expect(a.replayed).not.toBe(b.replayed);
    expect(await f.payments()).toBe(1);
    expect(await resolvePaymentAttempt(f.userId, input.key)).toEqual({ status: "recorded", receipt: a.receipt });
  });

  it("binds a key to dates, amounts, observed balances and products, independent of line order", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product(), 1000);
    input.lines.push(...f.input(await f.product(), 1500).lines);
    const result = await payProducts(f.userId, input);
    expect(result).toMatchObject({ ok: true, receipt: { totalMinor: 2500 } });
    const [a, b] = input.lines;
    expect(await payProducts(f.userId, { ...input, lines: [b, a] })).toMatchObject({ ok: true, replayed: true });
    for (const change of [
      { lines: [{ ...a, amountMinor: 2000 }, b] },
      { lines: [{ ...a, balanceMinor: 9999 }, b] },
      { lines: [{ ...a, productId: "other" }, b] },
      { paymentDate: "2026-05-03" },
      { currencyCode: "USD" },
    ]) {
      expect(await payProducts(f.userId, { ...input, ...change })).toEqual({ ok: false, error: "KEY_REUSED" });
    }
    expect(await f.payments()).toBe(1);
    expect((await f.current(a.productId)).paid).toBe(1000);
    expect((await f.current(b.productId)).paid).toBe(1500);
  });

  it("refuses the stale balance when two keys spend the same balance concurrently", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const results = await Promise.all([
      payProducts(f.userId, f.input(id, 3000)),
      payProducts(f.userId, f.input(id, 3000)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results).toContainEqual({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: id, reason: "BALANCE_CHANGED" }],
    });
    expect(await f.payments()).toBe(1);
    expect((await f.current(id)).paid).toBe(3000);
  });

  it("reports all conflicts and writes neither valid lines nor an attempt", async () => {
    const f = await paymentFixture();
    const [a, b, c, d] = await Promise.all([f.product(), f.product(10000, "USD"), f.product(), f.product()]);
    expect(await cancelOrder(a, f.userId, null, "lost", 0)).toEqual({ ok: true });
    const input = f.input(a);
    input.lines.push(...f.input(b).lines, ...f.input(c, 10001).lines, ...f.input(d).lines);
    expect(await payProducts(f.userId, input)).toEqual({
      ok: false,
      error: "CONFLICT",
      conflicts: [
        { productId: a, reason: "CANCELLED" },
        { productId: b, reason: "CURRENCY_CHANGED" },
        { productId: c, reason: "AMOUNT_INVALID" },
      ],
    });
    expect(await f.payments()).toBe(0);
    expect(await prisma.storePaymentAttempt.count({ where: { userId: f.userId } })).toBe(0);
    expect(await prisma.paymentAllocation.count({ where: { userId: f.userId } })).toBe(0);
  });

  it("closes an unresolved attempt before a delayed submission can arrive", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product());
    expect(await resolvePaymentAttempt(f.userId, input.key.toUpperCase())).toEqual({ status: "closed" });
    expect(await payProducts(f.userId, input)).toEqual({ ok: false, error: "KEY_CLOSED" });
    expect(await f.payments()).toBe(0);
  });

  it("always resolves to the durable winner when checking races a submission", async () => {
    const f = await paymentFixture();
    for (let i = 0; i < 20; i++) {
      const id = await f.product();
      const input = f.input(id);
      const checkAttempt = async () => {
        if (i % 2) await new Promise((resolve) => setTimeout(resolve, i));
        return resolvePaymentAttempt(f.userId, input.key);
      };
      const [result, check] = await Promise.all([payProducts(f.userId, input), checkAttempt()]);
      const saved = (await f.current(id)).paid;
      expect(saved).toBe(check.status === "recorded" ? 10000 : 0);
      if (result.ok) expect(check).toEqual({ status: "recorded", receipt: result.receipt });
      else {
        expect(result.error).toBe("KEY_CLOSED");
        expect(check).toEqual({ status: "closed" });
      }
      expect(await resolvePaymentAttempt(f.userId, input.key)).toEqual(check);
    }
  }, 30000);

  it("undo restores every balance, closes the key and tolerates duplicate undo", async () => {
    const f = await paymentFixture();
    const a = await f.product(),
      b = await f.product();
    const input = f.input(a, 2000);
    input.lines.push(...f.input(b).lines);
    expect(await undoPayment(f.userId, input.key)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    expect(await Promise.all([undoPayment(f.userId, input.key), undoPayment(f.userId, input.key)])).toEqual([
      { ok: true },
      { ok: true },
    ]);
    expect(await f.payments()).toBe(0);
    expect((await f.current(a)).balance).toBe(10000);
    expect((await f.current(b)).balance).toBe(10000);
    expect(await resolvePaymentAttempt(f.userId, input.key)).toEqual({ status: "closed" });
    expect(await payProducts(f.userId, input)).toEqual({ ok: false, error: "KEY_CLOSED" });
  });

  it.each(["receipt", "cancellation", "edit", "rename", "payment", "arrival"])(
    "refuses undo after %s",
    async (change) => {
      const f = await paymentFixture();
      const id = await f.product();
      const input = f.input(id, 2000);
      const parcel =
        change === "arrival"
          ? await createDelivery(f.userId, {
              storeId: f.storeId,
              productIds: [id],
              deliveryDate: paymentDay,
              cost: 0,
              currencyCode: "PEN",
            })
          : null;
      expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
      if (change === "receipt") expect(await f.receive(id)).toMatchObject({ ok: true });
      if (change === "cancellation") expect(await cancelOrder(id, f.userId, null, "lost", 2000)).toEqual({ ok: true });
      if (change === "edit") expect(await editOrder(id, f.userId, { totalCost: 12000 })).toEqual({ ok: true });
      if (change === "rename") {
        const items = [{ id, name: "Edited fixture", quantity: 1, position: 1, unitPrice: 10000 }];
        expect(await editOrder(id, f.userId, { items })).toEqual({ ok: true });
      }
      if (change === "payment") expect(await payProducts(f.userId, f.input(id, 100, 8000))).toMatchObject({ ok: true });
      if (change === "arrival") {
        if (!parcel?.ok) throw new Error("Expected an active parcel");
        expect(await markDeliveryDelivered(parcel.deliveryId, f.userId, paymentDay)).toMatchObject({ ok: true });
      }
      expect(await undoPayment(f.userId, input.key)).toEqual({ ok: false, error: "CHANGED" });
      expect(await f.payments()).toBe(change === "payment" ? 2 : 1);
    },
  );

  it("serializes undo against receipt and settles exactly the final balance", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const input = f.input(id, 3000);
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    const [undo, receive] = await Promise.all([undoPayment(f.userId, input.key), f.receive(id, true)]);
    expect(receive).toMatchObject({ ok: true, moneyOutcomes: [{ settledAmountMinor: undo.ok ? 10000 : 7000 }] });
    if (!undo.ok) expect(undo.error).toBe("CHANGED");
    expect(await f.current(id)).toMatchObject({ balance: 0, paid: 10000, status: "COMPLETED" });
    expect(await f.payments()).toBe(undo.ok ? 1 : 2);
  });

  it("assigns one transfer across priced products without changing their prices or estimates", async () => {
    const f = await paymentFixture();
    const a = await f.product(1000);
    const b = await f.product(3000);
    const input = f.input(a, 50, 1000);
    input.lines.push(...f.input(b, 150, 3000).lines);
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true, receipt: { totalMinor: 200 } });
    const payment = await prisma.storePayment.findFirstOrThrow({
      where: { userId: f.userId },
      include: { allocations: true },
    });
    expect(await f.payments()).toBe(1);
    expect(payment.amount).toBe(200);
    expect(payment.allocations).toHaveLength(2);
    expect(payment.allocations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ purchasedProductId: a, amountMinor: 50 }),
        expect.objectContaining({ purchasedProductId: b, amountMinor: 150 }),
      ]),
    );
    expect(await f.current(a)).toMatchObject({ lineTotal: 1000, isEstimated: false, paid: 50 });
    expect(await f.current(b)).toMatchObject({ lineTotal: 3000, isEstimated: false, paid: 150 });
  });

  it("settles a partly paid product with a cash payment and a separate credit claim", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const credit = await f.cash(4000);
    expect(await payProducts(f.userId, f.input(id, 6000))).toMatchObject({ ok: true, receipt: { totalMinor: 6000 } });
    expect(await f.current(id)).toMatchObject({ paid: 6000, balance: 4000 });
    expect(await applyProductCredit(f.userId, f.storeId, id, "PEN", 4000)).toMatchObject({ ok: true });
    expect(await f.payments()).toBe(2);
    expect(await f.current(id)).toMatchObject({ paid: 10000, balance: 0 });
    expect(await prisma.paymentAllocation.findMany({ where: { paymentId: credit.id } })).toMatchObject([
      { purchasedProductId: id, amountMinor: 4000 },
    ]);
  });

  it("pays the full product price and leaves all unassigned money intact", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    await f.cash(3000);
    expect(await payProducts(f.userId, f.input(id))).toMatchObject({ ok: true });
    expect(await getStoreDebtByCurrency(f.userId, f.storeId)).toMatchObject([
      { unassignedMinor: 3000, debtMinor: -3000 },
    ]);
    expect(await f.current(id)).toMatchObject({ paid: 10000, balance: 0 });
  });

  it("uses only eligible credit, refuses stale amounts and never creates a transfer", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const apply = (amount: number) => applyProductCredit(f.userId, f.storeId, id, "PEN", amount);
    await f.cash(5000, new Date("2026-05-01"));
    expect(await apply(5000)).toEqual({ ok: false });
    await f.cash(3000);
    expect(await apply(2000)).toEqual({ ok: false });
    expect((await f.current(id)).paid).toBe(0);
    expect(await apply(3000)).toMatchObject({ ok: true });
    expect(await apply(3000)).toEqual({ ok: false });
    expect((await f.current(id)).balance).toBe(7000);
    await f.cash(8000);
    expect(await apply(7000)).toMatchObject({ ok: true });
    expect(await f.payments()).toBe(3);
    expect((await f.current(id)).balance).toBe(0);
  });

  it("pays eighty first and then uses only twenty of the thirty available", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    await f.cash(3000);
    expect(await payProducts(f.userId, f.input(id, 8000))).toMatchObject({ ok: true });
    expect(await applyProductCredit(f.userId, f.storeId, id, "PEN", 2000)).toMatchObject({ ok: true });
    expect(await f.payments()).toBe(2);
    expect(await getStoreDebtByCurrency(f.userId)).toMatchObject([{ unassignedMinor: 1000, debtMinor: -1000 }]);
  });

  it("preserves the estimated price and rejects a second payment on a settled product", async () => {
    const f = await paymentFixture();
    const id = await f.product(10000, "PEN", true);
    expect(await payProducts(f.userId, f.input(id))).toMatchObject({ ok: true });
    expect(await f.current(id)).toMatchObject({ lineTotal: 10000, unitPrice: null, isEstimated: true, paid: 10000 });
    expect(await payProducts(f.userId, f.input(id))).toMatchObject({
      error: "CONFLICT",
      conflicts: [{ reason: "ALREADY_PAID" }],
    });
  });

  it("keeps a store-deleted payment closed despite its surviving receipt", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product());
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    const { id } = await prisma.storePayment.findFirstOrThrow({ where: { userId: f.userId } });
    expect(await deleteStorePayment(id, f.userId)).toMatchObject({ ok: true });
    expect(await payProducts(f.userId, input)).toEqual({ ok: false, error: "KEY_CLOSED" });
    expect(await resolvePaymentAttempt(f.userId, input.key)).toEqual({ status: "closed" });
    expect(await undoPayment(f.userId, input.key)).toEqual({ ok: true });
  });

  it("keeps a committed payment successful when every post-commit effect fails", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product());
    effects.auth.mockResolvedValue({ user: { id: f.userId } });
    effects.after.mockClear();
    effects.report.mockClear();
    const fail = () => {
      throw new Error("Injected failure");
    };
    effects.settle.mockImplementationOnce(fail);
    effects.refresh.mockImplementationOnce(fail);
    effects.analytics.mockImplementationOnce(fail);
    expect(await payProductsAction({ ...input, userId: f.userId })).toMatchObject({ ok: true, progression: null });
    expect(effects.report).toHaveBeenCalledTimes(2);
    expect(effects.after).toHaveBeenCalledOnce();
    await effects.after.mock.calls[0][0]();
    expect(effects.report).toHaveBeenCalledTimes(3);
    expect(await f.payments()).toBe(1);
    expect(await payProductsAction({ ...input, userId: f.userId })).toMatchObject({ ok: true, replayed: true });
    expect(effects.report).toHaveBeenCalledTimes(3);
  });

  it("defers analytics for every payment action until after the response", async () => {
    const f = await paymentFixture();
    const productId = await f.product();
    const input = f.input(productId, 1000);
    effects.auth.mockResolvedValue({ user: { id: f.userId } });
    effects.after.mockClear();
    const capture = vi.fn();
    const shutdown = vi.fn().mockResolvedValue(undefined);
    effects.analytics.mockReset().mockReturnValue({ capture, shutdown });
    expect(await payProductsAction({ ...input, userId: f.userId })).toMatchObject({ ok: true });
    expect(await resolvePaymentAttemptAction({ key: input.key, userId: f.userId })).toMatchObject({
      status: "recorded",
    });
    expect(await undoPaymentAction({ key: input.key, userId: f.userId })).toEqual({ ok: true });
    const cash = await f.cash(500);
    const base = { storeId: f.storeId, currencyCode: "PEN", amount: 500 };
    expect(await applyProductCreditAction({ ...base, productId })).toMatchObject({ ok: true });
    expect(await payProductsAction({ ...f.input(productId, 500, 9500), userId: f.userId })).toMatchObject({ ok: true });
    const latest = await prisma.storePayment.findFirstOrThrow({
      where: { userId: f.userId, allocations: { some: { purchasedProductId: productId } }, id: { not: cash.id } },
    });
    expect(await deleteStorePaymentAction(latest.id)).toMatchObject({ ok: true });
    expect(shutdown).not.toHaveBeenCalled();
    expect(effects.after).toHaveBeenCalledTimes(6);
    for (const [callback] of effects.after.mock.calls) await callback();
    expect(capture).toHaveBeenCalledTimes(6);
    expect(shutdown).toHaveBeenCalledTimes(6);
  });

  it("reports a zero price without payments as a changed balance", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    const input = f.input(id);
    expect(await editOrder(id, f.userId, { totalCost: 0 })).toEqual({ ok: true });
    expect(await payProducts(f.userId, input)).toMatchObject({
      error: "CONFLICT",
      conflicts: [{ reason: "BALANCE_CHANGED" }],
    });
    expect(await f.payments()).toBe(0);
  });

  it("omits empty currencies and retains unassigned-only currencies", async () => {
    const f = await paymentFixture();
    const id = await f.product(1000, "USD");
    expect(await cancelOrder(id, f.userId, null, "lost", 0)).toEqual({ ok: true });
    await f.product(1000, "EUR");
    await f.cash(3000);
    expect((await getPayableProducts(f.userId, f.storeId))?.currencies).toEqual([
      { currencyCode: "EUR", owedMinor: 1000, unassignedMinor: 0 },
      { currencyCode: "PEN", owedMinor: 0, unassignedMinor: 3000 },
    ]);
  });

  it.each(["receipt", "store payment"])(
    "rejects a silently aborted %s after the last credit fails",
    async (operation) => {
      const f = await paymentFixture();
      const id = await f.product();
      const abort = async (tx: Prisma.TransactionClient) => {
        await tx.$queryRaw`SELECT 1/0`.catch(() => null);
        return null;
      };
      if (operation === "receipt") {
        effects.deliveryCredit.mockImplementationOnce(abort);
        await expect(f.receive(id, true)).rejects.toThrow();
      } else {
        effects.credit.mockImplementationOnce(abort);
        await expect(payProducts(f.userId, f.input(id, 500))).rejects.toThrow();
      }
      expect(await f.payments()).toBe(0);
      expect(await f.current(id)).toMatchObject({ paid: 0, status: "OPEN" });
    },
  );

  it("announces the new medal and actual points when replacing a payment on the arrival day", async () => {
    const f = await paymentFixture();
    await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
    const id = await f.product();
    expect(await f.receive(id)).toMatchObject({ ok: true });
    const input = { ...f.input(id), paymentDate: "2026-06-05" };
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    expect(await undoPayment(f.userId, input.key)).toEqual({ ok: true });
    const points = async () =>
      (await prisma.userProgress.findUniqueOrThrow({ where: { userId: f.userId } })).maturedPoints;
    const before = await points();
    const result = await payProducts(f.userId, f.input(id));
    expect(result).toMatchObject({
      ok: true,
      progression: {
        pointsDelta: (await points()) - before,
        medalsUnlocked: expect.arrayContaining([expect.objectContaining({ medalKey: "same-day-settle" })]),
      },
    });
  });

  it.each(["undo", "delete", "partial"])("announces pending medals on the next payment after %s", async (operation) => {
    const f = await paymentFixture();
    await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
    const id = await f.product();
    const other = operation === "partial" ? id : await f.product();
    const input = f.input(id, 1000);
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    const where = { userId: f.userId };
    const medals = async () =>
      (await prisma.medalUnlock.findMany({ where, orderBy: { medalKey: "asc" } })).map((m) => m.medalKey);
    const previous = await medals();
    expect(previous).toContain("first-payment");
    const { key } = await prisma.storeProductType.findFirstOrThrow({ where: { isActive: true } });
    const items = [{ id: other, name: "Fixture", quantity: 1, position: 1, unitPrice: 10000, productTypeKey: key }];
    expect(await editOrder(other, f.userId, { items })).toEqual({ ok: true });
    if (operation === "undo") expect(await undoPayment(f.userId, input.key)).toEqual({ ok: true });
    if (operation === "delete") {
      const payment = await prisma.storePayment.findFirstOrThrow({ where });
      expect(await deleteStorePayment(payment.id, f.userId)).toMatchObject({ ok: true });
    }
    expect(await medals()).toEqual(previous);
    const result = await payProducts(f.userId, f.input(other, 1000, operation === "partial" ? 9000 : 10000));
    expect(result).toMatchObject({
      ok: true,
      progression: {
        medalsUnlocked: expect.arrayContaining([expect.objectContaining({ medalKey: "clean-record-1" })]),
      },
    });
  });

  it("restores points and announces pending medals when paying again after deletion", async () => {
    const f = await paymentFixture();
    await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
    const id = await f.product();
    const points = async () =>
      (await prisma.userProgress.findUniqueOrThrow({ where: { userId: f.userId } })).maturedPoints;
    expect(await payProducts(f.userId, f.input(id, 1000))).toMatchObject({ ok: true });
    const first = await prisma.storePayment.findFirstOrThrow({ where: { userId: f.userId } });
    const before = await points();
    expect(await deleteStorePayment(first.id, f.userId)).toMatchObject({ ok: true });
    const removed = await points();
    expect(removed).toBeLessThan(before);
    const { key } = await prisma.storeProductType.findFirstOrThrow({ where: { isActive: true } });
    const items = [{ id, name: "Fixture", quantity: 1, position: 1, unitPrice: 10000, productTypeKey: key }];
    expect(await editOrder(id, f.userId, { items })).toEqual({ ok: true });
    const second = await payProducts(f.userId, f.input(id, 1000));
    expect(second).toMatchObject({
      ok: true,
      progression: { pointsDelta: before - removed, medalsUnlocked: [{ medalKey: "clean-record-1" }] },
    });
    expect(await points()).toBe(before);
  });

  it("reports each medal from exactly one of several recomputes that run together", async () => {
    for (let round = 0; round < 5; round++) {
      const f = await paymentFixture();
      await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
      await f.product();
      const runs = await Promise.all([1, 2, 3, 4].map(() => recomputeUserProgress(f.userId)));
      expect(runs.flatMap((run) => run.unlockedThisRun).sort()).toEqual(["first-order", "store-charted-1"]);
    }
  });

  it("keeps a payment successful when revalidation and analytics scheduling both throw", async () => {
    const f = await paymentFixture();
    const id = await f.product();
    effects.auth.mockResolvedValue({ user: { id: f.userId } });
    effects.report.mockClear();
    const fail = () => {
      throw new Error("Injected failure");
    };
    effects.refresh.mockImplementationOnce(fail);
    effects.after.mockImplementationOnce(fail);
    expect(await payProductsAction({ ...f.input(id, 500), userId: f.userId })).toMatchObject({ ok: true });
    expect(effects.report).toHaveBeenCalledTimes(2);
    expect(await f.payments()).toBe(1);
  });

  it("lists outstanding and unpriced products with parcel dates and received balances last", async () => {
    const f = await paymentFixture();
    const received = await f.product(1200);
    expect(await f.receive(received)).toMatchObject({ ok: true });
    const unpriced = await f.product(0, "PEN", true);
    const transit = await f.product(800, "USD");
    const paid = await f.product();
    const expectedArrivalTo = new Date("2026-06-01");
    expect(
      await createDelivery(f.userId, {
        storeId: f.storeId,
        productIds: [transit],
        deliveryDate: paymentDay,
        cost: 0,
        currencyCode: "USD",
        expectedArrivalTo,
      }),
    ).toMatchObject({ ok: true });
    await f.cash(3000);
    expect(await payProducts(f.userId, f.input(paid))).toMatchObject({ ok: true });
    expect(await getPayableProducts(f.userId, f.storeId)).toMatchObject({
      currencies: [
        { currencyCode: "PEN", owedMinor: 1200, unassignedMinor: 3000 },
        { currencyCode: "USD", owedMinor: 800, unassignedMinor: 0 },
      ],
      products: [
        { id: transit, deliveryState: "in_transit", canEditPrice: false, expectedDeliveryTo: expectedArrivalTo },
        { id: unpriced, lineTotalMinor: null, canEditPrice: true },
        { id: received, isReceived: true, balanceMinor: 1200, canEditPrice: false },
      ],
    });
    expect(await payProducts(f.userId, f.input(received, 1200, 1200))).toMatchObject({ ok: true });
  });

  it.each(["undo", "delete"])("recomputes progress after %s and a replacement payment", async (operation) => {
    const f = await paymentFixture();
    await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
    const id = await f.product();
    const input = f.input(id);
    const where = { userId: f.userId };
    const points = async () => (await prisma.userProgress.findUniqueOrThrow({ where })).maturedPoints;
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    const before = await points();
    expect(before).toBeGreaterThan(0);
    const payment = await prisma.storePayment.findFirstOrThrow({ where });
    const removal =
      operation === "undo" ? await undoPayment(f.userId, input.key) : await deleteStorePayment(payment.id, f.userId);
    expect(removal.ok).toBe(true);
    expect(await points()).toBeLessThan(before);
    expect(await payProducts(f.userId, f.input(id))).toMatchObject({ ok: true });
    expect(await points()).toBe(before);
  });

  it("never reports a receipt when a swallowed database error aborted the transaction", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product());
    effects.auth.mockResolvedValue({ user: { id: f.userId } });
    effects.credit.mockImplementationOnce(async (tx: Prisma.TransactionClient) => {
      // Simulate the progression helper catching a constraint error after the payment was inserted.
      await tx.storePaymentAttempt.create({ data: { userId: f.userId, key: input.key } }).catch(() => null);
      return null;
    });
    expect(await payProductsAction({ ...input, userId: f.userId })).toEqual({ ok: false, error: "server_error" });
    expect(await f.payments()).toBe(0);
    expect(await resolvePaymentAttempt(f.userId, input.key)).toEqual({ status: "closed" });
  });

  it("allows only one concurrent claim on a shared credit balance", async () => {
    const f = await paymentFixture();
    const a = await f.product(),
      b = await f.product();
    await f.cash(3000);
    const claims = await Promise.all([a, b].map((id) => applyProductCredit(f.userId, f.storeId, id, "PEN", 3000)));
    expect(claims.filter((result) => result.ok)).toHaveLength(1);
    expect((await f.current(a)).paid + (await f.current(b)).paid).toBe(3000);
    expect(await f.payments()).toBe(1);
  });

  it("does not close an unknown attempt on a missing session or malformed request", async () => {
    const f = await paymentFixture();
    const input = f.input(await f.product());
    effects.auth.mockResolvedValue(null);
    expect(await readFromRoute(f)).toEqual({ ok: false, error: "unauthorized" });
    expect(await payProductsAction({ ...input, userId: f.userId })).toEqual({ ok: false, error: "unauthorized" });
    expect(await resolvePaymentAttemptAction({ key: input.key, userId: f.userId })).toEqual({ status: "unverified" });
    expect(await undoPaymentAction({ key: input.key, userId: f.userId })).toEqual({ ok: false, error: "unauthorized" });
    effects.auth.mockResolvedValue({ user: { id: f.userId } });
    expect(await resolvePaymentAttemptAction({ key: "invalid", userId: f.userId })).toEqual({ status: "unverified" });
    expect(await payProductsAction({ ...input, userId: f.userId, paymentDate: "2026-02-30" })).toEqual({
      ok: false,
      error: "validation",
    });
    expect(await prisma.storePaymentAttempt.count({ where: { userId: f.userId } })).toBe(0);
    expect(await f.payments()).toBe(0);
  });

  it("rejects undo if a released payment now funds a different product", async () => {
    const f = await paymentFixture();
    const a = await f.product(),
      b = await f.product();
    const input = f.input(a, 3000);
    expect(await payProducts(f.userId, input)).toMatchObject({ ok: true });
    expect(await cancelOrder(a, f.userId, null, "credit", 3000)).toEqual({ ok: true });
    expect(await applyProductCredit(f.userId, f.storeId, b, "PEN", 3000)).toMatchObject({ ok: true });
    expect(await undoPayment(f.userId, input.key)).toEqual({ ok: false, error: "CHANGED" });
    expect((await f.current(b)).paid).toBe(3000);
  });

  it("scopes products to the selected store and attempts to the collector", async () => {
    const a = await paymentFixture(),
      b = await paymentFixture();
    const id = await a.product();
    const input = a.input(id);
    expect(await payProducts(a.userId, { ...input, storeId: b.storeId })).toEqual({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: id, reason: "NOT_FOUND" }],
    });
    expect(await payProducts(a.userId, input)).toMatchObject({ ok: true });
    expect(await getPayableProducts(b.userId, a.storeId)).toBeNull();
    expect(await payProducts(b.userId, input)).toEqual({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: id, reason: "NOT_FOUND" }],
    });
    expect(await undoPayment(b.userId, input.key)).toEqual({ ok: false, error: "NOT_FOUND" });
    expect(await resolvePaymentAttempt(b.userId, input.key)).toEqual({ status: "closed" });
    expect(await a.payments()).toBe(1);
  });
});
