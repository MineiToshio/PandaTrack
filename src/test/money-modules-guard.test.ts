import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MONEY_MODULES = [
  "src/lib/data/dashboard/dashboardRollup.ts",
  "src/lib/data/dashboard/dashboardAggregation.ts",
  "src/lib/data/dashboard/dashboardQueries.ts",
  "src/lib/data/orders/storePaymentQueries.ts",
  "src/lib/data/orders/orderPaymentAllocations.ts",
  "src/lib/data/orders/productQueries.ts",
  "src/lib/data/notifications/reminderCandidateQueries.ts",
  "src/lib/orders/paymentSummary.ts",
  "src/lib/orders/storePaymentPresentation.ts",
  // Splits one payment into the amounts written against each product. Its sole job is producing a
  // money figure, and the mark carries no amount, so weighing a split by it would invent one.
  "src/lib/orders/splitPaymentAmount.ts",
] as const;

const COVERAGE_REFERENCE = /paidDeclared(?:At)?|paid_declared_at/;

describe("money modules guard", () => {
  it("still points at files that exist", () => {
    // An entry that silently stops matching a real path turns this whole guard green forever.
    const missing = MONEY_MODULES.filter((relative) => !existsSync(join(process.cwd(), relative)));
    expect(missing, `Renamed or moved money modules; update the list rather than dropping them:\n${missing}`).toEqual(
      [],
    );
  });

  it("keeps the paid mark out of every module that produces a money figure (I1)", () => {
    const violations: string[] = [];

    for (const relative of MONEY_MODULES) {
      const source = readFileSync(join(process.cwd(), relative), "utf8");
      source.split("\n").forEach((line, index) => {
        if (COVERAGE_REFERENCE.test(line)) violations.push(`${relative}:${index + 1} — ${line.trim()}`);
      });
    }

    expect(
      violations,
      "A paid mark carries no amount, so any money figure derived from it is invented. These modules " +
        "compute the collector's debts, dashboard totals and payment reminders and must not read it:\n" +
        `${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("names the modules that actually own the money figures", () => {
    // Asserted against the shipped files, not a fixture: the list is only protection while it is
    // still pointed at the code that computes debt, dashboard totals and reminders.
    const debt = readFileSync(join(process.cwd(), "src/lib/data/orders/storePaymentQueries.ts"), "utf8");
    expect(debt).toContain("debtMinor");

    const reminders = readFileSync(
      join(process.cwd(), "src/lib/data/notifications/reminderCandidateQueries.ts"),
      "utf8",
    );
    expect(reminders).toContain("projectProduct(row).balance");
  });
});
