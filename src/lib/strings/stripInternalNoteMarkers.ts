import { IMAGE_INTAKE_MARKER_NAMESPACE } from "@/lib/imageIntake/imageIntakeMarker";

/** Namespace of the idempotency markers the bulk importers wrote into notes. */
const IMPORT_MARKER_NAMESPACE = "import";

/**
 * One internal provenance marker, `[namespace:payload]`. Only the namespaces the importers and image
 * intake ever wrote are matched, so a collector's own bracketed text (`[ojo: sin caja]`) is left alone.
 */
const MARKER_SOURCE = `\\[(?:${IMPORT_MARKER_NAMESPACE}|${IMAGE_INTAKE_MARKER_NAMESPACE}):[^\\]\\r\\n]*\\]`;

/** A run of markers with the whitespace around it, so removal never leaves a gap behind. */
const MARKER_RUN = new RegExp(`\\s*(?:${MARKER_SOURCE}\\s*)+`, "g");

const MAX_PARAGRAPH_BREAK = 2;

/**
 * Removes the internal provenance markers from a user-facing note.
 *
 * A marker that sat at the start or end of the note disappears together with its separator; one in
 * the middle is replaced by a single space, or by a paragraph break when it was on its own line. A
 * note that becomes empty is returned as `null`. A note without markers is returned untouched, so
 * the function is idempotent and never rewrites text it does not own.
 */
export function stripInternalNoteMarkers(note: string | null): string | null {
  if (note === null) return null;
  if (!new RegExp(MARKER_SOURCE).test(note)) return note;
  const stripped = note
    .replace(MARKER_RUN, (match) => {
      const breaks = (match.match(/\n/g) ?? []).length;
      return breaks > 0 ? "\n".repeat(Math.min(breaks, MAX_PARAGRAPH_BREAK)) : " ";
    })
    .trim();
  return stripped === "" ? null : stripped;
}

/** Whether a note still carries an internal provenance marker. */
export function hasInternalNoteMarker(note: string | null): boolean {
  return note !== null && new RegExp(MARKER_SOURCE).test(note);
}
