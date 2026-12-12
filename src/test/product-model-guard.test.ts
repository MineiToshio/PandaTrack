import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it("keeps frozen purchase tables out of application queries and actions", () => {
  const offenders: string[] = [];
  for (const root of ["src/lib/data", "src/lib/orders", "src/app"]) {
    for (const name of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (!name.endsWith(".ts") || name.includes("_tests/") || (root === "src/app" && !name.includes("_actions/")))
        continue;
      const path = join(root, name);
      const source = readFileSync(path, "utf8");
      if (
        /\.(order|orderItem|orderHistory|orderPayment|deliveryOrderItem|storeAccountAdjustment(?:Line)?)\s*\.\s*(?:find\w+|count|groupBy|aggregate|create\w*|update\w*|upsert|delete\w*)\s*\(/.test(
          source,
        ) ||
        /\b(?:from|join|update|insert into)\s+"(?:order|order_item|order_history|order_payment|delivery_order_item)"/i.test(
          source,
        )
      )
        offenders.push(path);
    }
  }
  expect(offenders).toEqual([]);
});
