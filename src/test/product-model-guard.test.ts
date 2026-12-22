import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const retiredDelegate =
  /\.(order|orderItem|orderHistory|orderPayment|deliveryOrderItem|paymentAllocationSplit|storeAccountAdjustment(?:Line)?)\s*\.\s*(?:find\w+|count|groupBy|aggregate|create\w*|update\w*|upsert|delete\w*)\s*\(/;
const retiredSql =
  /\b(?:from|join|update|insert into)\s+(?:"?public"?\.)?(?:"order(?=")|order_item|order_history|order_payment|delivery_order_item|payment_allocation_split|store_account_adjustment(?:_line)?)\b/i;
const retiredField =
  /\b(?:settlesTarget|migratedFromOrderId|seenAt)\b|\b(?:splits|allocationSplits|adjustmentLines)\s*:/;

it("keeps retired SQL, relations and fields out of production and tooling", () => {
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
      if (retiredDelegate.test(source) || retiredSql.test(source) || retiredField.test(source)) offenders.add(path);
    }
  }
  expect([...offenders]).toEqual([]);
});

it("keeps retired storage out of the generated model", () => {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  expect(schema).not.toMatch(
    /^model (?:Order|OrderItem|OrderHistory|OrderPayment|DeliveryOrderItem|PaymentAllocationSplit|StoreAccountAdjustment(?:Line)?)\b/m,
  );
  expect(schema).not.toMatch(/^\s*(?:orderId|orderItemId|settlesTarget|migratedFromOrderId|seenAt)\s/m);
  expect(schema).not.toMatch(/^enum (?:OrderHistoryEventType|OrderItemDeliveryState|OrderStatus)\b/m);
  expect(schema).not.toMatch(/enum NotificationSubjectType\s*\{[^}]*\bORDER\b/);
});
