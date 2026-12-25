import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import {
  payProductsAction,
  resolvePaymentAttemptAction,
  undoPaymentAction,
} from "@/app/[locale]/(app)/_actions/productPaymentActions";
import { recomputeUserProgress } from "../../progression/recompute";
import { purgeProgressionLedger } from "../../progression/progressionMutations";
import { upsertStoreReview } from "../../stores/storeMutations";
import { payProducts, resolvePaymentAttempt, undoPayment } from "../productPaymentMutations";
import { applyProductCredit } from "../storePaymentMutations";
import { localDatabase, paymentFixture } from "./paymentFixtures";
import { GET } from "@/app/api/stores/[storeId]/payable-products/route";
import { EXPECTED_ACCOUNT_HEADER } from "@/lib/orders/payableProductsRequest";

const readFromRoute = async ({ storeId, userId }: { storeId: string; userId: string }) => {
  const request = new Request("https://app.test", { headers: { [EXPECTED_ACCOUNT_HEADER]: userId } });
  return (await GET(request, { params: Promise.resolve({ storeId }) })).json();
};

const stubs = vi.hoisted(() => ({
  session: vi.fn(),
  report: vi.fn(),
  // Hooks run before the real function on every call, because the host may replay its transaction.
  beforeAward: vi.fn(),
  beforeEvaluate: vi.fn(),
}));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: stubs.session }));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));
vi.mock("@sentry/nextjs", () => ({
  captureException: stubs.report,
  withScope: (run: (scope: unknown) => void) => run({ setTag: vi.fn(), setContext: vi.fn() }),
}));
vi.mock("../../progression/progressionMutations", async (original) => {
  const actual = await original<typeof import("../../progression/progressionMutations")>();
  const awardPointsBatch: typeof actual.awardPointsBatch = async (tx, rows) => {
    await stubs.beforeAward(tx, rows);
    return actual.awardPointsBatch(tx, rows);
  };
  return { ...actual, awardPointsBatch };
});
vi.mock("../../progression/medalEvaluation", async (original) => {
  const actual = await original<typeof import("../../progression/medalEvaluation")>();
  const evaluateUnlocks: typeof actual.evaluateUnlocks = async (...args) => {
    await stubs.beforeEvaluate();
    return actual.evaluateUnlocks(...args);
  };
  return { ...actual, evaluateUnlocks };
});

/**
 * Repeats an operation that ran out of replays on a write conflict. Nothing was saved then, and the
 * whole suite sharing one database can cause it. A deadlock or a lock timeout still fails the test.
 */
async function insist<T>(operation: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await operation();
    } catch (error) {
      const { meta, cause } = error as {
        meta?: { driverAdapterError?: { cause?: { originalCode?: string } } };
        cause?: { originalCode?: string };
      };
      if ((meta?.driverAdapterError?.cause ?? cause)?.originalCode !== "40001") throw error;
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 200));
    }
  }
}

async function creditingFixture() {
  const f = await paymentFixture();
  await prisma.store.update({ where: { id: f.storeId }, data: { status: "APPROVED" } });
  const progress = () => prisma.userProgress.findUnique({ where: { userId: f.userId } });
  return { ...f, progress };
}

