import { AUTH_DEV_COOKIE_PREFIX_BASE } from "@/lib/constants";

/** 32-bit FNV-1a parameters: a tiny, dependency-free hash that runs the same in every runtime. */
const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const HASH_HEX_LENGTH = 8;

type AuthCookiePrefixSource = {
  nodeEnv: string | undefined;
  databaseUrl: string | undefined;
};

function hashFnv1a(value: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash.toString(16).padStart(HASH_HEX_LENGTH, "0");
}

/**
 * Identifies which database a URL points at by host, port and database name only. Credentials and
 * query parameters are left out on purpose: rotating a password or toggling `sslmode` must not change
 * the cookie name (and sign the collector out), and the password must never feed anything visible.
 */
function describeDatabaseTarget(databaseUrl: string | undefined): string | null {
  if (!databaseUrl) {
    return null;
  }
  try {
    const url = new URL(databaseUrl);
    return `${url.hostname.toLowerCase()}:${url.port}${url.pathname}`;
  } catch {
    return null;
  }
}

/**
 * Cookie prefix for Better Auth, or `undefined` to keep Better Auth's default.
 *
 * Production keeps the default (`__Secure-better-auth.*`), so deployed sessions are untouched.
 * Everywhere else the prefix is namespaced per database, for two reasons that both showed up as
 * "signed out for no reason" on `localhost`:
 * - every app on `localhost` shares one cookie jar regardless of port, so another local Better Auth
 *   app writing its own `better-auth.session_token` replaced this one;
 * - the dev databases share a secret, so a cookie minted against one database passed the signature
 *   check on a server pointed at the other, missed the session lookup and was deleted.
 */
export function resolveAuthCookiePrefix({ nodeEnv, databaseUrl }: AuthCookiePrefixSource): string | undefined {
  if (nodeEnv === "production") {
    return undefined;
  }
  const target = describeDatabaseTarget(databaseUrl);
  if (!target) {
    return AUTH_DEV_COOKIE_PREFIX_BASE;
  }
  return `${AUTH_DEV_COOKIE_PREFIX_BASE}-${hashFnv1a(target)}`;
}

/**
 * The prefix for the current process. Shared by the Better Auth config (which writes the cookie) and
 * the proxy (which only checks that it exists), so both always agree on the cookie name.
 */
export function getAuthCookiePrefix(): string | undefined {
  return resolveAuthCookiePrefix({
    nodeEnv: process.env.NODE_ENV,
    databaseUrl: process.env.DATABASE_URL,
  });
}
