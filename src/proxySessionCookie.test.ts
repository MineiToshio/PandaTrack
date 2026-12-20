import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import proxy from "@/proxy";
import { resolveAuthCookiePrefix } from "@/lib/auth/authCookiePrefix";

// Unlike `proxy.test.ts`, Better Auth's real `getSessionCookie` runs here, so these cases prove which
// cookie names the proxy actually accepts.
const { handleI18nRoutingMock } = vi.hoisted(() => ({
  handleI18nRoutingMock: vi.fn(),
}));

vi.mock("next-intl/middleware", () => ({
  default: vi.fn(() => handleI18nRoutingMock),
}));

const DEV_DATABASE_URL = "postgresql://pandatrack:local-secret@127.0.0.1:5542/pandatrack_dev";
const PRIVATE_URL = "http://localhost:7100/es/dashboard";

function requestWithCookie(url: string, cookie: string): NextRequest {
  return new NextRequest(url, { headers: { cookie } });
}

function expectRedirectToSignIn(response: Response) {
  expect(response.status).toBe(307);
  expect(response.headers.get("location")).toContain("/es/sign-in");
  expect(handleI18nRoutingMock).not.toHaveBeenCalled();
}

describe("proxy session cookie detection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    handleI18nRoutingMock.mockReturnValue(NextResponse.next());
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("outside production", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "development");
      vi.stubEnv("DATABASE_URL", DEV_DATABASE_URL);
    });

    it("accepts this app's namespaced session cookie", () => {
      const prefix = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: DEV_DATABASE_URL });
      const request = requestWithCookie(PRIVATE_URL, `${prefix}.session_token=signed-value`);

      const response = proxy(request);

      expect(handleI18nRoutingMock).toHaveBeenCalledWith(request);
      expect(response.status).toBe(200);
    });

    it("ignores the default cookie another localhost Better Auth app leaves in the shared jar", () => {
      expectRedirectToSignIn(proxy(requestWithCookie(PRIVATE_URL, "better-auth.session_token=foreign-app")));
    });

    it("ignores the cookie minted against another dev database", () => {
      const otherPrefix = resolveAuthCookiePrefix({
        nodeEnv: "development",
        databaseUrl: "postgresql://owner:pw@ep-example-pooler.us-east-1.aws.neon.tech/neondb",
      });

      expectRedirectToSignIn(proxy(requestWithCookie(PRIVATE_URL, `${otherPrefix}.session_token=other-db`)));
    });
  });

  describe("in production", () => {
    beforeEach(() => {
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("DATABASE_URL", DEV_DATABASE_URL);
    });

    it("keeps accepting the existing secure default cookie, so deployed sessions survive", () => {
      const request = requestWithCookie("https://pandatrack.app/es/dashboard", "__Secure-better-auth.session_token=prod");

      const response = proxy(request);

      expect(handleI18nRoutingMock).toHaveBeenCalledWith(request);
      expect(response.status).toBe(200);
    });

    it("does not accept a dev-namespaced cookie", () => {
      const devPrefix = resolveAuthCookiePrefix({ nodeEnv: "development", databaseUrl: DEV_DATABASE_URL });

      expectRedirectToSignIn(
        proxy(requestWithCookie("https://pandatrack.app/es/dashboard", `__Secure-${devPrefix}.session_token=dev`)),
      );
    });
  });
});
