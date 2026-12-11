import { afterAll, beforeAll, expect, it, vi } from "vitest";
import posthog from "posthog-js";
import { recordPostHogPageview } from "./posthogClient";

vi.mock("@sentry/nextjs", () => ({
  init: vi.fn(),
  replayIntegration: vi.fn(),
  captureRouterTransitionStart: vi.fn(),
}));

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test_project");
  vi.spyOn(posthog, "_send_request").mockImplementation(() => {});
  await import("@/instrumentation-client");
});

afterAll(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("removes private DOM text and credentials from the real SDK payload, including pageleave and person properties", () => {
  const currentUrl = "/en/reset-password?token=RESET_SECRET&code=OAUTH_SECRET&q=ada%40example.test#PRIVATE_HASH";
  window.history.replaceState(null, "", currentUrl);
  document.title = "Ada Example account";
  recordPostHogPageview("/en/reset-password");
  const pageview = posthog.capture("$pageview");
  expect(pageview).toBeDefined();
  expect(JSON.stringify(pageview)).not.toMatch(/Ada Example|RESET_SECRET|OAUTH_SECRET|PRIVATE_HASH/);

  const click = document.createElement("button");
  click.textContent = "Ada Example";
  click.setAttribute("data-ph-event", "synthetic_safe_click");
  document.body.append(click);
  const capture = vi.spyOn(posthog, "capture");
  click.click();
  click.remove();

  expect(capture).toHaveBeenCalledWith("synthetic_safe_click", undefined);
  expect(capture.mock.calls.some(([name]) => name === "$autocapture")).toBe(false);
  const event = posthog.capture("$pageleave", {
    $elements_chain: "button;text=Ada Example",
    $el_text: "Ada Example",
    $referrer: "https://example.test/index?email=ada%40example.test",
    $external_click_url: "https://example.test/continue?code=LINK_SECRET",
  }, {
    $set_once: { $initial_current_url: new URL(currentUrl, window.location.origin).href, email: "ada@example.test" },
  });

  expect(event).toMatchObject({
    properties: {
      token: "phc_test_project",
      $current_url: new URL("/en/reset-password", window.location.origin).href,
      $referrer: "https://example.test/index",
      $external_click_url: "https://example.test/continue",
    },
    $set_once: { $initial_current_url: new URL("/en/reset-password", window.location.origin).href },
  });
  expect(JSON.stringify(event)).not.toMatch(/Ada Example|ada[@%]|RESET_SECRET|OAUTH_SECRET|LINK_SECRET|PRIVATE_HASH/);
});

it("normalizes private dynamic routes in the real SDK payload", () => {
  const store = "/es/stores/ada-example-7aac12";
  const order = "/en/orders/clprivateorderid/edit";
  const previousDelivery = "/es/deliveries/clprivatedeliveryid";
  window.history.replaceState(null, "", `${store}?code=secret`);
  recordPostHogPageview(store);

  const event = posthog.capture("synthetic_safe_click", {
    $pathname: store,
    $referrer: new URL(previousDelivery, location.origin).href,
    route: order,
  }, {
    $set_once: { $initial_current_url: new URL(store, location.origin).href },
  });

  expect(event).toMatchObject({
    properties: {
      $current_url: new URL("/es/stores/:slug", location.origin).href,
      $pathname: "/es/stores/:slug",
      $referrer: new URL("/es/deliveries/:id", location.origin).href,
      route: "/en/orders/:id/edit",
    },
    $set_once: { $initial_current_url: new URL("/es/stores/:slug", location.origin).href },
  });
  expect(JSON.stringify(event)).not.toMatch(/ada-example-7aac12|clprivateorderid|clprivatedeliveryid|code=secret/);
});
