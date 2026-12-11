import { render, waitFor } from "@testing-library/react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS } from "@/lib/constants";
import PostHogPageviews from "../PostHogPageviews";

type SessionResponse = Awaited<ReturnType<typeof authClient.getSession>>;

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));
vi.mock("@/lib/auth/auth-client", () => ({ authClient: { getSession: vi.fn() } }));
vi.mock("posthog-js", () => ({
  default: { capture: vi.fn(), identify: vi.fn(), reset: vi.fn(), get_distinct_id: vi.fn(), get_property: vi.fn() },
}));

const collectorSession: SessionResponse = {
  data: {
    session: {} as NonNullable<SessionResponse["data"]>["session"],
    user: {
      id: "user-1",
      email: "collector@example.com",
      name: "Collector",
      emailVerified: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  },
  error: null,
};

describe("PostHogPageviews", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(usePathname).mockReturnValue("/es/dashboard");
    vi.mocked(posthog.get_distinct_id).mockReturnValue("anonymous-id");
  });

  it("resolves each route's session and identifies with only the internal ID before capture", async () => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce({ data: null, error: null });
    vi.mocked(usePathname).mockReturnValue("/es/sign-in");
    const { rerender } = render(<PostHogPageviews />);
    await waitFor(() => expect(posthog.capture).toHaveBeenCalledTimes(1));
    expect(posthog.identify).not.toHaveBeenCalled();

    vi.mocked(authClient.getSession).mockResolvedValueOnce(collectorSession);
    vi.mocked(usePathname).mockReturnValue("/es/dashboard");
    rerender(<PostHogPageviews />);

    await waitFor(() => expect(posthog.capture).toHaveBeenCalledTimes(2));
    expect(posthog.identify).toHaveBeenCalledExactlyOnceWith("user-1");
    expect(vi.mocked(posthog.identify).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(posthog.capture).mock.invocationCallOrder[1]);
    expect(posthog.capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.PAGEVIEW);
  });

  it("clears a persisted account before capturing an anonymous visit", async () => {
    vi.mocked(posthog.get_distinct_id).mockReturnValue("previous-user");
    vi.mocked(posthog.get_property).mockReturnValue("identified");
    vi.mocked(authClient.getSession).mockResolvedValueOnce({ data: null, error: null });

    render(<PostHogPageviews />);

    await waitFor(() => expect(posthog.capture).toHaveBeenCalledTimes(1));
    expect(posthog.reset).toHaveBeenCalledExactlyOnceWith();
    expect(posthog.reset).toHaveBeenCalledBefore(vi.mocked(posthog.capture));
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("discards a session response if sign-out reset the SDK while it was in flight", async () => {
    const response = Promise.resolve(collectorSession);
    vi.mocked(authClient.getSession).mockReturnValueOnce(response);
    render(<PostHogPageviews />);

    vi.mocked(posthog.get_distinct_id).mockReturnValue("after-reset");
    await response;

    expect(posthog.identify).not.toHaveBeenCalled();
    expect(posthog.capture).not.toHaveBeenCalled();
  });
});
