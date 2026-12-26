"use client";

import { Ban, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/styles";
import type { StoreTombstoneTone } from "@/lib/store/storeTombstone";

type StoreTombstoneNoticeProps = {
  tone: StoreTombstoneTone;
  /** A few words instead of the sentence, for lists where the same store can fill several short rows. */
  isCompact?: boolean;
  id?: string;
  className?: string;
};

/** A different icon per tone, so the two never differ by color alone (ADR 0006). */
const TONE_ICON = { neutral: Ban, sanction: ShieldAlert } as const;

/**
 * Says that moderation removed the store named beside it. It accompanies the store name, never
 * replaces it. The message is always visible text rather than a tooltip: a phone has no hover, and
 * a tooltip trigger cannot live inside a header or a row that is itself one button or link.
 *
 * `data-store-notice` lets a dimmed row fade everything but this line, which has to stay readable.
 */
export default function StoreTombstoneNotice({ tone, isCompact = false, id, className }: StoreTombstoneNoticeProps) {
  const t = useTranslations("stores");
  const Icon = TONE_ICON[tone];

  return (
    <p
      id={id}
      data-store-notice
      className={cn(
        "flex items-start gap-1.5 [font-size:var(--text-caption)] leading-snug",
        tone === "sanction" ? "[color:var(--warning-chip-text)]" : "[color:var(--text-secondary)]",
        className,
      )}
    >
      <Icon size={14} aria-hidden className="mt-0.5 shrink-0" />
      <span className="min-w-0">{t(isCompact ? `orderTombstone.short.${tone}` : `orderTombstone.${tone}`)}</span>
    </p>
  );
}
