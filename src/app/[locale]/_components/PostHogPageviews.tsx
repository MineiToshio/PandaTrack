"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS } from "@/lib/constants";

export default function PostHogPageviews() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname) return;

    let active = true;
    const distinctId = posthog.get_distinct_id();

    async function capturePageview() {
      // Auth navigation can commit before Better Auth refreshes its cached session.
      const { data: session, error } = await authClient.getSession({ query: { disableRefresh: true } });

      // A superseded navigation or sign-out invalidates this session response.
      if (!active || error || posthog.get_distinct_id() !== distinctId) return;

      const userId = session?.user.id;
      if (posthog.get_property("$user_state") === "identified" && distinctId !== userId) {
        posthog.reset();
      }
      if (userId) posthog.identify(userId);

      posthog.capture(POSTHOG_EVENTS.PAGEVIEW);
    }

    void capturePageview().catch(() => {});
    return () => { active = false; };
  }, [pathname]);

  return null;
}
