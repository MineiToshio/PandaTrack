import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { POSTHOG_EVENTS } from "@/lib/constants";

describe("PostHog event catalog", () => {
  it.each([
    ["ORDER", "CREATE_DELIVERY_CLICKED"],
    ["ORDER", "DETAIL_MORE_MENU_OPENED"],
    ["DELIVERY", "CREATE_FLOW_OPENED"],
    ["DELIVERY", "CREATED"],
    ["STORE", "REVIEW_WRITE_CLICKED"],
  ] as const)("omits retired event %s.%s", (surface, event) => {
    expect(POSTHOG_EVENTS[surface]).not.toHaveProperty(event);
  });
});

it("documents uninstrumented proposals outside the active registry", () => {
  const inventory = readFileSync("docs/development/posthog.md", "utf8");
  const pending = inventory.split("## Pending emission\n")[1].split("\n## ")[0];
  const names = Array.from(pending.matchAll(/`([^\n`]+)`/g), ([, name]) => name);
  const active: readonly string[] = Object.values(POSTHOG_EVENTS).flatMap((category) =>
    typeof category === "string" ? [category] : Object.values(category),
  );

  expect(names).toHaveLength(13);
  expect(names.filter((name) => active.includes(name))).toEqual([]);
  expect(POSTHOG_EVENTS).not.toHaveProperty("SETTINGS");
});

it("counts PAGEVIEW once and keeps both FRD totals aligned with the registry", () => {
  const frd = readFileSync(
    "docs/product/prd-01-public-landing/frd-02-growth-and-observability-foundation/frd-02-growth-and-observability-foundation.md",
    "utf8",
  );
  const entries = Object.entries(POSTHOG_EVENTS);
  const count = entries.reduce((sum, [, category]) =>
    sum + (typeof category === "string" ? 1 : Object.keys(category).length), 0);
  const total = `${count} events across ${entries.length} categories`;

  expect(frd.match(/\d+ events across \d+ categories/g)).toEqual([total, total]);
  expect(frd).toContain("| `PAGEVIEW` | 1 | `$pageview` |");
});
