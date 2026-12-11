import posthog, { type CaptureResult, type PostHogConfig } from "posthog-js";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS } from "@/lib/constants";

const AUTH_CHANGE_STORAGE_KEY = "pandatrack:analytics:auth-change";
const BETTER_AUTH_STORAGE_KEY = "better-auth.message";

type Pageview = { pathname: string; userId: string | null };

let resolvedUserId: string | null | undefined;
let invalidated = false;
let signingOut = false;
let validation: Promise<void> | undefined;
let pageviews: Pageview[] = [];
let lastPageview: Pageview | undefined;
let authCaptureUserId: string | undefined;
let authGeneration = 0;
let lastAnnouncedUserId: string | undefined;

function getShellUserId() {
  return document.querySelector<HTMLElement>("[data-analytics-user-id]")?.dataset.analyticsUserId ?? null;
}

function synchronizeIdentity(userId: string | null) {
  if (posthog.get_property("$user_state") === "identified" && posthog.get_distinct_id() !== userId) {
    posthog.reset();
  }
  resolvedUserId = userId;
  if (userId && posthog.get_distinct_id() !== userId) posthog.identify(userId);
  if (userId && lastAnnouncedUserId !== userId) {
    lastAnnouncedUserId = userId;
    broadcastAuthChange();
  }
}

function invalidateIdentity(reset = true) {
  authGeneration++;
  resolvedUserId = undefined;
  invalidated = true;
  validation = undefined;
  pageviews = [];
  lastPageview = undefined;
  if (reset) posthog.reset();
}

function broadcastAuthChange() {
  try {
    window.localStorage.setItem(AUTH_CHANGE_STORAGE_KEY, crypto.randomUUID());
  } catch {
    // The session is also checked when another tab comes back into view.
  }
}

export function beginPostHogSignOut() {
  signingOut = true;
  invalidateIdentity();
}

export function finishPostHogSignOut(succeeded: boolean) {
  signingOut = false;
  if (succeeded) {
    lastAnnouncedUserId = undefined;
    broadcastAuthChange();
  } else {
    void validateVisibleSession();
  }
}

export function capturePostHogAuthSuccess(userId: string, event: string, locale: string) {
  invalidateIdentity(false);
  authCaptureUserId = userId;
  try {
    synchronizeIdentity(userId);
    posthog.capture(event, { locale });
    invalidated = false;
  } finally {
    authCaptureUserId = undefined;
  }
}

function capturePageviews(userId: string | null) {
  const queued = pageviews;
  pageviews = [];
  for (const pageview of queued) {
    if (pageview.userId !== userId) continue;
    posthog.capture(POSTHOG_EVENTS.PAGEVIEW, {
      $current_url: new URL(pageview.pathname, window.location.origin).href,
      $pathname: pageview.pathname,
    });
  }
}

function validateVisibleSession() {
  if (signingOut || validation) return validation;
  const generation = authGeneration;
  const shellUserId = getShellUserId();

  validation = (async () => {
    try {
      const { data, error } = await authClient.getSession({
        query: { disableRefresh: true, disableCookieCache: true },
      });
      if (generation !== authGeneration || error) return;

      const sessionUserId = data?.user.id ?? null;
      const currentShellUserId = getShellUserId();
      if (currentShellUserId && currentShellUserId !== sessionUserId) {
        // A different account can be signed in while this tab still displays the old shell.
        pageviews = [];
        return;
      }

      synchronizeIdentity(currentShellUserId);
      invalidated = false;
      capturePageviews(currentShellUserId);
    } catch {
      // Keep the gate closed. The next navigation, focus or online event retries.
    } finally {
      if (generation === authGeneration) {
        validation = undefined;
        if (shellUserId !== getShellUserId() && invalidated) void validateVisibleSession();
      }
    }
  })();
  return validation;
}

export function recordPostHogPageview(pathname: string) {
  if (signingOut) return;
  const userId = getShellUserId();
  if (lastPageview?.pathname !== pathname || lastPageview.userId !== userId) {
    lastPageview = { pathname, userId };
    pageviews.push(lastPageview);
  }

  if (invalidated && userId) {
    void validateVisibleSession();
    return;
  }

  synchronizeIdentity(userId);
  capturePageviews(userId);
}

export function watchPostHogSession() {
  function onStorage(event: StorageEvent) {
    if (event.key !== AUTH_CHANGE_STORAGE_KEY && event.key !== BETTER_AUTH_STORAGE_KEY) return;
    invalidateIdentity();
    void validateVisibleSession();
  }

  function revalidate() {
    if (document.visibilityState !== "visible" || !getShellUserId() || signingOut) return;
    if (!invalidated) invalidateIdentity(false);
    void validateVisibleSession();
  }

  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) revalidate();
  }

  window.addEventListener("storage", onStorage);
  window.addEventListener("online", revalidate);
  window.addEventListener("pageshow", onPageShow);
  document.addEventListener("visibilitychange", revalidate);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("online", revalidate);
    window.removeEventListener("pageshow", onPageShow);
    document.removeEventListener("visibilitychange", revalidate);
  };
}

const PRIVATE_PROPERTY = /^(?:\$?email|\$?name|\$?username|\$?title|\$?token|\$?code|\$?password|\$elements.*|\$el_text|\$el_attr.*|\$?search_keyword|\$?(?:initial_)?(?:utm_.*|gclid|fbclid|msclkid))$/i;
const URL_PROPERTY = /(?:url|href|referrer|referer|pathname|link)(?:$|_)/i;
const CREDENTIAL_PROPERTY = /(?:email|token|password|authorization)/i;

function sanitizeProperty(key: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitizeProperty(key, entry));
  if (value && typeof value === "object") return sanitizeProperties(value as Record<string, unknown>);
  if (typeof value !== "string" || !URL_PROPERTY.test(key)) return value;

  const stripped = value.split(/[?#]/, 1)[0];
  try {
    const url = new URL(stripped);
    url.username = "";
    url.password = "";
    return url.href;
  } catch {
    return stripped;
  }
}

function sanitizeProperties(properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([key]) => !PRIVATE_PROPERTY.test(key) && !CREDENTIAL_PROPERTY.test(key))
      .map(([key, value]) => [key, sanitizeProperty(key, value)]),
  );
}

function preparePostHogEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || typeof document === "undefined") return null;
  const userId = authCaptureUserId ?? getShellUserId();
  if (resolvedUserId === undefined || resolvedUserId !== userId) return null;
  if (userId && event.properties.distinct_id !== userId) return null;
  // These SDK events can contain raw DOM text, input values, or exception messages.
  if (["$autocapture", "$copy_autocapture", "$rageclick", "$dead_click", "$snapshot", "$exception", "$heatmaps_data"].includes(event.event)) {
    return null;
  }
  return {
    ...event,
    properties: {
      ...sanitizeProperties(event.properties),
      // The SDK uses its public project key to route the event.
      token: posthog.config.token,
    },
    $set: event.$set ? sanitizeProperties(event.$set) : undefined,
    $set_once: event.$set_once ? sanitizeProperties(event.$set_once) : undefined,
  };
}

export const postHogPrivacyOptions = {
  persistence: "memory",
  autocapture: false,
  mask_all_text: true,
  mask_all_element_attributes: true,
  capture_exceptions: false,
  capture_dead_clicks: false,
  capture_performance: false,
  disable_session_recording: true,
  enable_heatmaps: false,
  disable_surveys: true,
  disable_product_tours: true,
  save_campaign_params: false,
  save_referrer: false,
  before_send: preparePostHogEvent,
} satisfies Partial<PostHogConfig>;
