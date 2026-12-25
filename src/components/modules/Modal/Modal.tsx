"use client";

import { useIsMobile } from "@/hooks/useIsMobile";
import type { ModalProps } from "./Modal.types";
import ModalDialog from "./ModalDialog";
import ModalSheet from "./ModalSheet";

/**
 * # Modal — canonical adaptive modal (ADR 0008 + Extension)
 *
 * **THIS IS THE ONLY MODAL COMPONENT IN THE APP.** Any confirm dialog,
 * destructive prompt, info overlay, form-in-modal, or decision overlay
 * across PandaTrack MUST consume this component. Do not create new modal
 * components. Do not roll a dialog from scratch with a portal + div.
 * Do not copy the visual from legacy modals you may find in the demo
 * HTML — those have been mapped to this same canonical pattern.
 *
 * If you need behavior this component does not yet support, extend it
 * here (add a prop, a tone, a size) — do not fork it.
 *
 * ## Adaptive behavior
 * - **Desktop (≥768px)**: renders `<ModalDialog>` — centered hand-rolled
 *   dialog with Semantic Depth visual contract.
 * - **Mobile (<768px)**: renders `<ModalSheet>` — bottom sheet using Vaul
 *   for iOS safe area + scroll lock (and drag-to-dismiss where allowed, see
 *   below). Same Semantic Depth language (icon-circle, tones, backdrop blur).
 *
 * The choice is automatic via `useIsMobile()`. Consumers see a single
 * public API.
 *
 * `presentation="centered"` opts out of the mobile sheet and keeps the
 * centered dialog at every width. It exists for content the user only
 * has to **look at** — an enlarged image, say. A bottom sheet reads as a
 * task surface ("pick something", "confirm something") and anchoring to
 * the bottom forfeits the height a viewed image wants, so for media it
 * misreads the intent and wastes the screen. It is not an escape hatch
 * for forms or confirms; those stay `adaptive`.
 *
 * ## Visual contract (Semantic Depth, both variants)
 * - Backdrop `blur(8px)` with light/dark calibrated tints.
 * - Icon-circle 48px tonal (default `--accent`, destructive, warning, info).
 * - Border-radius 20px (`--radius-2xl`); top corners only on mobile sheet.
 * - Spring enter (`280ms linear stops`) on desktop, slide-up on mobile.
 * - `prefers-reduced-motion` → fade only, no scale.
 * - Focus trap, Esc to close (when `dismissible`). Esc reaches only the topmost
 *   layer: a calendar, list or sheet open over the modal closes by itself
 *   (`useEscapeLayer`).
 * - A click or tap outside the panel, or dragging the mobile sheet down, does
 *   **nothing** unless the caller sets `closeOnOutsideClick`: losing typed data
 *   to an accidental gesture is the failure this default prevents. Only surfaces
 *   with no field, selection or file of their own opt in (a viewed image, a
 *   celebration, a yes/no confirm); only they show the grab bar.
 *
 * ## API summary
 * - Required: `isOpen`, `onClose`, `title`.
 * - Visual: `icon` + `tone` (header), `size` (`md` 460px / `lg` 768px —
 *   desktop only), `subtitle` (or legacy `description`).
 * - Actions: `primaryAction`, `secondaryAction`, `tertiaryAction`, or a custom `footer`.
 * - Behavior: `dismissible` (default `true`), `closeOnOutsideClick` (default `false`),
 *   `role` (`dialog` | `alertdialog`).
 * - Backward-compat aliases preserved: `description`, `closeButtonLabel`.
 *
 * ## When to use which `tone`
 * - `default` — informational, neutral confirm, form modal.
 * - `destructive` — irreversible action (delete, cancel order, remove store).
 * - `warning` — caution / non-destructive but sensitive (report, flag, dispute).
 * - `info` — explanatory / decision with multiple non-destructive paths.
 *
 * ## Related
 * - Spec: `docs/design/components.md` + `docs/design/interface-patterns.md` (Modals & overlays).
 * - ADRs: `docs/design/decisions/0008-modal-enhancement.md`,
 *   `docs/design/decisions/0010-ui-primitive-libraries-policy.md`.
 * - Cursor rules: `.agents/rules/modal-canonical-pattern.mdc`,
 *   `.agents/rules/ui-libs-policy.mdc`.
 */
export default function Modal({ presentation = "adaptive", ...props }: ModalProps) {
  const isMobile = useIsMobile();
  const useSheet = isMobile && presentation === "adaptive";
  return useSheet ? <ModalSheet {...props} /> : <ModalDialog {...props} />;
}
