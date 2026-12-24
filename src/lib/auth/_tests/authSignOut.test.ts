import { beforeEach, describe, expect, it, vi } from "vitest";

import { beginPostHogSignOut, finishPostHogSignOut } from "@/lib/analytics/posthogClient";

vi.mock("@/lib/analytics/posthogClient", () => ({
  beginPostHogSignOut: vi.fn(),
  finishPostHogSignOut: vi.fn(),
}));

type SignOutOptions = { fetchOptions?: { onSuccess?: () => void } };

const { signOutMock, clearShareStashMock, clearAllPendingSettlementsMock, callOrder } = vi.hoisted(() => {
  const order: string[] = [];
  return {
    callOrder: order,
    signOutMock: vi.fn(async (_options: { fetchOptions?: { onSuccess?: () => void } }) => {
      order.push("signOut");
    }),
    clearShareStashMock: vi.fn(async () => {
      order.push("clearShareStash");
    }),
    clearAllPendingSettlementsMock: vi.fn(() => {
      order.push("clearAllPendingSettlements");
    }),
  };
});

vi.mock("../auth-client", () => ({ authClient: { signOut: signOutMock } }));
vi.mock("@/lib/pwa/shareStash", () => ({ clearShareStash: clearShareStashMock }));
vi.mock("@/lib/deliveries/pendingSettlementStore", () => ({
  clearAllPendingSettlements: clearAllPendingSettlementsMock,
}));

import { readPendingAttempt, writePendingAttempt } from "@/lib/orders/paymentAttempt";
import { signOutClient } from "../authSignOut";

describe("signOutClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    callOrder.length = 0;
  });

  it("drops the share stash before ending the session, so shared screenshots cannot outlive their owner", async () => {
    await signOutClient();

    expect(beginPostHogSignOut).toHaveBeenCalledOnce();
    expect(clearShareStashMock).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(["clearShareStash", "clearAllPendingSettlements", "signOut"]);
  });

  // MAJOR F9, 2026-08-20 review: `pandatrack:pendingSettlement:*` is per-delivery, keyed by
  // `deliveryId` with no account scoping baked into the key itself, exactly the same shape of leak
  // the share stash exists to prevent. Before the fix this test fails: sign-out never cleared it.
  it("clears every pending-settlement entry before ending the session, like the share stash", async () => {
    await signOutClient();

    expect(clearAllPendingSettlementsMock).toHaveBeenCalledTimes(1);
    expect(callOrder.indexOf("clearAllPendingSettlements")).toBeLessThan(callOrder.indexOf("signOut"));
  });

  it("clears the manual intake draft before the sign-out request", async () => {
    const key = "pandatrack:imageIntake:manualPrefill";
    window.sessionStorage.setItem(key, JSON.stringify({ userId: "A", draft: "private screenshot data" }));
    signOutMock.mockImplementationOnce(async (options: SignOutOptions) => {
      expect(window.sessionStorage.getItem(key)).toBeNull();
      options.fetchOptions?.onSuccess?.();
    });

    await signOutClient();
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });

  it("keeps a payment still without an answer for its owner, and for nobody else", async () => {
    const attempt = { key: "0b6d6d0e-6a5e-4f0e-9a43-0a4f0f0a1b2c", storeId: "s1" };
    writePendingAttempt("A", attempt);

    await signOutClient();
    expect(readPendingAttempt("B")).toBeNull();
    expect(readPendingAttempt("A")).toEqual(attempt);
  });

  it("resets analytics after sign-out succeeds and before the redirect", async () => {
    const onSuccess = vi.fn();
    signOutMock.mockImplementationOnce(async (options: SignOutOptions) => {
      options.fetchOptions?.onSuccess?.();
    });

    await signOutClient({ onSuccess });

    expect(finishPostHogSignOut).toHaveBeenCalledExactlyOnceWith(true);
    expect(finishPostHogSignOut).toHaveBeenCalledBefore(onSuccess);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });
});
