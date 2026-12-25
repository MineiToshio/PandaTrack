"use client";

import * as Sentry from "@sentry/nextjs";
import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import { useCallback, useEffect, useRef, useState } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { prepareSubmissionForIntake } from "@/lib/images/compressForIntake";
import { readImageDimensionsFromUrl } from "@/lib/images/readImageDimensions";
import {
  countPhotosWithinSubmissionBudget,
  precheckAttachedPhotos,
  precheckPreparedSegments,
} from "@/lib/imageIntake/clientPrecheck";
import { DAILY_PHOTO_CAP, MAX_IMAGE_HEIGHT, MAX_IMAGE_WIDTH, MIN_IMAGE_DIMENSION } from "@/lib/imageIntake/constants";
import { checkIntakeSourceDimensions, type IntakeDimensionIssue } from "@/lib/imageIntake/dimensionPrecheck";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { computePhotoOverflow, type ImageIntakeQuotaSnapshot } from "@/lib/imageIntake/quota";
import {
  readAndClearShareStash,
  SHARE_RESUMED_AFTER_AUTH_MIN_AGE_MS,
  SHARE_SOURCE_IOS_SHORTCUT,
  SHARE_SOURCE_PARAM,
  SHARE_SOURCE_SHARE,
  SHARE_STASH_FAILED,
  SHARE_STASH_PARAM,
  sweepExpiredShareStash,
} from "@/lib/pwa/shareStash";
import {
  IMAGE_INTAKE_ENTRY_SOURCE_FIELD,
  IMAGE_INTAKE_FILES_FIELD,
  IMAGE_INTAKE_LOCALE_FIELD,
} from "../../../_actions/imageIntakeContract";
import { extractOrderFromImagesAction } from "../../../_actions/imageIntakeExtractAction";
import type { IntakeProcessingStep } from "./IntakeProcessingPanel";
import type { IntakeAttachment } from "./IntakeUploadPanel";
import {
  clientErrorMessageKey,
  dimensionIssueMessage,
  extractErrorMessageKey,
  extractErrorReference,
  fileTooLargeMessage,
  serverDimensionMessage,
  type IntakeErrorState,
  type IntakePhotoIssueMessage,
} from "./intakeErrorCopy";

/**
 * Rough upload throughput used only to decide when the "uploading" step gives way to "reading". Both
 * happen on the far side of a single Server Action call, which exposes no progress event to observe,
 * so this is the one estimated boundary in an otherwise real three-step display.
 */
const ESTIMATED_UPLOAD_BYTES_PER_MS = 120;
const MIN_UPLOAD_STEP_MS = 400;
const MAX_UPLOAD_STEP_MS = 4_000;

/** Values of {@link IMAGE_INTAKE_ENTRY_SOURCE_FIELD}, matching the persisted entry-source enum. */
const ENTRY_SOURCE_IN_APP = "IN_APP";
const ENTRY_SOURCE_SHARE = "SHARE";

/**
 * What the form tells someone who arrived from outside the app without photos attached: `attach` when
 * the stash was empty, expired or not theirs, `ios` when the Shortcut opened the form (iOS cannot pass
 * the bytes at all), `failed` when the hand-off itself broke.
 */
export type ShareNotice = "attach" | "ios" | "failed";

export type PhotoReading = { draft: ImageIntakeDraft; usageId: string; photoCount: number };

/**
 * Epoch milliseconds the signed-in session started, or `null` when it cannot be established. The share
 * pickup needs it to tell "shared under the session reading it now" from "someone authenticated after
 * these bytes arrived".
 */
async function readSessionStartedAt(): Promise<number | null> {
  try {
    const { data } = await authClient.getSession();
    const createdAt = data?.session?.createdAt;
    if (!createdAt) return null;
    const startedAt = new Date(createdAt).getTime();
    return Number.isFinite(startedAt) ? startedAt : null;
  } catch {
    // An unreadable session is an unknown one, which the pickup refuses: the collector attaches the
    // photos again rather than being handed someone else's.
    return null;
  }
}

