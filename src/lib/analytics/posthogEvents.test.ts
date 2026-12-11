import { describe, expect, it } from "vitest";
import { POSTHOG_EVENTS } from "@/lib/constants";

describe("PostHog event catalog", () => {
  it.each([
    ["ORDER", "DETAIL_MORE_MENU_OPENED"],
    ["STORE", "REVIEW_WRITE_CLICKED"],
  ] as const)("omits retired event %s.%s", (surface, event) => {
    expect(POSTHOG_EVENTS[surface]).not.toHaveProperty(event);
  });
});
