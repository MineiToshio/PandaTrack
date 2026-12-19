"use client";

import type { ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { Check, Loader2 } from "lucide-react";
import Textarea from "@/components/core/Textarea";
import { MAX_PRODUCT_NOTE_LENGTH } from "@/lib/orders/orderValidation";
import type { ProductNoteStatus } from "../../_utils/productNoteSaveQueue";

/** What the coordinator hands the modal for the note: the optimistic text and its save state. */
export type ProductNoteFieldState = {
  value: string;
  status: ProductNoteStatus;
  onChange: (value: string) => void;
  /** Saves now instead of waiting for the typing pause. */
  onBlur: () => void;
};

type ProductNoteFieldProps = ProductNoteFieldState & {
  inputId: string;
  /** Id of the visible section heading that names the field. */
  labelledBy: string;
};

/**
 * The product modal's private note, editable in place. It only renders: the text, the autosave
 * cadence, the serialized saves and the revert on refusal live in the coordinator's
 * `ProductNoteSaveQueue`, so a remount (a confirmation mode and back, or reopening the modal while
 * a save is in flight) shows the same text the queue is working on.
 */
export default function ProductNoteField({
  inputId,
  labelledBy,
  value,
  status,
  onChange,
  onBlur,
}: ProductNoteFieldProps) {
  const t = useTranslations("orders.products.detail");

  function handleChange(event: ChangeEvent<HTMLTextAreaElement>) {
    onChange(event.target.value);
  }

  return (
    <div className="flex flex-col gap-1.5">
      <Textarea
        id={inputId}
        name="note"
        value={value}
        onChange={handleChange}
        onBlur={onBlur}
        aria-labelledby={labelledBy}
        maxLength={MAX_PRODUCT_NOTE_LENGTH}
        minRows={2}
        placeholder={t("notePlaceholder")}
        className="resize-none"
      />
      <p aria-live="polite" className="min-h-[18px] text-[12px] [color:var(--text-muted)]">
        {status === "saving" && (
          <span className="inline-flex items-center gap-1.5">
            <Loader2 size={12} aria-hidden className="animate-spin" />
            {t("noteSaving")}
          </span>
        )}
        {status === "saved" && (
          <span className="inline-flex items-center gap-1.5">
            <Check size={12} aria-hidden className="[color:var(--success-chip-text)]" />
            {t("noteSaved")}
          </span>
        )}
      </p>
    </div>
  );
}
