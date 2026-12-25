"use client";

import { ArrowLeft, ArrowRight, GripVertical, ImageIcon, UploadCloud, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { type DragEvent, useEffect, useId, useRef, useState } from "react";
import posthog from "posthog-js";
import Card from "@/components/core/Card";
import Modal from "@/components/modules/Modal/Modal";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { ACCEPTED_IMAGE_MIME_TYPES } from "@/lib/imageIntake/constants";
import { cn } from "@/lib/styles";

export type IntakeAttachment = {
  id: string;
  file: File;
  previewUrl: string;
};

export type IntakeUploadPanelProps = {
  attachments: IntakeAttachment[];
  onFilesAdded: (files: File[]) => void;
  /**
   * Reports a drop that carried something this surface cannot use (a PDF, a folder, an iPhone
   * HEIC). Only drops report it: the file picker already filters by `accept`, and a paste that
   * carries no image is a normal paste that must be left alone.
   */
  onUnsupportedFiles: () => void;
  onRemove: (id: string) => void;
  /**
   * Moves the attachment at `fromIndex` to `toIndex`, keeping every other one in place. Indices
   * rather than ids because position is the whole subject here: the extraction reads the photos as
   * one conversation in the order this list shows them.
   */
  onReorder: (fromIndex: number, toIndex: number) => void;
};

/**
 * Shared chrome for the two reorder controls, so the pair cannot drift apart visually.
 *
 * Tap target >=44x44 on mobile via the `::before` pseudo (same mechanism as
 * `IconButton`/`StorePaymentRow`): padding inside the fixed `size-7` box never grows it, so
 * `inset:-8px` expands the hit area outward instead. `md:before:inset-0` drops the extra area on
 * desktop. No extra clearance needed between the pair: they sit at opposite ends of the tile via
 * `justify-between`, and even the narrowest supported tile (two columns on a 320px viewport)
 * leaves tens of pixels between the expanded boxes, well past the 16px (8+8) that would overlap.
 */
const REORDER_BUTTON_CLASS = cn(
  "relative flex size-7 items-center justify-center rounded-full",
  "[color:var(--text-secondary)] [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)]",
  "before:absolute before:[inset:-8px] before:content-['']",
  "hover:[color:var(--text-primary)]",
  "focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
  "md:before:inset-0",
);

/** True when the MIME type is one this surface, and the server validator, accepts. */
function isAcceptedImageType(mimeType: string): boolean {
  return (ACCEPTED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

type TransferReadResult = { accepted: File[]; rejectedCount: number };

/**
 * Pulls the usable images out of a drop or paste payload.
 *
 * `items` is read in preference to `files` because it is the only side that tells a real file from a
 * dragged string, and because a dropped directory arrives as an item whose `getAsFile()` yields
 * nothing usable rather than as a `File`. Anything that is not an accepted image is counted instead
 * of discarded, so the caller can tell "the payload had no files at all" from "it had files and they
 * were refused" and report the second case instead of swallowing it.
 */
function readTransferredImages(source: DataTransfer | null | undefined): TransferReadResult {
  const accepted: File[] = [];
  let rejectedCount = 0;

  const items = source?.items;
  if (items && items.length > 0) {
    for (const item of Array.from(items)) {
      if (item.kind !== "file") continue;
      const file = typeof item.getAsFile === "function" ? item.getAsFile() : null;
      if (!file || !isAcceptedImageType(file.type)) {
        rejectedCount += 1;
        continue;
      }
      accepted.push(file);
    }
    return { accepted, rejectedCount };
  }

  for (const file of Array.from(source?.files ?? [])) {
    if (isAcceptedImageType(file.type)) {
      accepted.push(file);
    } else {
      rejectedCount += 1;
    }
  }
  return { accepted, rejectedCount };
}

/** True when the drag carries files rather than a text selection or a link. */
function isFileDrag(source: DataTransfer | null | undefined): boolean {
  return Array.from(source?.types ?? []).includes("Files");
}

/**
 * True when the event came from somewhere the user is typing. The paste door must never take a
 * keystroke away from a field, and the photos share the screen with a whole form.
 */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT";
}

/**
 * The attach surface: a dropzone-shaped picker, an ordered thumbnail grid with a remove and two
 * reorder controls per photo.
 *
 * The grid is a sequence, not a set. Everything attached here is read as one conversation in the
 * order shown, so each tile states its position and can be moved, by dragging it or by the arrow
 * buttons that make the same move available to a keyboard and to a touch screen.
 *
 * Three doors lead to the same `onFilesAdded`: the file picker, a drop, and a clipboard paste. The
 * picker stays the primary and only guaranteed one, because dragging needs a pointer and pasting
 * needs a keyboard with an image already on the clipboard; the other two are shortcuts for the
 * desktop habit of taking a screenshot and moving it straight into the browser.
 *
 * The accept list is the three real formats the server validator accepts, deliberately without
 * `image/heic`: an iOS HEIC photo cannot be decoded by the canvas compression step, so offering it
 * in the picker would only produce a failure after the user already committed.
 */
export default function IntakeUploadPanel({
  attachments,
  onFilesAdded,
  onUnsupportedFiles,
  onRemove,
  onReorder,
}: IntakeUploadPanelProps) {
  const t = useTranslations("imageIntake.upload");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [isDragActive, setIsDragActive] = useState(false);
  /** Index being dragged for a reorder, and the tile it is currently hovering. */
  const [reorderSourceIndex, setReorderSourceIndex] = useState<number | null>(null);
  const [reorderTargetIndex, setReorderTargetIndex] = useState<number | null>(null);
  /**
   * What the live region says after the last move. Dragging and the arrow buttons both write it,
   * because a reorder is a change with no other spoken evidence: the grid rearranges silently, and a
   * screen-reader user who just pressed an arrow would otherwise get no confirmation that anything
   * happened, nor where the photo ended up.
   */
  const [orderAnnouncement, setOrderAnnouncement] = useState("");
  /**
   * Nesting depth of the drag inside the surface. A boolean would switch off the moment the pointer
   * crossed onto a child element, because entering a child fires `dragleave` on the element left
   * behind; counting enter and leave events keeps the state on until the drag really exits.
   */
  const dragDepthRef = useRef(0);
  /**
   * Index of the tile shown at readable size. A chat screenshot is dense text at the grid's
   * thumbnail scale, so opening it is how the collector actually reads what they attached.
   */
  const [zoomedIndex, setZoomedIndex] = useState<number | null>(null);

  const handlePick = () => {
    inputRef.current?.click();
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    if (picked.length > 0) {
      onFilesAdded(picked);
    }
    // Reset so re-picking the same file still fires a change event.
    event.target.value = "";
  };

  const handleDragEnter = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepthRef.current += 1;
    if (isFileDrag(event.dataTransfer)) {
      setIsDragActive(true);
    }
  };

  // Without a prevented default on every dragover the browser refuses the drop and opens the image
  // in a tab instead, losing the whole surface the user was working on.
  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
  };

  const handleDragLeave = () => {
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragActive(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDragActive(false);

    const { accepted, rejectedCount } = readTransferredImages(event.dataTransfer);
    if (accepted.length > 0) {
      onFilesAdded(accepted);
    }
    // Reported after the accepted files so the coordinator's error reset does not erase it: a mixed
    // drop must both attach what it can and say what it could not.
    if (rejectedCount > 0) {
      onUnsupportedFiles();
    }
  };

  /**
   * The single door every reorder goes through, whichever gesture asked for it, so the live region
   * is written exactly once per move and can never drift from what the list actually did.
   */
  const moveAttachment = (fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex || toIndex < 0 || toIndex >= attachments.length) return;
    onReorder(fromIndex, toIndex);
    setOrderAnnouncement(t("reorderAnnouncement", { position: toIndex + 1, total: attachments.length }));
  };

  /**
   * Reorder drag, hand-rolled on the native drag events rather than on a drag-and-drop library
   * (ADR 0010: hand-roll UI primitives by default).
   *
   * It is intentionally the secondary way to reorder. A pointer drag reaches neither a keyboard user
   * nor a touch screen, where HTML drag events do not fire at all, so the arrow buttons on every
   * tile are the guaranteed path and this is the shortcut for a mouse.
   *
   * The transfer carries a `text/plain` payload because Firefox refuses to start a drag without one.
   * That also keeps this drag out of the way of the surface-wide file drop: that one only reacts to
   * a transfer whose types include "Files", which an internal reorder never has.
   */
  const handleItemDragStart = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    setReorderSourceIndex(index);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", String(index));
    }
  };

  const handleItemDragOver = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    if (reorderSourceIndex === null) return;
    // Both stopped: without the prevented default the browser refuses the drop, and without the
    // stopped propagation the surface-wide file dropzone would treat this as an incoming file drag.
    event.preventDefault();
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "move";
    }
    setReorderTargetIndex(index);
  };

  const handleItemDrop = (index: number) => (event: DragEvent<HTMLLIElement>) => {
    if (reorderSourceIndex === null) return;
    event.preventDefault();
    event.stopPropagation();
    moveAttachment(reorderSourceIndex, index);
    setReorderSourceIndex(null);
    setReorderTargetIndex(null);
  };

  const handleZoomOpen = (index: number) => {
    setZoomedIndex(index);
    posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.PHOTO_ZOOM_OPENED);
  };

  const handleItemDragEnd = () => {
    setReorderSourceIndex(null);
    setReorderTargetIndex(null);
  };

  /**
   * Clipboard door, bound to the document rather than to this surface.
   *
   * A `paste` event only reaches the focused element, and right after a screenshot nothing inside
   * this panel holds focus, so a container-scoped listener would demand a preliminary click and
   * defeat the shortcut it exists to provide. The two guards that make a document-wide listener safe
   * are the mount lifetime and the target check: leaving
   * the form removes the listener with it, and a paste that came from a field or that
   * carries no image is left untouched so ordinary typing keeps working.
   */
  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const { accepted } = readTransferredImages(event.clipboardData);
      if (accepted.length === 0) return;
      event.preventDefault();
      onFilesAdded(accepted);
    };

    document.addEventListener("paste", handlePaste);
    return () => document.removeEventListener("paste", handlePaste);
  }, [onFilesAdded]);

  const hasAttachments = attachments.length > 0;
  const dropzoneLabel = isDragActive ? t("dropActive") : hasAttachments ? t("chooseMore") : t("dropzoneTitle");
  // Derived rather than trusted as-is: a removal while the zoom is open must close it instead of
  // pointing at a stale or shifted index.
  const zoomedAttachment = zoomedIndex !== null ? (attachments[zoomedIndex] ?? null) : null;

  return (
    <div
      className="flex flex-col gap-[var(--space-4)]"
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        accept={ACCEPTED_IMAGE_MIME_TYPES.join(",")}
        onChange={handleInputChange}
        className="sr-only"
      />

      <Card variant="outlined" padding="none">
        <button
          type="button"
          onClick={handlePick}
          className={cn(
            "flex w-full items-center justify-center gap-[var(--space-2)]",
            "rounded-[var(--radius-xl)] px-[var(--space-4)]",
            hasAttachments ? "min-h-11 py-[var(--space-2)]" : "flex-col py-[var(--space-5)]",
            "transition-colors",
            isDragActive
              ? "[color:var(--text-primary)] [background:color-mix(in_oklch,var(--accent)_var(--state-selected-bg-mix),var(--surface))] [border:1px_dashed_var(--accent)]"
              : "[color:var(--text-secondary)] [border:1px_dashed_var(--border-strong)] hover:[color:var(--text-primary)]",
            "focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
          )}
        >
          <UploadCloud size={hasAttachments ? 18 : 28} aria-hidden />
          <span className="[font-size:var(--text-body)] [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
            {dropzoneLabel}
          </span>
          {/* Neither dropping nor pasting exists on a touch screen, so the line advertising them is
              gated in CSS at the desktop breakpoint rather than branched on a viewport read, which
              would render the desktop wording first and swap it after hydration. */}
          {!hasAttachments && (
            <span className="hidden [font-size:var(--text-caption)] md:block">{t("dragPasteHint")}</span>
          )}
        </button>
      </Card>

      {hasAttachments && (
        <section className="flex flex-col gap-[var(--space-3)]">
          <div className="flex flex-col gap-[var(--space-1)]">
            <h3 className="[font-size:var(--text-caption)] [color:var(--text-secondary)]">
              {t("attachedTitle", { count: attachments.length })}
            </h3>
            {attachments.length > 1 && (
              <p className="[font-size:var(--text-caption)] [color:var(--text-muted)]">{t("reorderHint")}</p>
            )}
          </div>
          <ul aria-label={t("listLabel")} className="grid grid-cols-2 gap-[var(--space-3)] sm:grid-cols-4">
            {attachments.map((attachment, index) => (
              <li
                key={attachment.id}
                draggable={attachments.length > 1}
                onDragStart={handleItemDragStart(index)}
                onDragOver={handleItemDragOver(index)}
                onDrop={handleItemDrop(index)}
                onDragEnd={handleItemDragEnd}
                className={cn(
                  "relative rounded-[var(--radius-lg)] transition-opacity",
                  reorderSourceIndex === index && "opacity-50",
                  reorderTargetIndex === index &&
                    reorderSourceIndex !== index &&
                    "[outline:2px_solid_var(--accent)] [outline-offset:2px]",
                )}
              >
                {attachment.previewUrl ? (
                  <button
                    type="button"
                    onClick={() => handleZoomOpen(index)}
                    aria-label={t("zoomOpen", { position: index + 1 })}
                    aria-haspopup="dialog"
                    className="block aspect-square w-full cursor-zoom-in overflow-hidden rounded-[var(--radius-lg)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
                    style={{ background: "var(--surface-elevated)", border: "1px solid var(--border)" }}
                  >
                    <Image
                      src={attachment.previewUrl}
                      alt=""
                      width={240}
                      height={240}
                      unoptimized
                      // Left to the list item: a draggable image starts its own image drag, which
                      // would carry the blob instead of the reorder payload.
                      draggable={false}
                      className="size-full object-cover"
                    />
                  </button>
                ) : (
                  <span
                    className="block aspect-square w-full overflow-hidden rounded-[var(--radius-lg)]"
                    style={{ background: "var(--surface-elevated)", border: "1px solid var(--border)" }}
                  >
                    <span className="flex size-full items-center justify-center [color:var(--text-muted)]">
                      <ImageIcon size={20} aria-hidden />
                    </span>
                  </span>
                )}
                {/* The position, stated rather than inferred: the order is what the extraction
                    reads, so it must be visible without counting tiles. */}
                {attachments.length > 1 && (
                  <span
                    className={cn(
                      "absolute top-1 left-1 flex min-w-6 items-center gap-1 rounded-[var(--radius-pill)] px-1.5 py-0.5",
                      "[font-size:var(--text-caption)] [font-weight:var(--font-weight-medium-body)]",
                      "[color:var(--text-primary)] [background:var(--surface-elevated)] [border:1px_solid_var(--border)]",
                    )}
                  >
                    <GripVertical size={12} aria-hidden className="[color:var(--text-muted)]" />
                    <span className="sr-only">{t("position", { position: index + 1 })}</span>
                    <span aria-hidden>{index + 1}</span>
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => onRemove(attachment.id)}
                  aria-label={t("removeOne", { name: attachment.file.name })}
                  // Tap target >=44x44 on mobile via the `::before` pseudo (same mechanism as
                  // `IconButton`/`StorePaymentRow`): `inset:-8px` expands the fixed `size-7` box's
                  // hit area outward. `md:before:inset-0` drops it on desktop. No neighbor above,
                  // below, or beside it inside the tile's corner to overlap with.
                  className={cn(
                    "absolute top-1 right-1 flex size-7 items-center justify-center rounded-full",
                    "[color:var(--text-secondary)] [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)]",
                    "before:absolute before:[inset:-8px] before:content-['']",
                    "hover:[color:var(--text-primary)]",
                    "focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-none",
                    "md:before:inset-0",
                  )}
                >
                  <X size={14} aria-hidden />
                </button>
                {/* The keyboard and touch path to the same reorder the drag performs. Each label
                    names the photo it moves and the direction, so the control is usable without
                    seeing which tile it sits on. */}
                {attachments.length > 1 && (
                  <span className="absolute right-1 bottom-1 left-1 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => moveAttachment(index, index - 1)}
                      disabled={index === 0}
                      aria-label={t("moveEarlier", { position: index + 1 })}
                      className={cn(REORDER_BUTTON_CLASS, "disabled:pointer-events-none disabled:opacity-40")}
                    >
                      <ArrowLeft size={14} aria-hidden />
                    </button>
                    <button
                      type="button"
                      onClick={() => moveAttachment(index, index + 1)}
                      disabled={index === attachments.length - 1}
                      aria-label={t("moveLater", { position: index + 1 })}
                      className={cn(REORDER_BUTTON_CLASS, "disabled:pointer-events-none disabled:opacity-40")}
                    >
                      <ArrowRight size={14} aria-hidden />
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
          <p role="status" aria-live="polite" className="sr-only">
            {orderAnnouncement}
          </p>
        </section>
      )}

      {/*
        Centered at every width instead of the default mobile bottom sheet, matching
        `StoreLogoZoom`: looking at a photo is not a task, and a sheet sliding up from the
        bottom announces "choose or confirm something", which misdescribes viewing an image.
        `size="lg"` for the extra desktop width a chat screenshot's text needs to stay legible.
      */}
      <Modal
        isOpen={zoomedAttachment !== null}
        onClose={() => setZoomedIndex(null)}
        closeOnOutsideClick
        title={zoomedIndex !== null ? t("position", { position: zoomedIndex + 1 }) : ""}
        presentation="centered"
        size="lg"
      >
        {zoomedAttachment?.previewUrl && (
          // `fill` rather than a fixed width/height: a chat screenshot is portrait, and a square
          // intrinsic size would force a square box, letterboxing the real image down far smaller
          // than the space actually available. `fill` + `object-contain` sizes off the image's own
          // aspect ratio instead, using the full height and width this box offers.
          <div className="relative h-[66vh] w-full md:h-[75vh]">
            <Image
              src={zoomedAttachment.previewUrl}
              alt=""
              fill
              unoptimized
              sizes="(min-width: 768px) 720px, 90vw"
              className="rounded-[var(--radius-lg)] object-contain [background:var(--surface-elevated)] [border:1px_solid_var(--border)]"
            />
          </div>
        )}
      </Modal>
    </div>
  );
}
