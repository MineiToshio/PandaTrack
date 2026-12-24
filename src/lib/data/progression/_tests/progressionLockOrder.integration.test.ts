import { describe, expect, it, onTestFinished } from "vitest";
import { prisma } from "@/lib/prisma";
import { localDatabase, paymentDay, paymentFixture } from "../../orders/_tests/paymentFixtures";
import { POINT_RULE_KEYS, PROGRESSION_ENTITY_TYPES } from "../pointRules";
import { lockUserProgress } from "../progressLock";
import { awardPoints, purgeProgressionLedger, voidUserProgressionPoints } from "../progressionMutations";

/** Transactions queued for this collector's progression lock. */
async function countWaiting(userId: string): Promise<number> {
  const [row] = await prisma.$queryRaw<{ waiting: number }[]>`
    SELECT count(*)::int AS waiting
    FROM pg_locks
    WHERE locktype = 'advisory' AND NOT granted
      AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
      AND ((classid::bigint << 32) | objid::bigint) = hashtextextended(${"user_progress:" + userId}, 0)`;
  return row.waiting;
}

describe.skipIf(!localDatabase)(
  "voiding and purging one collector's points together in PostgreSQL",
  { timeout: 30_000 },
  () => {
    it.each(["purge", "void"])("finishes both when the %s is first in line", async (first) => {
      const f = await paymentFixture();
      const admin = await paymentFixture();
      onTestFinished(async () => {
        await prisma.adminAuditLog.deleteMany({ where: { actorId: admin.userId } });
      });
      await awardPoints(prisma, {
        userId: f.userId,
        ruleKey: POINT_RULE_KEYS.ORDER_CREATED,
        entityType: PROGRESSION_ENTITY_TYPES.ORDER,
        entityId: "fixture",
        points: 5,
        occurredOn: paymentDay,
        source: "LIVE",
      });

      const purge = () => purgeProgressionLedger(f.userId);
      const voidPoints = () =>
        voidUserProgressionPoints({ actorId: admin.userId, targetUserId: f.userId, reason: "Fixture" });

      // Holding the lock queues both in a known order, each one having done all it does before asking for it.
      const running: Promise<unknown>[] = [];
      await prisma.$transaction(async (tx) => {
        await lockUserProgress(tx, f.userId);
        for (const operation of first === "purge" ? [purge, voidPoints] : [voidPoints, purge]) {
          running.push(operation());
          await expect.poll(() => countWaiting(f.userId), { timeout: 4_000 }).toBe(running.length);
        }
      });

      const results = await Promise.allSettled(running);
      const purged = { status: "fulfilled", value: { deletedEntries: 1 } };
      const voided = { status: "fulfilled", value: { ok: true, voidedEntryCount: first === "purge" ? 0 : 1 } };
      expect(results).toMatchObject(first === "purge" ? [purged, voided] : [voided, purged]);
      expect(await prisma.pointLedgerEntry.count({ where: { userId: f.userId } })).toBe(0);
    });
  },
);