describe.skipIf(!localDatabase)("recovering product payments in PostgreSQL", { timeout: 30_000 }, () => {
  beforeEach(() => {
    stubs.report.mockReset();
    stubs.beforeAward.mockReset();
    stubs.beforeEvaluate.mockReset();
  });

  it.each(["another account", "no session"])("verifies nothing and writes nothing with %s", async (situation) => {
    const owner = await paymentFixture();
    const other = await paymentFixture();
    const id = await owner.product();
    const input = owner.input(id, 3500);
    expect(await insist(() => payProducts(owner.userId, input))).toMatchObject({ ok: true });
    stubs.session.mockResolvedValue(situation === "no session" ? null : { user: { id: other.userId } });

    const request = { key: input.key, userId: owner.userId };
    expect(await resolvePaymentAttemptAction(request)).toEqual({ status: "unverified" });
    expect(await undoPaymentAction(request)).toEqual({ ok: false, error: "unauthorized" });
    const next = { ...owner.input(id, 500, 6500), userId: owner.userId };
    expect(await payProductsAction(next)).toEqual({ ok: false, error: "unauthorized" });
    // Nobody's key was closed: neither the saved one, nor a copy of it under the other account.
    expect(await prisma.storePaymentAttempt.count({ where: { userId: other.userId } })).toBe(0);
    expect(await prisma.storePaymentAttempt.count({ where: { userId: owner.userId } })).toBe(1);
    expect(await owner.payments()).toBe(1);

    stubs.session.mockResolvedValue({ user: { id: owner.userId } });
    expect(await resolvePaymentAttemptAction(request)).toMatchObject({ status: "recorded" });
    expect(await resolvePaymentAttemptAction({ ...request, key: randomUUID() })).toEqual({ status: "closed" });
  });

  it("tells an expired session and a failed read apart from a store with nothing to pay", async () => {
    const f = await paymentFixture();
    stubs.session.mockResolvedValue(null);
    expect(await readFromRoute(f)).toEqual({ ok: false, error: "unauthorized" });
    stubs.session.mockResolvedValue({ user: { id: f.userId } });
    expect(await readFromRoute(f)).toEqual({ ok: true, store: null });
    const id = await f.product();
    expect(await readFromRoute(f)).toMatchObject({ ok: true, store: { products: [{ id }] } });
    const read = vi.spyOn(prisma, "$transaction").mockRejectedValueOnce(new Error("Injected failure"));
    expect(await readFromRoute(f)).toEqual({ ok: false, error: "server_error" });
    read.mockRestore();
    expect(stubs.report).toHaveBeenCalledOnce();
  });

  it.each(["undo", "purge"])("never lets a recompute that started before a %s write last", async (operation) => {
    const f = await creditingFixture();
    const input = f.input(await f.product());
    expect(await insist(() => payProducts(f.userId, input))).toMatchObject({ ok: true });
    const paid = (await f.progress())!.maturedPoints;

    // Hold one recompute after it read the paid product and before it writes.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    const reached = new Promise<void>((resolve) => {
      stubs.beforeEvaluate.mockImplementationOnce(async () => {
        resolve();
        await held;
      });
    });
    const early = recomputeUserProgress(f.userId);
    await reached;
    const later =
      operation === "undo" ? insist(() => undoPayment(f.userId, input.key)) : purgeProgressionLedger(f.userId);
    // Long enough for the later one to finish first if nothing makes it wait.
    await Promise.race([later, new Promise((resolve) => setTimeout(resolve, 400))]);
    release();
    await Promise.all([early, later]);

    if (operation === "purge") return expect(await f.progress()).toBeNull();
    const settled = (await f.progress())!.maturedPoints;
    expect(settled).toBeLessThan(paid);
    expect(settled).toBe((await recomputeUserProgress(f.userId)).derivedTotal);
  });

  it("reports the points of simultaneous payments once in total", async () => {
    const f = await creditingFixture();
    const ids = await Promise.all([f.product(), f.product(), f.product(), f.product()]);
    const results = await Promise.all(ids.map((id) => insist(() => payProducts(f.userId, f.input(id)))));
    const reported = results.map((r) => (r.ok ? (r.progression?.pointsDelta ?? NaN) : NaN));
    expect(reported.reduce((sum, points) => sum + points, 0)).toBe((await f.progress())!.maturedPoints);
  });

  describe("when a progression statement fails in the database", () => {
    const failWith = (ruleKey: string) =>
      stubs.beforeAward.mockImplementation(async (tx: Prisma.TransactionClient, rows: { ruleKey: string }[]) => {
        if (rows.some((row) => row.ruleKey === ruleKey)) await tx.$queryRaw`SELECT 1/0`;
      });

    it("still records the payment, and the next one offers the missing points", async () => {
      const f = await creditingFixture();
      const id = await f.product();
      failWith("order-first-payment");
      expect(await insist(() => payProducts(f.userId, f.input(id, 3000)))).toMatchObject({
        ok: true,
        progression: null,
      });
      expect((await f.current(id)).paid).toBe(3000);
      expect(stubs.report).toHaveBeenCalled();
      stubs.beforeAward.mockReset();
      const next = await insist(() => payProducts(f.userId, f.input(id, 7000, 7000)));
      expect(next.ok && next.progression?.pointsDelta).toBeGreaterThan(0);
    });

    it("still uses unassigned money", async () => {
      const f = await creditingFixture();
      const id = await f.product();
      await f.cash(3000);
      failWith("order-first-payment");
      expect(await insist(() => applyProductCredit(f.userId, f.storeId, id, "PEN", 3000))).toEqual({
        ok: true,
        progression: null,
      });
      expect((await f.current(id)).paid).toBe(3000);
    });

    it.each(["order-first-payment", "order-completed", "delivery-received"])(
      "still receives and settles the rest without %s",
      async (ruleKey) => {
        const f = await creditingFixture();
        const id = await f.product();
        failWith(ruleKey);
        expect(await insist(() => f.receive(id, true))).toMatchObject({ ok: true, progression: null });
        expect(await f.current(id)).toMatchObject({ paid: 10000, status: "COMPLETED" });
        expect(await f.payments()).toBe(1);
      },
    );

    it("still saves a review", async () => {
      const f = await creditingFixture();
      const id = await f.product();
      expect(await insist(() => f.receive(id))).toMatchObject({ ok: true });
      failWith("store-reviewed");
      const review = await insist(() =>
        upsertStoreReview({ userId: f.userId, storeId: f.storeId, overallRating: 4 } as never),
      );
      expect(review).toMatchObject({ overallRating: 4, progression: null });
      expect(await prisma.storeReview.count({ where: { userId: f.userId } })).toBe(1);
    });

    it("keeps a committed receipt successful when the later recompute hits a write conflict", async () => {
      const f = await creditingFixture();
      const id = await f.product();
      const conflict = new Error("TransactionWriteConflict", {
        cause: { originalCode: "40001", kind: "TransactionWriteConflict" },
      });
      conflict.name = "DriverAdapterError";
      stubs.beforeEvaluate.mockRejectedValue(conflict);
      expect(await insist(() => f.receive(id, true))).toMatchObject({ ok: true, progression: null });
      expect(await prisma.delivery.count({ where: { userId: f.userId } })).toBe(1);
    });
  });

  it.each(["checking", "resending"])("announces a medal once more when %s after a lost response", async (recovery) => {
    const f = await creditingFixture();
    const id = await f.product();
    const input = f.input(id, 3000);
    const lost = await insist(() => payProducts(f.userId, input));
    if (!lost.ok || !lost.progression) throw new Error("Expected a credited payment");
    expect(lost.progression.medalsUnlocked.map((medal) => medal.medalKey)).toContain("first-payment");

    const ask = () =>
      insist<object>(() =>
        recovery === "checking" ? resolvePaymentAttempt(f.userId, input.key) : payProducts(f.userId, input),
      );
    const answers = await Promise.all([ask(), ask(), ask()]);
    const announced = answers.flatMap((answer) =>
      "progression" in answer && answer.progression ? [answer.progression] : [],
    );
    expect(announced).toEqual([lost.progression]);
    for (const answer of answers) expect(answer).toMatchObject({ receipt: lost.receipt });
    const late = await ask();
    expect("progression" in late ? late.progression : null).toBeNull();
    // Keeping the announcement must not make the receipt unreadable for undo.
    expect(await insist(() => undoPayment(f.userId, input.key))).toEqual({ ok: true });
  });

  it("keeps nothing to announce for a payment that unlocked nothing", async () => {
    const f = await creditingFixture();
    const id = await f.product();
    expect(await insist(() => payProducts(f.userId, f.input(id, 1000)))).toMatchObject({ ok: true });
    const second = f.input(id, 1000, 9000);
    expect(await insist(() => payProducts(f.userId, second))).toMatchObject({
      ok: true,
      progression: { medalsUnlocked: [] },
    });
    expect(await resolvePaymentAttempt(f.userId, second.key)).not.toHaveProperty("progression");
  });

  it("does not deadlock or stall payments, receipts and undos of one collector", async () => {
    const f = await creditingFixture();
    for (let round = 0; round < 3; round++) {
      const [a, b, c] = await Promise.all([f.product(), f.product(), f.product()]);
      const undone = f.input(a, 1000);
      expect(await insist(() => payProducts(f.userId, undone))).toMatchObject({ ok: true });
      const results = await Promise.all([
        insist(() => undoPayment(f.userId, undone.key)),
        insist(() => payProducts(f.userId, f.input(b))),
        insist(() => f.receive(c, true)),
      ]);
      expect(results).toMatchObject([{ ok: true }, { ok: true }, { ok: true }]);
      expect((await f.progress())!.maturedPoints).toBe((await recomputeUserProgress(f.userId)).derivedTotal);
    }
    expect(stubs.report).not.toHaveBeenCalled();
  });
});
