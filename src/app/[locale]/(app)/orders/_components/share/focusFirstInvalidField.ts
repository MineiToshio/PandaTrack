const INVALID_FIELD = '[aria-invalid="true"], [data-invalid="true"], [role="alert"]';
const FOCUSABLE = "input, select, textarea, button";

/**
 * Brings the first error of a form into view and focuses the control it belongs to, in reading
 * order. Long forms fail validation with the offending field off screen, where nothing visible
 * would explain why saving did nothing.
 *
 * `[role="alert"]` covers the controls that cannot carry `aria-invalid` (a date picker is a
 * button): their message sits beside them, so the control is found through the shared parent.
 */
export function focusFirstInvalidField(container: HTMLElement | null) {
  const match = container?.querySelector<HTMLElement>(INVALID_FIELD);
  if (!match) return;
  const field = match.matches(FOCUSABLE) ? match : match.parentElement?.querySelector<HTMLElement>(FOCUSABLE);
  const target = field ?? match;
  // jsdom does not implement scrolling.
  if (typeof target.scrollIntoView === "function") target.scrollIntoView({ behavior: "smooth", block: "center" });
  field?.focus({ preventScroll: true });
}
