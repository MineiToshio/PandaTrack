"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { recordPostHogPageview, watchPostHogSession } from "@/lib/analytics/posthogClient";

export default function PostHogPageviews() {
  const pathname = usePathname();

  useLayoutEffect(watchPostHogSession, []);
  useLayoutEffect(() => {
    if (pathname) recordPostHogPageview(pathname);
  }, [pathname]);

  return null;
}


// The private layout can replace its account without a pathname change after a router refresh.
export function PostHogShellIdentity({ userId }: { userId: string }) {
  useLayoutEffect(() => {
    recordPostHogPageview(window.location.pathname);
  }, [userId]);

  return null;
}
