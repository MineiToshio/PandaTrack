/**
 * Hosts `next dev` may serve its scripts to besides localhost: the ones the developer already
 * trusts for sign-in. Without them, a phone on the same network gets a page where nothing responds.
 */
export function getDevHosts(extraOrigins: string | undefined): string[] {
  const origins = (extraOrigins ?? "").split(",").map((origin) => origin.trim());
  const hosts = origins.filter((origin) => URL.canParse(origin)).map((origin) => new URL(origin).hostname);
  return [...new Set(hosts)].filter(Boolean);
}
