import type { ReactElement, ReactNode, RefObject } from "react";

export type ModalRole = "dialog" | "alertdialog";

export type ModalTone = "default" | "destructive" | "warning" | "info" | "success";

export type ModalSize = "md" | "lg";

/**
 * How the modal presents itself on mobile.
 *
 * - `adaptive` (default) — bottom sheet under 768px, centered dialog above. Correct for anything
 *   the user has to *do*: confirms, forms, option lists, decisions. The sheet sits under the thumb
 *   and reads as a task surface.
 * - `centered` — centered dialog at every width. For content the user only has to *look at*, where
 *   a drawer misreads the intent and wastes the screen: a drawer implies "pick something", and
 *   anchoring to the bottom forfeits the height a viewed image wants. Use it for media viewing,
 *   not to dodge the sheet on a form.
 */
export type ModalPresentation = "adaptive" | "centered";

export type ModalAction = {
  label: string;
  onClick: () => void;
  /**
   * Only meaningful for `primaryAction`. Defaults to `primary`.
   * `success` / `warning` paint the primary CTA with the matching semantic token
   * (M06 — e.g. "Marcar como llegada" / "Cancelar entrega").
   */
  variant?: "primary" | "destructive" | "success" | "warning";
  loading?: boolean;
  disabled?: boolean;
};

export type ModalSecondaryAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
};

export type ModalProps = {
  /** Visible state. */
  isOpen: boolean;
  /** Called when the modal must close (Esc, close button, an allowed outside click, programmatic). */
  onClose: () => void;
  /** Title — required for accessibility. */
  title: string;
  /**
   * Optional secondary line under the title (semantic-depth subtitle).
   * Replaces the legacy `description` prop in the new visual treatment.
   */
  subtitle?: string | ReactNode;
  /** Backward-compatible alias for `subtitle` for existing consumers. */
  description?: string | ReactNode;
  /** Body content. */
  children?: ReactNode;
  /**
   * Optional Lucide icon rendered inside a tonal icon-circle (48px) at the start of the header.
   * Pair with `tone` to choose semantic color. Without an icon, the header collapses to title + close.
   */
  icon?: ReactElement;
  /** Semantic tone for the icon-circle. Default `default` (accent). */
  tone?: ModalTone;
  /** Width preset for desktop dialog: `md` (460px) | `lg` (768px). Default `md`. Ignored on mobile sheet. */
  size?: ModalSize;
  /** Mobile presentation. Default `adaptive` (bottom sheet). See `ModalPresentation`. */
  presentation?: ModalPresentation;
  /** Primary CTA in the footer. */
  primaryAction?: ModalAction;
  /** Secondary CTA in the footer (aligned to the left of primary). */
  secondaryAction?: ModalSecondaryAction;
  /** Tertiary CTA placed on the far left of the footer (e.g. "Back"). */
  tertiaryAction?: ModalSecondaryAction;
  /**
   * Custom footer, for a surface whose bottom bar holds more than three buttons (a running total, a
   * date). It replaces the action buttons and lays out its own padding; the modal keeps the pinned
   * position, the top border and the home-indicator clearance.
   */
  footer?: ReactNode;
  /** ARIA role: `dialog` | `alertdialog`. Default `dialog`. */
  role?: ModalRole;
  /**
   * When false, disables Esc, the close button, drag-down and the outside click. Default `true`.
   */
  dismissible?: boolean;
  /**
   * When true, a click or tap outside the panel dismisses the modal. Default `false`, so a stray
   * click never throws away what was typed or picked. Opt in only for a surface that is looked at
   * or answered yes/no, with no field, selection or file of its own. `dismissible={false}` wins.
   */
  closeOnOutsideClick?: boolean;
  /**
   * When false, the mobile sheet cannot be dragged away and hides its grab handle, so a scroll
   * gesture never costs the user a draft. Unlike `dismissible={false}`, the close button and Esc
   * keep calling `onClose`. Default `true`. Ignored by the desktop dialog.
   */
  dragToDismiss?: boolean;
  /** Initial focus override (desktop dialog only). */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** Return focus override (desktop dialog only). */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Optional class on the modal panel / sheet content. */
  className?: string;
  /** Optional class on the scrollable body. */
  bodyClassName?: string;
  /** Optional id on the title node (for aria-labelledby). */
  titleId?: string;
  /** Optional id on the subtitle node. */
  descriptionId?: string;
  /** Accessible label for the close button. Default "Close". */
  closeButtonLabel?: string;
};

export const TONE_ICON_CLASSES: Record<ModalTone, string> = {
  default: "[background:color-mix(in_oklch,var(--accent)_14%,var(--surface-elevated))] [color:var(--accent)]",
  destructive:
    "[background:color-mix(in_oklch,var(--destructive)_14%,var(--surface-elevated))] [color:var(--destructive)]",
  warning: "[background:color-mix(in_oklch,var(--warning)_14%,var(--surface-elevated))] [color:var(--warning)]",
  info: "[background:color-mix(in_oklch,var(--info)_14%,var(--surface-elevated))] [color:var(--info)]",
  success: "[background:color-mix(in_oklch,var(--success)_14%,var(--surface-elevated))] [color:var(--success)]",
};

export const SIZE_MAX_WIDTH: Record<ModalSize, string> = {
  md: "460px",
  lg: "768px",
};
