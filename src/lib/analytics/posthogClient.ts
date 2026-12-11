import posthog, { type CaptureResult, type PostHogConfig } from "posthog-js";
import { AUTH_CHANGE_STORAGE_KEY, getFreshBrowserSession, isAuthSessionStorageEvent } from "@/lib/auth/authSessionChanges";
import { POSTHOG_EVENTS } from "@/lib/constants";

type Pageview = { pathname: string; userId: string | null };
type QueuedCapture = {
  userId: string | null;
  event: string;
  properties: Record<string, unknown>;
  timestamp: Date;
};

let resolvedUserId: string | null | undefined;
let invalidated = false;
let signingOut = false;
let validation: Promise<void> | undefined;
let pendingCaptures: QueuedCapture[] = [];
let lastPageview: Pageview | undefined;
let authCaptureUserId: string | undefined;
let authGeneration = 0;
let blockedShellUserId: string | undefined;

function getShellUserId() {
  return document.querySelector<HTMLElement>("[data-analytics-user-id]")?.dataset.analyticsUserId ?? null;
}

function synchronizeIdentity(userId: string | null) {
  if (posthog.get_property("$user_state") === "identified" && posthog.get_distinct_id() !== userId) {
    posthog.reset();
  }
  resolvedUserId = userId;
  if (blockedShellUserId === userId) blockedShellUserId = undefined;
  if (userId && posthog.get_distinct_id() !== userId) posthog.identify(userId);
}

function invalidateIdentity() {
  authGeneration++;
  resolvedUserId = undefined;
  invalidated = true;
  validation = undefined;
}

function discardPendingCaptures() {
  pendingCaptures = [];
  lastPageview = undefined;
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
  blockedShellUserId = getShellUserId() ?? undefined;
  invalidateIdentity();
  discardPendingCaptures();
  posthog.reset();
}

export function finishPostHogSignOut(succeeded: boolean) {
  signingOut = false;
  if (succeeded) {
    broadcastAuthChange();
  } else {
    void validateVisibleSession();
  }
}

export function capturePostHogAuthSuccess(userId: string, event: string, locale: string) {
  invalidateIdentity();
  discardPendingCaptures();
  broadcastAuthChange();
  authCaptureUserId = userId;
  try {
    synchronizeIdentity(userId);
    posthog.capture(event, { locale });
    invalidated = false;
  } finally {
    authCaptureUserId = undefined;
  }
}

function releasePendingCaptures(userId: string | null) {
  const queued = pendingCaptures;
  pendingCaptures = [];
  for (const capture of queued) {
    if (capture.userId !== userId) continue;
    posthog.capture(capture.event, capture.properties, { timestamp: capture.timestamp });
  }
}

function validateVisibleSession() {
  if (signingOut || validation) return validation;
  const generation = authGeneration;
  const shellUserId = getShellUserId();

  validation = (async () => {
    try {
      const { data, error } = await getFreshBrowserSession();
      if (generation !== authGeneration || error) return;

      const sessionUserId = data?.user.id ?? null;
      const currentShellUserId = getShellUserId();
      if (currentShellUserId && currentShellUserId !== sessionUserId) {
        // A different account can be signed in while this tab still displays the old shell.
        if (shellUserId === currentShellUserId) {
          blockedShellUserId = currentShellUserId;
          discardPendingCaptures();
          posthog.reset();
        }
        return;
      }

      synchronizeIdentity(currentShellUserId);
      invalidated = false;
      releasePendingCaptures(currentShellUserId);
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
  if (userId !== blockedShellUserId && (lastPageview?.pathname !== pathname || lastPageview.userId !== userId)) {
    lastPageview = { pathname, userId };
    pendingCaptures.push({
      event: POSTHOG_EVENTS.PAGEVIEW,
      userId,
      properties: { $current_url: new URL(pathname, window.location.origin).href, $pathname: pathname },
      timestamp: new Date(),
    });
  }

  if (invalidated && userId) {
    void validateVisibleSession();
    return;
  }

  synchronizeIdentity(userId);
  releasePendingCaptures(userId);
}

export function watchPostHogSession() {
  function onStorage(event: StorageEvent) {
    if (!isAuthSessionStorageEvent(event)) return;
    invalidateIdentity();
    void validateVisibleSession();
  }

  function revalidate() {
    if (document.visibilityState !== "visible" || !getShellUserId() || signingOut) return;
    if (!invalidated) invalidateIdentity();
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
const URL_PROPERTY = /(?:url|href|referrer|referer|pathname|link|route)(?:$|_)/i;
const CREDENTIAL_PROPERTY = /(?:email|token|password|authorization)/i;

function normalizePathname(pathname: string): string {
  return pathname.replace(
    /^(\/(?:[a-z]{2}\/)?)(stores|orders|deliveries)\/([^/]+)/,
    (path, prefix: string, resource: string, segment: string) => {
      if (segment === "new" && resource !== "deliveries") return path;
      return `${prefix}${resource}/${resource === "stores" ? ":slug" : ":id"}`;
    },
  );
}

function sanitizeProperty(key: string, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((entry) => sanitizeProperty(key, entry));
  if (value && typeof value === "object") return sanitizeProperties(value as Record<string, unknown>);
  if (typeof value !== "string" || !URL_PROPERTY.test(key)) return value;

  const stripped = value.split(/[?#]/, 1)[0];
  try {
    const url = new URL(stripped);
    url.username = "";
    url.password = "";
    url.pathname = normalizePathname(url.pathname);
    return url.href;
  } catch {
    return normalizePathname(stripped);
  }
}

function sanitizeProperties(properties: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(properties)
      .filter(([key]) => !PRIVATE_PROPERTY.test(key) && !CREDENTIAL_PROPERTY.test(key))
      .map(([key, value]) => [key, sanitizeProperty(key, value)]),
  );
}

const locationProperties = new Set(["$current_url", "$pathname", "$referrer", "$referring_domain"]);

function preparePostHogEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event || typeof document === "undefined" || signingOut) return null;
  // These SDK events can contain raw DOM text, input values, or exception messages.
  if (["$autocapture", "$copy_autocapture", "$rageclick", "$dead_click", "$snapshot", "$exception", "$heatmaps_data"].includes(event.event)) {
    return null;
  }

  const userId = authCaptureUserId ?? getShellUserId();
  if (resolvedUserId === undefined || resolvedUserId !== userId) {
    if (invalidated && userId && userId !== blockedShellUserId && !event.event.startsWith("$")) {
      const safeProperties = sanitizeProperties(event.properties);
      // Replaying through the SDK supplies fresh identity and session metadata.
      const properties = Object.fromEntries(Object.entries(safeProperties).filter(([key]) =>
        key !== "distinct_id" && (!key.startsWith("$") || locationProperties.has(key)),
      ));
      pendingCaptures.push({ userId, event: event.event, properties, timestamp: event.timestamp ?? new Date() });
    }
    return null;
  }

  if (userId && event.properties.distinct_id !== userId) return null;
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
