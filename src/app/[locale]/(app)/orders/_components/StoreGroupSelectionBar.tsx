"use client";

import { useLayoutEffect, useRef } from "react";
import { HandCoins, PackageCheck } from "lucide-react";
import Button from "@/components/core/Button/Button";

/**
 * 44px on touch. Phones drop the icons because the three labels need the width: with them the group
 * takes the whole bar at 360px and breaks at 320px, and an icon says nothing its label does not.
 */
const ACTION_BUTTON = "max-lg:min-h-11 max-sm:[&>span]:hidden";

/** Height of whatever occupies the mobile bottom action slot. Only read below `lg`. */
const ACTION_SLOT_HEIGHT = "--fab-h";

export type StoreGroupSelectionBarProps = {
  /** "3 productos de 2 pedidos". Never an amount: 43% of the pending products have no price. */
  summary: string;
  ariaLabel: string;
  confirmLabel: string;
  confirmAriaLabel: string;
  clearLabel: string;
  payLabel: string;
  payAriaLabel: string;
  onConfirm: () => void;
  onPay: () => void;
  onClear: () => void;
  onHeightChange: (height: number) => void;
};

/**
 * One store's batch actions. Floats in the mobile bottom action slot and stays inside its
 * group on desktop. Report the actual height so wrapped summaries never cover list content.
 */
export default function StoreGroupSelectionBar({
  summary,
  ariaLabel,
  confirmLabel,
  confirmAriaLabel,
  clearLabel,
  payLabel,
  payAriaLabel,
  onConfirm,
  onPay,
  onClear,
  onHeightChange,
}: StoreGroupSelectionBarProps) {
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    // The bar stands in for the floating button, so it takes over the height notices are raised by:
    // the confirmation of a payment lands while the bar is still up and would cover its summary.
    const root = document.documentElement;
    const measure = () => {
      const { height } = bar.getBoundingClientRect();
      onHeightChange(height);
      root.style.setProperty(ACTION_SLOT_HEIGHT, `${height}px`);
    };
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(bar);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(ACTION_SLOT_HEIGHT);
    };
  }, [onHeightChange]);

  return (
    <div
      ref={barRef}
      role="toolbar"
      aria-label={ariaLabel}
      className="animate-selection-bar-in fixed inset-x-[var(--fab-offset)] bottom-[calc(env(safe-area-inset-bottom,0px)+var(--fab-offset))] z-[var(--z-sticky)] flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[var(--radius-xl)] px-3 py-2 [box-shadow:var(--elevation-2)] [background:var(--surface-elevated)] [border:1px_solid_var(--border-strong)] lg:sticky lg:inset-x-auto lg:bottom-0 lg:mt-2"
    >
      {/*
        `flex-[1_1_13rem]` is the whole mechanism. 208px clears the widest summary the ICU message
        can produce (Inter 400 at `--text-caption`: "1024 productos de 999 pedidos" = 196px), and
        flex line-breaking measures the basis, not the shrunk width, so the count only shares a
        line with the buttons when it would be fully readable there. Below that the buttons wrap to
        their own line and the count takes the bar's full width. No breakpoint decides it, because
        what runs out of room is the text, not the viewport.
      */}
      <p className="min-w-0 flex-[1_1_13rem] [font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [color:var(--text-secondary)]">
        {summary}
      </p>
      {/* The cap plus the wrap only act under enlarged text: the buttons break instead of leaving the bar. */}
      <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" className="max-lg:min-h-11" onClick={onClear}>
          {clearLabel}
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className={ACTION_BUTTON}
          leadingIcon={<HandCoins size={14} aria-hidden />}
          onClick={onPay}
          aria-label={payAriaLabel}
        >
          {payLabel}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          className={ACTION_BUTTON}
          leadingIcon={<PackageCheck size={14} aria-hidden />}
          onClick={onConfirm}
          aria-label={confirmAriaLabel}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
}
