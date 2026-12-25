import createMiddleware from "next-intl/middleware";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { getSessionCookie } from "better-auth/cookies";
import { ROUTES } from "@/lib/constants";
import { getAuthCookiePrefix } from "@/lib/auth/authCookiePrefix";
import { AUTH_RETURN_TO_PARAM } from "@/lib/auth/authRedirect";
import { routing } from "./i18n/routing";

const LEGACY_PURCHASES_ROUTE_PREFIX = "/purchases";
const LOCALIZED_HOME_PATH = "/";

const handleI18nRouting = createMiddleware({
  ...routing,
  localeDetection: true,
});

const PRIVATE_ROUTE_PREFIXES = [
  ROUTES.dashboard,
  ROUTES.orders,
  ROUTES.deliveries,
  ROUTES.payments,
  ROUTES.budget,
  ROUTES.progress,
  ROUTES.stores,
  ROUTES.settings,
  ROUTES.admin,
] as const;

function getLocalizedPath(pathname: string): { locale: string; localizedPath: string } | null {
  const localeMatch = pathname.match(/^\/(es|en)(\/.*)?$/);

  if (!localeMatch) {
    return null;
  }

  return {
    locale: localeMatch[1],
    localizedPath: localeMatch[2] ?? "/",
  };
}

/**
 * Presence check only (the signature and the session are verified by the server render). The prefix
 * must match the one Better Auth writes with, or a dev session would read as signed out here, and a
 * cookie another localhost app left behind would read as signed in.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return getSessionCookie(request.headers, { cookiePrefix: getAuthCookiePrefix() }) !== null;
}

function isPrivateLocalizedPath(localizedPath: string) {
  return PRIVATE_ROUTE_PREFIXES.some((privatePath) => {
    return localizedPath === privatePath || localizedPath.startsWith(`${privatePath}/`);
  });
}

export default function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const localizedPathData = getLocalizedPath(pathname);

  if (pathname === ROUTES.orders || pathname === ROUTES.stores || pathname === ROUTES.deliveries) {
    const redirectUrl = new URL(request.url);
    redirectUrl.pathname = `/${routing.defaultLocale}${pathname}`;
    return NextResponse.redirect(redirectUrl);
  }

  // Handle static-page fallbacks before rendering: Next.js can append a layout redirect's
  // Location twice on the first cache miss. Keep the layout guard for unmatched paths.
  if (!localizedPathData && pathname !== "/") {
    return NextResponse.redirect(new URL(`/${routing.defaultLocale}`, request.url));
  }

  if (
    localizedPathData &&
    (localizedPathData.localizedPath === LEGACY_PURCHASES_ROUTE_PREFIX ||
      localizedPathData.localizedPath.startsWith(`${LEGACY_PURCHASES_ROUTE_PREFIX}/`))
  ) {
    const redirectUrl = new URL(request.url);
    redirectUrl.pathname = `/${localizedPathData.locale}${localizedPathData.localizedPath.replace(
      LEGACY_PURCHASES_ROUTE_PREFIX,
      ROUTES.orders,
    )}`;
    return NextResponse.redirect(redirectUrl, 308);
  }

  if (localizedPathData && localizedPathData.localizedPath === LOCALIZED_HOME_PATH) {
    if (hasSessionCookie(request)) {
      const appHomeUrl = new URL(`/${localizedPathData.locale}${ROUTES.appHome}`, request.url);
      return NextResponse.redirect(appHomeUrl);
    }
  }

  if (localizedPathData && isPrivateLocalizedPath(localizedPathData.localizedPath)) {
    if (!hasSessionCookie(request)) {
      const signInUrl = new URL(`/${localizedPathData.locale}${ROUTES.signIn}`, request.url);
      const returnTo = `${request.nextUrl.pathname}${request.nextUrl.search}`;
      signInUrl.searchParams.set(AUTH_RETURN_TO_PARAM, returnTo);
      return NextResponse.redirect(signInUrl);
    }
  }

  return handleI18nRouting(request);
}

export const config = {
  // Match localized routes, bare listing links and public static fallbacks.
  matcher: [
    "/",
    "/(es|en)/:path*",
    "/:locale((?!(?:api|_next|_vercel|ingest|monitoring|apple-icon|dev-global-error)(?:/|$))[^/.]+)/:publicPage(privacy|terms)?",
  ],
};
