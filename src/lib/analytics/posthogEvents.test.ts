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
