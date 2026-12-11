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

it("lists the reserved events as pending emission in the technical inventory", () => {
  const inventory = readFileSync("docs/development/posthog.md", "utf8");
  const pending = inventory.split("## Pending emission\n")[1].split("\n## ")[0];
  const names = Array.from(pending.matchAll(/`([^\n`]+)`/g), ([, name]) => name);
  expect(names).toEqual([
    ...Object.values(POSTHOG_EVENTS.SETTINGS),
    POSTHOG_EVENTS.ORDER.CREATE_DISCARDED,
    POSTHOG_EVENTS.ORDER.LIST_PAGE_CHANGED,
    POSTHOG_EVENTS.IMAGE_INTAKE.INTAKE_OPENED,
    POSTHOG_EVENTS.IMAGE_INTAKE.COMPLETED_MANUALLY_CLICKED,
  ]);
  expect(names).toHaveLength(13);
});
