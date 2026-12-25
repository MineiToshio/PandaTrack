import { beforeEach, describe, expect, it, vi } from "vitest";
import { POSTHOG_EVENTS } from "@/lib/constants";

const { getSession, correctArrival, capture, revalidate } = vi.hoisted(() => ({
  getSession: vi.fn(),
  correctArrival: vi.fn(),
  capture: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: revalidate }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession }));
vi.mock("@/lib/data/deliveries/deliveryMutations", () => ({ correctArrival }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: () => ({ capture, shutdown: vi.fn() }) }));
vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (scope: unknown) => void) => callback({ setTag: vi.fn(), setContext: vi.fn() }),
  captureException: vi.fn(),
}));

import { correctArrivalAction } from "../correctArrivalAction";

const DELIVERY = "clh1234567890abcdefghijk";
const [A, B] = ["clh0000000000abcdefghijk", "clh0000000001abcdefghijk"];
const date = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const expected = { productIds: [A, B], receivedDate: "2026-01-05", cost: 0, currencyCode: "PEN", exchangeRate: null };

function submit(overrides: Record<string, string> = {}) {
  const formData = new FormData();
  const fields = {
    deliveryId: DELIVERY,
    receivedDate: "2026-01-04",
    cost: "0",
    currencyCode: "PEN",
    productIds: JSON.stringify([A]),
    expected: JSON.stringify(expected),
    ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) formData.set(key, value);
  return correctArrivalAction(null, formData);
}

describe("correctArrivalAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSession.mockResolvedValue({ user: { id: "user-1" } });
    correctArrival.mockResolvedValue({
      ok: true,
      addedCount: 0,
      removedCount: 1,
      revertedTotals: [{ currencyCode: "PEN", amountMinor: 7500 }],
    });
  });

  it("sends the correction with what the collector was looking at", async () => {
    expect(await submit()).toEqual({ success: true, deliveryId: DELIVERY });
    expect(correctArrival).toHaveBeenCalledWith(DELIVERY, "user-1", {
      productIds: [A],
      receivedDate: date("2026-01-04"),
      cost: 0,
      currencyCode: "PEN",
      exchangeRate: null,
      expected: { ...expected, receivedDate: date("2026-01-05") },
    });
    expect(revalidate).toHaveBeenCalled();
    // Counts and flags only: no amounts, no names.
    expect(capture).toHaveBeenCalledWith({
      distinctId: "user-1",
      event: POSTHOG_EVENTS.DELIVERY.ARRIVAL_CORRECTED,
      properties: { added: 0, removed: 1, date_changed: true, reverted_payments: true },
    });
  });

  it("keeps the rate of a real cost and drops one that has nothing to convert", async () => {
    await submit({ cost: "5", currencyCode: "USD", exchangeRate: "3.5" });
    expect(correctArrival.mock.lastCall![2]).toMatchObject({ cost: 500, exchangeRate: 3.5 });
    await submit({ cost: "0", currencyCode: "USD", exchangeRate: "3.5" });
    expect(correctArrival.mock.lastCall![2]).toMatchObject({ cost: 0, exchangeRate: null });
  });

  it.each([
    ["no products", { productIds: "[]" }],
    ["a future date", { receivedDate: "2999-01-01" }],
    ["no baseline", { expected: "" }],
    ["a malformed baseline", { expected: "{" }],
    ["an unreadable cost", { cost: "abc" }],
  ])("refuses %s before reaching the data", async (_case, overrides) => {
    expect(await submit(overrides)).toMatchObject({ success: false, error: "validation" });
    expect(correctArrival).not.toHaveBeenCalled();
  });

  it("passes a refusal on without claiming a change", async () => {
    correctArrival.mockResolvedValue({ ok: false, error: "ARRIVAL_CHANGED" });
    expect(await submit()).toEqual({ success: false, error: "ARRIVAL_CHANGED" });
    expect(revalidate).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
  });

  it("refuses without a session and hides unexpected failures", async () => {
    correctArrival.mockRejectedValue(new Error("db down"));
    expect(await submit()).toEqual({ success: false, error: "server_error" });
    getSession.mockResolvedValue(null);
    expect(await submit()).toEqual({ success: false, error: "unauthorized" });
  });
});
