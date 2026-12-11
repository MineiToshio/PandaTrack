import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { usePathname } from "next/navigation";
import posthog, { type CaptureResult } from "posthog-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "@/lib/auth/auth-client";
import { beginPostHogSignOut, finishPostHogSignOut, postHogPrivacyOptions } from "@/lib/analytics/posthogClient";
import { POSTHOG_EVENTS } from "@/lib/constants";
import RankLadderViewedCapture from "../../(app)/progress/ranks/_components/RankLadderViewedCapture";
import PostHogPageviews from "../PostHogPageviews";

type SessionResponse = Awaited<ReturnType<typeof authClient.getSession>>;

const { events, identity } = vi.hoisted(() => ({
  events: [] as CaptureResult[],
  identity: { id: "anonymous", state: "anonymous" },
}));

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));
vi.mock("@/lib/auth/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("posthog-js", () => ({
  default: {
    config: { token: "test-project" },
    capture: vi.fn(),
    identify: vi.fn((id: string) => { identity.id = id; identity.state = "identified"; }),
    reset: vi.fn(() => { identity.id = "anonymous"; identity.state = "anonymous"; }),
    get_distinct_id: () => identity.id,
    get_property: () => identity.state,
  },
}));

function session(userId: string): SessionResponse {
  return {
    data: {
      session: {} as NonNullable<SessionResponse["data"]>["session"],
      user: {
        id: userId,
        email: "collector@example.test",
        name: "Collector",
        emailVerified: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    },
    error: null,
  };
}

function notifyAuthChange() {
  window.dispatchEvent(new StorageEvent("storage", { key: "pandatrack:analytics:auth-change" }));
}

function surfaces(userId: string, showRanks = false) {
  return (
    <>
      <PostHogPageviews />
      <div data-analytics-user-id={userId}>
        {showRanks && <RankLadderViewedCapture currentRankIndex={2} />}
      </div>
    </>
  );
}

describe("PostHogPageviews", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authClient.getSession).mockReset();
    beginPostHogSignOut();
    finishPostHogSignOut(true);
    vi.clearAllMocks();
    events.length = 0;
    vi.mocked(posthog.capture).mockImplementation((event, props) => {
      const prepared = postHogPrivacyOptions.before_send({
        uuid: "test-event", event, properties: { distinct_id: identity.id, ...props },
      });
      if (prepared) events.push(prepared);
      return prepared ?? undefined;
    });
    vi.mocked(usePathname).mockReturnValue("/es/dashboard");
  });

  it("drops a click during a slow account transition and identifies B before the real rank emitter", async () => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session("A"));
    const { rerender } = render(surfaces("A"));
    await waitFor(() => expect(events[0]?.properties.distinct_id).toBe("A"));
    const response = Promise.withResolvers<SessionResponse>();
    vi.mocked(authClient.getSession).mockReturnValueOnce(response.promise);
    act(notifyAuthChange);

    posthog.capture("delegated_click");
    expect(events.some(({ event }) => event === "delegated_click")).toBe(false);

    await act(async () => response.resolve(session("B")));
    // The old shell is still on screen, even though the cookie now belongs to B.
    posthog.capture("delegated_click");
    expect(events.some(({ event }) => event === "delegated_click")).toBe(false);

    vi.mocked(usePathname).mockReturnValue("/es/progress/ranks");
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session("B"));
    rerender(surfaces("B", true));
    await waitFor(() => expect(events.at(-1)?.properties.distinct_id).toBe("B"));
    expect(events.at(-1)).toMatchObject({
      event: POSTHOG_EVENTS.PROGRESSION.PROGRESS_RANK_LADDER_VIEWED,
      properties: { distinct_id: "B" },
    });
  });

  it("captures the rank mount under B on the very first navigation from A", async () => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session("A"));
    const { rerender } = render(surfaces("A"));
    await waitFor(() => expect(events[0]?.properties.distinct_id).toBe("A"));

    vi.mocked(usePathname).mockReturnValue("/es/progress/ranks");
    rerender(surfaces("B", true));
    expect(vi.mocked(posthog.reset).mock.invocationCallOrder.at(-1))
      .toBeLessThan(vi.mocked(posthog.identify).mock.invocationCallOrder.at(-1)!);
    expect(events.at(-1)).toMatchObject({
      event: POSTHOG_EVENTS.PROGRESSION.PROGRESS_RANK_LADDER_VIEWED,
      properties: { distinct_id: "B" },
    });
  });

  it("releases a click and a rank mount after revalidation confirms the same account", async () => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session("B"));
    const { rerender } = render(surfaces("B"));
    await waitFor(() => expect(events[0]?.properties.distinct_id).toBe("B"));
    const response = Promise.withResolvers<SessionResponse>();
    vi.mocked(authClient.getSession).mockReturnValueOnce(response.promise);
    act(notifyAuthChange);

    posthog.capture("delegated_click", { source: "orders", $device_id: "stale-device" });
    vi.mocked(usePathname).mockReturnValue("/es/progress/ranks");
    rerender(surfaces("B", true));
    expect(events).toHaveLength(1);

    await act(async () => response.resolve(session("B")));

    expect(events.map(({ event }) => event)).toEqual([
      POSTHOG_EVENTS.PAGEVIEW,
      "delegated_click",
      POSTHOG_EVENTS.PAGEVIEW,
      POSTHOG_EVENTS.PROGRESSION.PROGRESS_RANK_LADDER_VIEWED,
    ]);
    expect(events.every(({ properties }) => properties.distinct_id === "B")).toBe(true);
    expect(events[1].properties).toMatchObject({ source: "orders" });
    expect(events[1].properties).not.toHaveProperty("$device_id");
  });

  it("keeps short visits across a second same-account session signal", async () => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session("B"));
    const { rerender } = render(surfaces("B"));
    await waitFor(() => expect(events).toHaveLength(1));
    const first = Promise.withResolvers<SessionResponse>();
    const second = Promise.withResolvers<SessionResponse>();
    vi.mocked(authClient.getSession).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    fireEvent(window, new Event("online"));
    vi.mocked(usePathname).mockReturnValue("/es/deliveries");
    rerender(surfaces("B"));
    act(notifyAuthChange);
    vi.mocked(usePathname).mockReturnValue("/es/orders");
    rerender(surfaces("B"));

    await act(async () => first.resolve(session("B")));
    expect(events).toHaveLength(1);
    await act(async () => second.resolve(session("B")));
    expect(events.map(({ properties }) => [properties.$pathname, properties.distinct_id])).toEqual([
      ["/es/dashboard", "B"], ["/es/deliveries", "B"], ["/es/orders", "B"],
    ]);
  });

  it("queues a short visit across a failed lookup and retries in route order", async () => {
    vi.mocked(authClient.getSession).mockRejectedValueOnce(new Error("offline"));
    vi.mocked(usePathname).mockReturnValue("/es/deliveries");
    const { rerender } = render(surfaces("B"));
    await act(async () => {});
    expect(events).toEqual([]);
    const response = Promise.withResolvers<SessionResponse>();
    vi.mocked(authClient.getSession).mockReturnValueOnce(response.promise);
    vi.mocked(usePathname).mockReturnValue("/es/orders");
    rerender(surfaces("B"));
    await act(async () => response.resolve(session("B")));

    expect(events.map(({ properties }) => [properties.$pathname, properties.distinct_id]))
      .toEqual([["/es/deliveries", "B"], ["/es/orders", "B"]]);
    expect(authClient.getSession).toHaveBeenCalledTimes(2);
  });

  it("drops queued visits when sign-out wins a race against session resolution", async () => {
    const response = Promise.withResolvers<SessionResponse>();
    vi.mocked(authClient.getSession).mockReturnValueOnce(response.promise);
    const { rerender } = render(surfaces("A"));
    beginPostHogSignOut();
    finishPostHogSignOut(true);
    vi.mocked(usePathname).mockReturnValue("/es/sign-in");
    rerender(<PostHogPageviews />);
    await act(async () => response.resolve(session("A")));

    expect(posthog.identify).not.toHaveBeenCalled();
    expect(events.map(({ properties }) => [properties.$pathname, properties.distinct_id]))
      .toEqual([["/es/sign-in", "anonymous"]]);
  });
});
