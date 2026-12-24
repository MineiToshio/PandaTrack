import { z } from "zod";
import type { Prisma } from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import type {
  PayConflictReason,
  PaymentAttemptState,
  PaymentReceipt,
  PayProductsInput,
  PayProductsResult,
  UndoPaymentResult,
} from "@/lib/orders/payProducts.types";
import { paymentAttemptKeySchema, paymentReceiptSchema, payProductsSchema } from "@/lib/orders/payProductsValidation";
import { resolveSplitStep } from "@/lib/orders/splitPaymentAmount";
import type { ProgressionDelta } from "../progression/accrual";
import { runSerializableTransaction } from "../serializableTransaction";
import { getCollectorToday } from "./productPaymentQueries";
import { readProducts, type Product } from "./productQueries";
import {
  afterPaymentCommit,
  creditProductPayment,
  recomputeAfterPaymentRemoval,
  recordPayment,
  settleProductPayment,
  type ProductPaymentCredit,
} from "./storePaymentMutations";

type Line = PayProductsInput["lines"][number];
type PaymentDecision =
  | Exclude<PayProductsResult, { ok: true }>
  | { ok: true; receipt: PaymentReceipt; replayed: true }
  | { ok: true; receipt: PaymentReceipt; replayed: false; credit: ProductPaymentCredit; stored: Prisma.JsonObject };

// A parcel keeps its id on arrival. An edit can also leave the balance unchanged.
const undoReceiptSchema = paymentReceiptSchema.extend({
  versions: z.array(z.object({ updatedAt: z.string(), received: z.boolean() })),
});

function samePayment(input: PayProductsInput, receipt: PaymentReceipt): boolean {
  const lines = new Map(receipt.lines.map((line) => [line.productId, line]));
  return (
    input.storeId === receipt.storeId &&
    input.currencyCode === receipt.currencyCode &&
    input.paymentDate === receipt.paymentDate &&
    input.lines.length === receipt.lines.length &&
    input.lines.every(({ productId, amountMinor, balanceMinor }) => {
      const saved = lines.get(productId);
      return (
        saved?.amountMinor === amountMinor &&
        balanceMinor === saved.lineTotalMinor - saved.paidAfterMinor + saved.amountMinor
      );
    })
  );
}

function conflictFor(p: Product | undefined, line: Line, currency: string, date: Date): PayConflictReason | null {
  if (!p) return "NOT_FOUND";
  if (p.cancelledAt) return "CANCELLED";
  if (p.currencyCode !== currency) return "CURRENCY_CHANGED";
  if (!p.balance && p.paid > 0) return "ALREADY_PAID";
  if (p.balance !== line.balanceMinor) return "BALANCE_CHANGED";
  if (date < p.purchaseDate) return "DATE_BEFORE_PURCHASE";
  if (line.amountMinor > p.balance || line.amountMinor % resolveSplitStep(currency)) return "AMOUNT_INVALID";
  return null;
}

export async function payProducts(userId: string, input: PayProductsInput): Promise<PayProductsResult> {
  const parsed = payProductsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "validation" };
  const { key, storeId, currencyCode, paymentDate, lines } = parsed.data;
  const result = await runSerializableTransaction<PaymentDecision>(async (tx) => {
    const attempt = await tx.storePaymentAttempt.findUnique({
      where: { userId_key: { userId, key } },
      select: { paymentId: true, receipt: true },
    });
    if (attempt) {
      if (!attempt.paymentId) return { ok: false, error: "KEY_CLOSED" };
      const receipt = paymentReceiptSchema.parse(attempt.receipt);
      if (!samePayment(parsed.data, receipt)) return { ok: false, error: "KEY_REUSED" };
      return { ok: true, receipt, replayed: true };
    }
    const date = new Date(paymentDate);
    if (date > (await getCollectorToday(userId, tx))) return { ok: false, error: "DATE_IN_FUTURE" };
    const ids = lines.map((line) => line.productId);
    const products = await readProducts(userId, { storeId, id: { in: ids } }, tx);
    const byId = new Map(products.map((p) => [p.id, p]));
    const conflicts = lines.flatMap((line) => {
      const reason = conflictFor(byId.get(line.productId), line, currencyCode, date);
      return reason ? [{ productId: line.productId, reason }] : [];
    });
    if (conflicts.length) return { ok: false, error: "CONFLICT", conflicts };

    const totalMinor = lines.reduce((sum, line) => sum + line.amountMinor, 0);
    const targets = ids.map((id) => byId.get(id)!);
    const receipt: PaymentReceipt = {
      storeId,
      currencyCode,
      paymentDate,
      totalMinor,
      lines: targets.map((p, index) => ({
        productId: p.id,
        name: p.name,
        amountMinor: lines[index].amountMinor,
        lineTotalMinor: p.lineTotal,
        paidAfterMinor: p.paid + lines[index].amountMinor,
        deliveryId: p.delivery?.id ?? null,
      })),
    };
    const versions = targets.map((p) => ({
      updatedAt: p.updatedAt.toISOString(),
      received: p.deliveryState === "DELIVERED",
    }));
    const payment = await recordPayment(
      tx,
      { userId, storeId, currencyCode, amount: totalMinor, paymentDate: date },
      lines.map(({ productId, amountMinor }) => ({ purchasedProductId: productId, amountMinor })),
    );
    const stored = { ...receipt, versions };
    await tx.storePaymentAttempt.create({
      data: { userId, key, paymentId: payment.id, receipt: stored },
      select: { key: true },
    });
    const credit = await creditProductPayment(tx, products);
    return { ok: true, receipt, replayed: false, credit, stored };
  });
  if (!result.ok) return result;
  const { receipt, replayed } = result;
  if (result.replayed) return { ok: true, receipt, replayed, progression: await takeAnnouncement(userId, key) };
  const progression = await settleProductPayment(userId, result.credit);
  if (progression?.medalsUnlocked.length || progression?.rankUp) {
    // This response can still be lost, and a medal is granted only once. Keep it for whoever asks again.
    await afterPaymentCommit("save_announcement", () =>
      prisma.storePaymentAttempt.updateMany({
        where: { userId, key, receipt: { equals: result.stored } },
        data: { receipt: { ...result.stored, progression } },
      }),
    );
  }
  return { ok: true, receipt, replayed, progression };
}

