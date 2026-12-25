import {
  AUTH_RETURN_TO_PARAM,
  buildAuthAlternativeHref,
  buildVerificationConfirmHref,
  buildVerificationStatusHref,
  getLocaleSegment,
  resolveAuthCallbackURL,
} from "@/lib/auth/authRedirect";
import { describe, expect, it } from "vitest";

describe("authRedirect", () => {
  describe("getLocaleSegment", () => {
    it("returns the locale when the pathname starts with a supported locale", () => {
      expect(getLocaleSegment("/en/dashboard")).toBe("en");
      expect(getLocaleSegment("/es")).toBe("es");
    });

    it("returns null for non-localized paths", () => {
      expect(getLocaleSegment("/dashboard")).toBeNull();
      expect(getLocaleSegment("/fr/dashboard")).toBeNull();
    });
  });

  describe("resolveAuthCallbackURL", () => {
    it("falls back to the orders home for missing or unsafe return targets", () => {
      expect(resolveAuthCallbackURL("en")).toBe("/en/orders?view=pending");
      expect(resolveAuthCallbackURL("es", null)).toBe("/es/orders?view=pending");
      expect(resolveAuthCallbackURL("en", "https://malicious.example")).toBe("/en/orders?view=pending");
      expect(resolveAuthCallbackURL("en", "//malicious.example")).toBe("/en/orders?view=pending");
      expect(resolveAuthCallbackURL("en", "/en/sign-in")).toBe("/en/orders?view=pending");
      expect(resolveAuthCallbackURL("en", "/es/sign-up?x=1")).toBe("/en/orders?view=pending");
    });

    it("keeps safe in-app targets, the dashboard included, and localizes root paths", () => {
      expect(resolveAuthCallbackURL("es", "/payments?tab=upcoming")).toBe("/es/payments?tab=upcoming");
      expect(resolveAuthCallbackURL("es", "/es/dashboard")).toBe("/es/dashboard");
      expect(resolveAuthCallbackURL("en", "/")).toBe("/en");
    });

    it("keeps a destination written in the other locale and moves it to the active one", () => {
      expect(resolveAuthCallbackURL("es", "/en/dashboard?tab=summary")).toBe("/es/dashboard?tab=summary");
      expect(resolveAuthCallbackURL("es", "/en/orders/abc?from=mail")).toBe("/es/orders/abc?from=mail");
      expect(resolveAuthCallbackURL("en", "/es")).toBe("/en");
    });
  });

  describe("link builders", () => {
    it("omits the returnTo parameter when the default callback is used", () => {
      expect(buildAuthAlternativeHref("/sign-up", "en")).toBe("/en/sign-up");
      expect(buildAuthAlternativeHref("/sign-up", "en", "/en/orders?view=pending")).toBe("/en/sign-up");
    });

    it("keeps an explicit dashboard destination on the alternative link", () => {
      const href = buildAuthAlternativeHref("/sign-up", "en", "/en/dashboard");

      expect(new URL(href, "https://pandatrack.local").searchParams.get(AUTH_RETURN_TO_PARAM)).toBe("/en/dashboard");
    });

    it("adds a sanitized returnTo parameter for non-default callbacks", () => {
      const href = buildAuthAlternativeHref("/sign-in", "es", "/payments?tab=upcoming");
      const parsedHref = new URL(href, "https://pandatrack.local");

      expect(parsedHref.pathname).toBe("/es/sign-in");
      expect(parsedHref.searchParams.get(AUTH_RETURN_TO_PARAM)).toBe("/es/payments?tab=upcoming");
    });

    it("builds verification status and confirm links with sanitized callbacks", () => {
      const statusHref = new URL(buildVerificationStatusHref("en", "/es/deliveries"), "https://pandatrack.local");
      const confirmHref = new URL(
        buildVerificationConfirmHref("en", "token-123", "/sign-in"),
        "https://pandatrack.local",
      );

      expect(statusHref.pathname).toBe("/en/verify-email");
      expect(statusHref.searchParams.get(AUTH_RETURN_TO_PARAM)).toBe("/en/deliveries");
      expect(confirmHref.pathname).toBe("/en/verify-email/confirm");
      expect(confirmHref.searchParams.get("token")).toBe("token-123");
      expect(confirmHref.searchParams.get(AUTH_RETURN_TO_PARAM)).toBe("/en/orders?view=pending");
    });
  });
});