function nextAttachmentId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random()}`;
}

/**
 * Sorts one batch of freshly picked files by capture time, oldest first, because the reading takes the
 * photos as one conversation in order. It sorts the batch only: sorting everything on every add would
 * silently undo an order the collector set by hand. Ties keep the order they arrived in.
 */
function sortBatchByCaptureTime(files: File[]): File[] {
  return [...files].sort((left, right) => left.lastModified - right.lastModified);
}

/**
 * Attaches photos, prepares them on the device and reads them once per press. It never starts a reading
 * on its own: each one spends quota and takes the better part of a minute.
 *
 * The photos live only here. Nothing is stored before the purchase is saved, and nothing of a photo
 * ever is.
 */
export function usePhotoReading({
  userId,
  quota,
  onRead,
}: {
  userId: string;
  quota: ImageIntakeQuotaSnapshot;
  onRead: (reading: PhotoReading) => void;
}) {
  const t = useTranslations("imageIntake");
  const locale = useLocale();
  const searchParams = useSearchParams();
  const shareSource = searchParams.get(SHARE_SOURCE_PARAM);
  const shareStashStatus = searchParams.get(SHARE_STASH_PARAM);
  const urlShareNotice: ShareNotice | null =
    shareSource === SHARE_SOURCE_IOS_SHORTCUT
      ? "ios"
      : shareSource === SHARE_SOURCE_SHARE && shareStashStatus === SHARE_STASH_FAILED
        ? "failed"
        : null;

  const [step, setStep] = useState<IntakeProcessingStep | null>(null);
  const [isShareStashEmpty, setIsShareStashEmpty] = useState(false);
  const [attachments, setAttachments] = useState<IntakeAttachment[]>([]);
  /** Photos already known to be unreadable, by attachment id: the grid can be reordered. */
  const [dimensionIssues, setDimensionIssues] = useState<Record<string, IntakeDimensionIssue>>({});
  const [error, setError] = useState<IntakeErrorState | null>(null);
  /** Photos this screen has spent. The page's balance predates them. */
  const [spentPhotos, setSpentPhotos] = useState(0);
  const [readSignature, setReadSignature] = useState<string | null>(null);

  const previewUrlsRef = useRef<string[]>([]);
  const isReadingRef = useRef(false);
  const cameFromShareRef = useRef(false);
  // The reading outlives many renders, and the form may have been edited meanwhile.
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  const signature = attachments.map(({ id }) => id).join();
  const remainingPhotos = quota.remaining === null ? null : Math.max(0, quota.remaining - spentPhotos);
  const overflowExcess = computePhotoOverflow(attachments.length, remainingPhotos);
  const remainingToday = Math.max(0, DAILY_PHOTO_CAP - spentPhotos);
  const dailyExcess = quota.remaining === null ? 0 : Math.max(0, attachments.length - remainingToday);

  const overflowReportedRef = useRef(false);
  useEffect(() => {
    if (overflowExcess === null) {
      overflowReportedRef.current = false;
      return;
    }
    if (overflowReportedRef.current) return;
    overflowReportedRef.current = true;
    posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.QUOTA_OVERFLOW_SHOWN, {
      photo_count: attachments.length,
      photos_remaining: remainingPhotos,
    });
  }, [attachments.length, overflowExcess, remainingPhotos]);

  /** How a photo is named in a message about it: its position in the grid, plus its filename if any. */
  const photoLabel = useCallback(
    (position: number, name: string): string =>
      name ? t("errors.photoLabelNamed", { position, name }) : t("errors.photoLabel", { position }),
    [t],
  );

  /** Says at once which photos cannot be read, instead of after a compression and an upload. */
  const inspectAttachedPhotos = useCallback(async (added: IntakeAttachment[]) => {
    const verdicts = await Promise.all(
      added.map(async (attachment) => {
        const dimensions = await readImageDimensionsFromUrl(attachment.previewUrl);
        const issue = dimensions && checkIntakeSourceDimensions(dimensions.width, dimensions.height);
        return issue ? ([attachment.id, issue] as const) : null;
      }),
    );
    const found = verdicts.filter((verdict): verdict is NonNullable<typeof verdict> => verdict !== null);
    if (found.length) setDimensionIssues((current) => ({ ...current, ...Object.fromEntries(found) }));
  }, []);

  const addFiles = useCallback(
    (files: File[]) => {
      if (isReadingRef.current) return;
      setError(null);
      const added = sortBatchByCaptureTime(files).map((file) => {
        const previewUrl = URL.createObjectURL(file);
        previewUrlsRef.current.push(previewUrl);
        return { id: nextAttachmentId(), file, previewUrl };
      });
      setAttachments((current) => [...current, ...added]);
      void inspectAttachedPhotos(added);
    },
    [inspectAttachedPhotos],
  );

  const reorder = useCallback((fromIndex: number, toIndex: number) => {
    setError(null);
    setAttachments((current) => {
      const isInside = (index: number) => index >= 0 && index < current.length;
      if (fromIndex === toIndex || !isInside(fromIndex) || !isInside(toIndex)) return current;
      const next = [...current];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const reportUnsupported = useCallback(() => {
    setError({ messageKey: extractErrorMessageKey("unsupported-format") });
  }, []);

  function revokePreview(url: string) {
    URL.revokeObjectURL(url);
    // Spliced in place: the unmount cleanup captured this very array on the first render.
    const index = previewUrlsRef.current.indexOf(url);
    if (index !== -1) previewUrlsRef.current.splice(index, 1);
  }

  function remove(id: string) {
    setError(null);
    const removed = attachments.find((attachment) => attachment.id === id);
    if (removed) revokePreview(removed.previewUrl);
    setAttachments((current) => current.filter((attachment) => attachment.id !== id));
  }

  function clear() {
    attachments.forEach(({ previewUrl }) => revokePreview(previewUrl));
    setAttachments([]);
    setDimensionIssues({});
    setError(null);
    setReadSignature(null);
  }

  async function submit(files: File[]): Promise<IntakeErrorState | PhotoReading> {
    let segments: { blob: Blob; mimeType: string }[];
    /** Which attached photo each uploaded segment came from, so a refusal can name it. */
    let segmentSources: number[];
    /** Prepared bytes per attached photo, summing the segments it was split into. */
    let bytesPerPhoto: number[];
    let dimensionRejections: IntakePhotoIssueMessage[];
    try {
      const prepared = await prepareSubmissionForIntake(files);
      const compressed = prepared.results;
      segments = compressed.flatMap((result) => result.segments);
      segmentSources = compressed.flatMap((result, fileIndex) => result.segments.map(() => fileIndex));
      bytesPerPhoto = compressed.map((result) => result.segments.reduce((sum, { blob }) => sum + blob.size, 0));
      dimensionRejections = compressed.flatMap((result, fileIndex) => {
        const issue = checkIntakeSourceDimensions(result.source.width, result.source.height);
        return issue ? [dimensionIssueMessage(issue, photoLabel(fileIndex + 1, files[fileIndex].name))] : [];
      });
      if (prepared.usedFallbackQuality) {
        posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.SUBMISSION_RECOMPRESSED, {
          photo_count: files.length,
          segment_count: segments.length,
          webp_quality: prepared.webpQuality,
          total_bytes: prepared.totalBytes,
          fits: prepared.fits,
        });
      }
    } catch (cause) {
      // This failure happens entirely in the browser: the request never leaves, so no server
      // instrumentation and no error boundary will ever see it.
      Sentry.captureException(cause, {
        tags: { feature: "imageIntake", action: "prepareSubmission" },
        extra: { photoCount: files.length },
      });
      return { messageKey: clientErrorMessageKey("compression-failed") };
    }

    if (dimensionRejections.length)
      return {
        messageKey: "photosRejected",
        values: { count: dimensionRejections.length },
        photos: dimensionRejections,
      };

    // The only place byte size is judged, on what is actually sent: preparation shrinks what was picked
    // and can turn one tall screenshot into several uploads.
    const segmentPrecheck = precheckPreparedSegments(segments.map(({ blob }) => ({ size: blob.size })));
    if (!segmentPrecheck.ok) {
      // A segment is not a thing the collector ever saw: it is named by the photo it was cut from.
      const sourceIndex = segmentPrecheck.index !== null ? segmentSources[segmentPrecheck.index] : undefined;
      if (sourceIndex !== undefined)
        return {
          messageKey: "photosRejected",
          values: { count: 1 },
          photos: [
            fileTooLargeMessage(
              photoLabel(sourceIndex + 1, files[sourceIndex].name),
              segments[segmentPrecheck.index ?? 0].blob.size,
            ),
          ],
        };
      // Says how many photos would go through, one decision instead of a remove-and-retry loop.
      const fitting =
        segmentPrecheck.code === "submission-too-large" ? countPhotosWithinSubmissionBudget(bytesPerPhoto) : 0;
      return fitting
        ? { messageKey: "submissionTooLargeWithFit", values: { count: fitting } }
        : { messageKey: clientErrorMessageKey(segmentPrecheck.code) };
    }

    const formData = new FormData();
    formData.set(IMAGE_INTAKE_LOCALE_FIELD, locale);
    formData.set(IMAGE_INTAKE_ENTRY_SOURCE_FIELD, cameFromShareRef.current ? ENTRY_SOURCE_SHARE : ENTRY_SOURCE_IN_APP);
    segments.forEach((segment, index) => {
      formData.append(
        IMAGE_INTAKE_FILES_FIELD,
        new File([segment.blob], `intake-${index}`, { type: segment.mimeType }),
      );
    });

    setStep("uploading");
    const totalBytes = segments.reduce((sum, { blob }) => sum + blob.size, 0);
    const uploadStepMs = Math.min(
      MAX_UPLOAD_STEP_MS,
      Math.max(MIN_UPLOAD_STEP_MS, totalBytes / ESTIMATED_UPLOAD_BYTES_PER_MS),
    );
    const readingTimer = setTimeout(() => setStep("reading"), uploadStepMs);

    try {
      const result = await extractOrderFromImagesAction(formData, userId);
      if (result.ok) {
        setSpentPhotos((spent) => spent + segments.length);
        return { draft: result.draft, usageId: result.usageId, photoCount: files.length };
      }
      // A dimension refusal carries the position and the measurement, so it is resolved back to the
      // photo the collector attached.
      const { code, imageIndex, imageWidth, imageHeight } = result;
      const source = imageIndex === undefined ? undefined : segmentSources[imageIndex];
      if (
        (code === "image-too-small" || code === "image-too-large") &&
        source !== undefined &&
        imageWidth !== undefined &&
        imageHeight !== undefined
      )
        return {
          messageKey: "photosRejected",
          values: { count: 1 },
          photos: [
            serverDimensionMessage(code, photoLabel(source + 1, files[source]?.name ?? ""), imageWidth, imageHeight),
          ],
        };
      return {
        messageKey: extractErrorMessageKey(code),
        values:
          result.productCount !== undefined && result.maxProducts !== undefined
            ? { productCount: result.productCount, maxProducts: result.maxProducts }
            : { minDimension: MIN_IMAGE_DIMENSION, maxWidth: MAX_IMAGE_WIDTH, maxHeight: MAX_IMAGE_HEIGHT },
        reference: extractErrorReference(code) ?? undefined,
      };
    } catch (cause) {
      // The only witness to a submission that never came back with a typed result: killed by the
      // platform, refused before the action ran, or lost on the network. No server event accompanies it.
      Sentry.captureException(cause, {
        tags: { feature: "imageIntake", action: "extractRequestFailed" },
        extra: { photoCount: files.length, segmentCount: segments.length, totalBytes },
      });
      return { messageKey: "serverError", reference: extractErrorReference("server-error") ?? undefined };
    } finally {
      clearTimeout(readingTimer);
    }
  }

  async function read() {
    // The button is already disabled in these cases. A stale press must not spend a reservation.
    if (isReadingRef.current || !attachments.length || overflowExcess !== null || dailyExcess) return;
    const files = attachments.map(({ file }) => file);
    const precheck = precheckAttachedPhotos(files);
    if (!precheck.ok) {
      setError({ messageKey: clientErrorMessageKey(precheck.code) });
      return;
    }
    isReadingRef.current = true;
    setError(null);
    setStep("optimizing");
    const outcome = await submit(files);
    isReadingRef.current = false;
    setStep(null);
    if ("messageKey" in outcome) {
      setError(outcome);
      return;
    }
    setReadSignature(signature);
    onReadRef.current(outcome);
  }

  /**
   * Pickup for an arrival from outside the app. The service worker parked the shared files in Cache
   * Storage and redirected here; this attaches them as a manual pick would and stops there.
   *
   * The stash is read once per mount, and only by a session that was already open when the share was
   * made. Any other outcome asks for the photos by hand, and an arrival that does not read the stash
   * sweeps it, so an abandoned share does not wait for a pickup that is never coming.
   */
  const sharePickupStartedRef = useRef(false);
  useEffect(() => {
    if (sharePickupStartedRef.current) return;
    sharePickupStartedRef.current = true;

    const isSharePickup = shareSource === SHARE_SOURCE_SHARE && shareStashStatus !== SHARE_STASH_FAILED;
    if (!isSharePickup) void sweepExpiredShareStash();
    if (shareSource !== SHARE_SOURCE_SHARE && shareSource !== SHARE_SOURCE_IOS_SHORTCUT) return;

    const reportArrival = (photoCount: number, stashStatus?: string) =>
      posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.SHARE_TARGET_RECEIVED, {
        entry_source: shareSource === SHARE_SOURCE_SHARE ? "share" : "ios_shortcut",
        photo_count: photoCount,
        ...(stashStatus ? { stash_status: stashStatus } : {}),
      });

    if (!isSharePickup) {
      reportArrival(0, shareSource === SHARE_SOURCE_SHARE ? SHARE_STASH_FAILED : undefined);
      return;
    }

    void (async () => {
      const result = await readAndClearShareStash({ sessionStartedAt: await readSessionStartedAt() });
      if (result.outcome !== "picked") {
        setIsShareStashEmpty(true);
        reportArrival(0, result.outcome === "identity-changed" ? "identity_changed" : "empty");
        return;
      }
      const { files, createdAt } = result.pickup;
      reportArrival(files.length);
      if (Date.now() - createdAt > SHARE_RESUMED_AFTER_AUTH_MIN_AGE_MS)
        posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.SHARE_RESUMED_AFTER_AUTH, { photo_count: files.length });
      cameFromShareRef.current = true;
      addFiles(files);
    })();
  }, [addFiles, shareSource, shareStashStatus]);

  const rejectedPhotos: IntakePhotoIssueMessage[] = attachments.flatMap((attachment, index) => {
    const issue = dimensionIssues[attachment.id];
    return issue ? [dimensionIssueMessage(issue, photoLabel(index + 1, attachment.file.name))] : [];
  });

  return {
    attachments,
    step,
    isReading: step !== null,
    error,
    /** One error surface: a reading refused over these photos fails with this very list. */
    photoIssues: error?.photos ?? rejectedPhotos,
    hasUnreadablePhotos: rejectedPhotos.length > 0,
    shareNotice: attachments.length ? null : (urlShareNotice ?? (isShareStashEmpty ? ("attach" as const) : null)),
    remainingPhotos,
    overflowExcess,
    remainingToday,
    dailyExcess,
    hasRead: readSignature !== null,
    /** The photos on screen are not the ones the form was filled with. */
    needsReading: attachments.length > 0 && readSignature !== signature,
    addFiles,
    reportUnsupported,
    remove,
    reorder,
    clear,
    read,
  };
}
