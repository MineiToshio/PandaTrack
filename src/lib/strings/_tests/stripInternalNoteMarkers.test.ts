import { describe, expect, it } from "vitest";
import { hasInternalNoteMarker, stripInternalNoteMarkers } from "../stripInternalNoteMarkers";

const NOTION = "[import:notion-pedidos:0123456789abcdef]";
const CHAT = "[import:whatsapp-some-store:fedcba9876543210]";
const PHOTO = "[image-intake:0123456789abcdef]";

describe("stripInternalNoteMarkers", () => {
  it("turns a note that is only a marker into null", () => {
    expect(stripInternalNoteMarkers(NOTION)).toBeNull();
    expect(stripInternalNoteMarkers(CHAT)).toBeNull();
    expect(stripInternalNoteMarkers(PHOTO)).toBeNull();
    expect(stripInternalNoteMarkers(`  ${PHOTO}\n`)).toBeNull();
  });

  it("drops a trailing marker and its paragraph separator", () => {
    expect(stripInternalNoteMarkers(`Pagado a medias\n\n${NOTION}`)).toBe("Pagado a medias");
    expect(stripInternalNoteMarkers(`Pagado a medias ${CHAT}`)).toBe("Pagado a medias");
  });

  it("drops a leading marker", () => {
    expect(stripInternalNoteMarkers(`${PHOTO}\n\nLlega en marzo`)).toBe("Llega en marzo");
  });

  it("joins the text around a marker that sat in the middle", () => {
    expect(stripInternalNoteMarkers(`Antes\n\n${NOTION}\n\nDespues`)).toBe("Antes\n\nDespues");
    expect(stripInternalNoteMarkers(`Antes ${NOTION} despues`)).toBe("Antes despues");
  });

  it("removes several markers without leaving a gap", () => {
    expect(stripInternalNoteMarkers(`a ${NOTION} ${PHOTO} b`)).toBe("a b");
    expect(stripInternalNoteMarkers(`${NOTION}\n${PHOTO}`)).toBeNull();
  });

  it("keeps the inner line breaks of the text it preserves", () => {
    expect(stripInternalNoteMarkers(`linea 1\nlinea 2\n\n${NOTION}`)).toBe("linea 1\nlinea 2");
  });

  it("leaves bracketed text the collector wrote alone", () => {
    expect(stripInternalNoteMarkers("[ojo: sin caja] revisar")).toBe("[ojo: sin caja] revisar");
    expect(stripInternalNoteMarkers("[import] sin dos puntos")).toBe("[import] sin dos puntos");
  });

  it("returns a note without markers untouched, whitespace included", () => {
    expect(stripInternalNoteMarkers("  texto  ")).toBe("  texto  ");
    expect(stripInternalNoteMarkers("")).toBe("");
    expect(stripInternalNoteMarkers(null)).toBeNull();
  });

  it("is idempotent", () => {
    for (const note of [`a\n\n${NOTION}`, `${PHOTO}`, `a ${CHAT} b`, "plain", null]) {
      const once = stripInternalNoteMarkers(note);
      expect(stripInternalNoteMarkers(once)).toBe(once);
    }
  });
});

describe("hasInternalNoteMarker", () => {
  it("detects markers anywhere in the note and ignores plain text", () => {
    expect(hasInternalNoteMarker(`texto ${NOTION}`)).toBe(true);
    expect(hasInternalNoteMarker(PHOTO)).toBe(true);
    expect(hasInternalNoteMarker("texto [nota: x]")).toBe(false);
    expect(hasInternalNoteMarker(null)).toBe(false);
  });
});