/** Hands over the announcement the first response carried, to exactly one caller. */
function takeAnnouncement(userId: string, key: string): Promise<ProgressionDelta | null> {
  return afterPaymentCommit("take_announcement", async () => {
    const attempt = await prisma.storePaymentAttempt.findUnique({
      where: { userId_key: { userId, key } },
      select: { receipt: true },
    });
    const { progression, ...rest } = (attempt?.receipt ?? {}) as Prisma.JsonObject;
    if (!attempt?.receipt || !progression) return null;
    // Matching the exact stored value makes the removal the claim: a second reader changes nothing.
    const { count } = await prisma.storePaymentAttempt.updateMany({
      where: { userId, key, receipt: { equals: attempt.receipt } },
      data: { receipt: rest },
    });
    return count ? (progression as ProgressionDelta) : null;
  });
}

export async function resolvePaymentAttempt(userId: string, key: string): Promise<PaymentAttemptState> {
  const identity = { userId, key: paymentAttemptKeySchema.parse(key) };
  // Let the unique index arbitrate first. A separate statement after commit sees the winner
  // even when it was still uncommitted when the insert started.
  await prisma.storePaymentAttempt.createMany({ data: [identity], skipDuplicates: true });
  const attempt = await prisma.storePaymentAttempt.findUniqueOrThrow({
    where: { userId_key: identity },
    select: { paymentId: true, receipt: true },
  });
  if (!attempt.paymentId) return { status: "closed" };
  const receipt = paymentReceiptSchema.parse(attempt.receipt);
  const progression = await takeAnnouncement(userId, identity.key);
  return { status: "recorded", receipt, ...(progression && { progression }) };
}

export async function undoPayment(userId: string, key: string): Promise<UndoPaymentResult> {
  const identity = { userId, key: paymentAttemptKeySchema.parse(key) };
  const result = await runSerializableTransaction<UndoPaymentResult & { deleted?: boolean }>(async (tx) => {
    const attempt = await tx.storePaymentAttempt.findUnique({
      where: { userId_key: identity },
      select: { paymentId: true, receipt: true },
    });
    if (!attempt) return { ok: false, error: "NOT_FOUND" };
    const { paymentId } = attempt;
    if (!paymentId) return { ok: true };
    const receipt = undoReceiptSchema.parse(attempt.receipt);
    const ids = receipt.lines.map((line) => line.productId);
    const products = await readProducts(userId, { storeId: receipt.storeId, id: { in: ids } }, tx);
    const byId = new Map(products.map((p) => [p.id, p]));
    for (const [index, line] of receipt.lines.entries()) {
      const p = byId.get(line.productId);
      const version = receipt.versions[index];
      const allocation = p?.allocations.find((a) => a.payment.id === paymentId);
      if (
        !p ||
        p.cancelledAt ||
        p.currencyCode !== receipt.currencyCode ||
        p.lineTotal !== line.lineTotalMinor ||
        p.paid !== line.paidAfterMinor ||
        (p.delivery?.id ?? null) !== line.deliveryId ||
        version?.received !== (p.deliveryState === "DELIVERED") ||
        version.updatedAt !== p.updatedAt.toISOString() ||
        !allocation ||
        allocation.amountMinor !== line.amountMinor ||
        allocation.payment.amount !== receipt.totalMinor ||
        allocation.payment.allocations.length !== ids.length ||
        allocation.payment.settledByDeliveryId ||
        allocation.consumedByDeliveryId
      )
        return { ok: false, error: "CHANGED" };
    }
    await tx.storePayment.delete({ where: { id: paymentId, userId, settledByDeliveryId: null }, select: { id: true } });
    return { ok: true, deleted: true };
  });
  if (!result.ok) return result;
  if (result.deleted) await recomputeAfterPaymentRemoval(userId);
  return { ok: true };
}
