import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Single-source guard for "how many whole days past its due date is this?".
 *
 * That arithmetic existed THREE times, and the third had drifted: `OrderDetailContent` wrapped it in
 * `Math.max(1, …)`, so an order due today read "Atrasado 1 día" there and "Atrasado" everywhere else.
 * All three are now one definition — `getOverdueDays` in `src/lib/arrivalWindow.ts`, which
 * `getDeliveryOverdueDays` delegates to.
 *
 * THE EXEMPTION IS A MAP OF COUNTS, NOT A LIST OF NAMES, and that is the whole design. Run against
 * all of `src/`, the pattern legitimately matches two files, and two of its three hits are not
 * lateness at all: `DeliveryDetailHero` counts FORWARD to an arrival (`windowStartsIn` /
 * `windowEndsIn`), which has nothing to unify with. A name-based exemption would either have gone
 * permanently red over correct code, or would have tolerated the very regression it exists to catch.
 * Counting fixes both: the budget outside the map is ZERO, so re-pasting a deleted copy cannot stay
 * green (a budget of 1 would have let it).
 *
 * THE EXEMPTION EXPIRED ON ITS OWN, AS DESIGNED, and that is worth recording because it is the part
 * of this scan people are tempted to weaken. `OrderDetailContent` carried an entry of 1 while its
 * copy was still tracked debt; when the follow-up removed that copy its count dropped to 0, the
 * self-verification below went red over the stale entry, and the entry was RETIRED rather than the
 * assertion loosened. Its `today` and its floor had to go in the same pass: fixing the wall-clock
 * instant while keeping `Math.max(1, …)` would still have printed "Atrasado 1 día" on an order due
 * today. The civil-day half is guarded by `src/test/civil-day-guard.test.ts`.
 *
 * WHAT IT CANNOT SEE, by design:
 *
 *   - the same arithmetic spelled differently: a division by a variable computed elsewhere, a
 *     `differenceInDays` from a date library, or a `Math.floor` variant. The pattern covers the
 *     shapes this repo has actually written.
 *   - whether a hit inside the map is still CORRECT. It fixes the count, not the semantics.
 *
 * FIXING A HIT: import `getOverdueDays` from `@/lib/arrivalWindow` and delete the local copy. Never
 * add the file to the map to make the scan pass.
 */

const SRC_DIR = join(process.cwd(), "src");

/**
 * Crosses nested parentheses (the operands are `x.getTime() - y.getTime()`, so a `[^)]*` stops at
 * the first inner `)` and never reaches the divisor) and accepts the divisor as a NAMED CONSTANT,
 * which is how the canonical implementation writes it. A pattern that missed either shape would see
 * only the copy this change deletes, and would then pass trivially forever.
 */
const OVERDUE_FORMULA =
  /Math\.ceil\([\s\S]{0,160}?\/\s*(?:MS_PER_DAY|86_400_000|86400000|24\s*\*\s*60\s*\*\s*60\s*\*\s*1000)/g;

const EXPECTED_HITS: Record<string, number> = {
  "src/lib/arrivalWindow.ts": 1,
  // NOT lateness: `daysToWindow` / `daysToEnd` count forward to an arrival that has not happened.
  "src/app/[locale]/(app)/deliveries/[id]/_components/DeliveryDetailHero.tsx": 2,
};

function listSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      listSourceFiles(full, out);
    } else if (/\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function countHits(absolutePath: string): number {
  return (readFileSync(absolutePath, "utf8").match(OVERDUE_FORMULA) ?? []).length;
}

/** Repo-relative, POSIX-shaped, so the map keys read like the paths people write in review. */
function toKey(absolutePath: string): string {
  return relative(process.cwd(), absolutePath).split(sep).join("/");
}

describe("overdue formula single-source guard", () => {
  /**
   * The pattern proves it still matches the real text of every exempt file BEFORE anything is
   * counted. Both previous drafts of this scan were born red because the pattern silently matched
   * nothing, and a structural red like that pushes the next reader to weaken the assertion rather
   * than repair it.
   */
  it.each(Object.entries(EXPECTED_HITS))("still recognises the arithmetic in %s", (path, expected) => {
    expect(countHits(join(process.cwd(), path))).toBe(expected);
  });

  it("has no copy of the formula anywhere outside the map", () => {
    const offenders = listSourceFiles(SRC_DIR)
      .map((file) => [toKey(file), countHits(file)] as const)
      .filter(([key, hits]) => hits > 0 && EXPECTED_HITS[key] === undefined)
      .map(([key, hits]) => `${key} → ${hits}`);

    expect(offenders).toEqual([]);
  });

  it("uses the shared arrival predicate in the product workspace", () => {
    for (const file of [
      "src/lib/data/orders/pendingProductsByStoreQueries.ts",
      "src/lib/orders/storeGroupOverdue.ts",
      "src/app/[locale]/(app)/orders/_components/share/ArrivalMeta.tsx",
    ]) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      expect(source).toContain("resolveArrivalState(");
    }
  });

  it("uses one payment-due predicate for the figures and for the list they link to", () => {
    for (const file of [
      "src/lib/data/orders/pendingProductsByStoreQueries.ts",
      "src/lib/data/dashboard/dashboardAggregation.ts",
    ]) {
      expect(readFileSync(join(process.cwd(), file), "utf8")).toContain("matchesPaymentDue(");
    }
  });
});
