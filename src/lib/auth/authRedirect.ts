import { ROUTES } from "@/lib/constants";

export const AUTH_RETURN_TO_PARAM = "returnTo";

export function getLocaleSegment(pathname: string): string | null {
  const localeMatch = pathname.match(/^\/(es|en)(\/|$)/);
  return localeMatch?.[1] ?? null;
}

function toLocalizedPath(pathname: string, locale: string): string {
  const localeInPath = getLocaleSegment(pathname);

  // A link written in the other language keeps its destination and takes the active locale.
  if (localeInPath) {
    return `/${locale}${pathname.slice(localeInPath.length + 1)}`;
  }

  if (pathname === "/") {
    return `/${locale}`;
  }

  return `/${locale}${pathname}`;
}

/** Where a collector lands after signing in without a destination of their own. It carries a query. */
function getAppHomeURL(locale: string): string {
  return `/${locale}${ROUTES.appHome}`;
}

export function resolveAuthCallbackURL(locale: string, returnTo?: string | null) {
  const defaultPath = getAppHomeURL(locale);

  if (!returnTo || !returnTo.startsWith("/") || returnTo.startsWith("//")) {
    return defaultPath;
  }

  let parsedReturnTo: URL;
  try {
    parsedReturnTo = new URL(returnTo, "https://pandatrack.local");
  } catch {
    return defaultPath;
  }

  const localizedPath = toLocalizedPath(parsedReturnTo.pathname, locale);
  const localizedPathWithoutLocale = localizedPath.replace(/^\/(es|en)/, "") || "/";

  if (
    localizedPathWithoutLocale === ROUTES.signIn ||
    localizedPathWithoutLocale === ROUTES.signUp ||
    localizedPathWithoutLocale === ROUTES.forgotPassword
  ) {
    return defaultPath;
  }

  return `${localizedPath}${parsedReturnTo.search}`;
}

export function buildAuthAlternativeHref(basePath: string, locale: string, returnTo?: string | null) {
  const hrefBase = `/${locale}${basePath}`;
  const callbackURL = resolveAuthCallbackURL(locale, returnTo);

  if (callbackURL === getAppHomeURL(locale)) {
    return hrefBase;
  }

  const href = new URL(hrefBase, "https://pandatrack.local");
  href.searchParams.set(AUTH_RETURN_TO_PARAM, callbackURL);

  return `${href.pathname}${href.search}`;
}

export function buildVerificationStatusHref(locale: string, returnTo?: string | null) {
  const resolvedReturnTo = resolveAuthCallbackURL(locale, returnTo);
  const href = new URL(`/${locale}${ROUTES.verifyEmailStatus}`, "https://pandatrack.local");
  href.searchParams.set(AUTH_RETURN_TO_PARAM, resolvedReturnTo);

  return `${href.pathname}${href.search}`;
}

export function buildVerificationConfirmHref(locale: string, token: string, returnTo?: string | null) {
  const resolvedReturnTo = resolveAuthCallbackURL(locale, returnTo);
  const href = new URL(`/${locale}${ROUTES.verifyEmailStatus}/confirm`, "https://pandatrack.local");
  href.searchParams.set("token", token);
  href.searchParams.set(AUTH_RETURN_TO_PARAM, resolvedReturnTo);

  return `${href.pathname}${href.search}`;
}
