import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const frozenDelegate =
  /\.(order|orderItem|orderHistory|orderPayment|deliveryOrderItem|paymentAllocationSplit|storeAccountAdjustment(?:Line)?)\s*\.\s*(?:find\w+|count|groupBy|aggregate|create\w*|update\w*|upsert|delete\w*)\s*\(/;
const frozenSql =
  /\b(?:from|join|update|insert into)\s+(?:"?public"?\.)?(?:"order(?=")|order_item|order_history|order_payment|delivery_order_item|payment_allocation_split|store_account_adjustment(?:_line)?)\b/i;
const frozenField =
  /\b(?:settlesTarget|migratedFromOrderId|seenAt)\b|\b(?:splits|allocationSplits|adjustmentLines)\s*:|\b(?:paymentAllocations|allocations|medalUnlocks|payment)\s*:\s*true\b/;
const returning =
  /\.(?:storePayment|paymentAllocation|medalUnlock|imageIntakeUsage)\.(?:find\w+|create|update|upsert|delete|createManyAndReturn|updateManyAndReturn)$/;

it("keeps retired SQL, relations and implicit scalar reads out of production and tooling", () => {
  const offenders = new Set<string>();
  for (const root of ["src/lib/data", "src/lib/orders", "src/app", "scripts"]) {
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (
        !/\.(?:ts|mjs)$/.test(name) ||
        name.includes("_tests/") ||
        (root === "src/app" && !name.includes("_actions/"))
      )
        continue;
      const path = join(root, name);
      const source = readFileSync(path, "utf8");
      if (frozenDelegate.test(source) || frozenSql.test(source) || frozenField.test(source)) offenders.add(path);
      if (!/\.(storePayment|paymentAllocation|medalUnlock|imageIntakeUsage)\./.test(source)) continue;
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest);
      function visit(node: ts.Node) {
        if (ts.isCallExpression(node) && returning.test(node.expression.getText(file))) {
          const args = node.arguments[0];
          if (
            !args ||
            !ts.isObjectLiteralExpression(args) ||
            !args.properties.some((property) => property.name?.getText(file) === "select")
          )
            offenders.add(path);
        }
        ts.forEachChild(node, visit);
      }
      visit(file);
    }
  }
  expect([...offenders]).toEqual([]);
});

it("lets the database supply the compatibility default so Prisma never inserts that column", () => {
  const lines = readFileSync("prisma/schema.prisma", "utf8").split("\n");
  for (const line of lines.filter((value) => /^\s*settlesTarget\s/.test(value))) {
    expect(line).toContain("@ignore");
  }
});
