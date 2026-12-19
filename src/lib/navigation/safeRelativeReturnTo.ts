/** Validates a return target read from already-decoded search params. */
export function safeRelativeReturnTo(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^\/(?![\/\\])/.test(value) || /\s/.test(value)) return null;
  return value;
}

export function withRelativeReturnTo(href: string, returnTo: string | null | undefined): string {
  return returnTo ? `${href}?returnTo=${encodeURIComponent(returnTo)}` : href;
}
