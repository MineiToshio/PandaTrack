"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type KeyboardEvent, type RefObject } from "react";
import Button from "@/components/core/Button/Button";
import DatePickerInput from "@/components/core/DatePickerInput";
import { toLocalIsoDateString } from "@/lib/domainDate";
import { cn } from "@/lib/styles";
import { civilDayToPickerDate, formatPaymentDay } from "./payDate";

/** Long enough that ticking five products in a row is announced once, with the final total. */
const ANNOUNCE_DELAY_MS = 900;

/**
 * With the keyboard open there is only room for a couple of rows, so the bar becomes one line.
 * Measured on the sheet itself, which is the size the keyboard leaves.
 */
const HIDDEN_WHEN_SHORT = "[@container_pay-sheet_(max-height:500px)]:hidden";

export type BarMessage = { text: string; tone: "error" | "info" };

type PayProductsBarProps = {
  dateId: string;
  count: number;
  /** Already formatted, or `null` before the store is loaded. */
  total: string | null;
  message: BarMessage | null;
  /** The list could not be completed. `onRetry` is missing when trying again would not help. */
  refreshProblem: { text: string; onRetry?: () => void } | null;
  /** The message is about the date, so the date cannot be hidden for lack of room. */
  isDateProblem: boolean;
  paymentDate: string | null;
  today: string;
  locale: string;
  isSaving: boolean;
  saveRef: RefObject<HTMLButtonElement | null>;
  onDateChange: (day: string) => void;
  onCancel: () => void;
  onSave: () => void;
};

/** The whole summary of the payment: how many, how much and when, next to the button that saves it. */
export default function PayProductsBar({
  dateId,
  count,
  total,
  message,
  refreshProblem,
  isDateProblem,
  paymentDate,
  today,
  locale,
  isSaving,
  saveRef,
  onDateChange,
  onCancel,
  onSave,
}: PayProductsBarProps) {
  const t = useTranslations("payProducts");
  const summary = count > 0 && total !== null ? t("totalAnnouncement", { count, amount: total }) : "";
  const [announced, setAnnounced] = useState("");
  const messageId = `${dateId}-message`;

  useEffect(() => {
    const timer = setTimeout(() => setAnnounced(summary), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [summary]);

  const handleSaveKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    // Enter in an amount lands here; a key still held down must not also press the button.
    if (event.key === "Enter" && event.repeat) event.preventDefault();
  };

  const handleDateChange = (date: Date | null) => {
    // Pressing the selected day again means "this one", never "no date".
    const day = date ? toLocalIsoDateString(date) : paymentDate;
    if (day) onDateChange(day);
  };

  const dayText = paymentDate ? formatPaymentDay(paymentDate, today, locale) : undefined;

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-5 gap-y-2 px-4 pt-2.5 pb-3.5 md:py-3",
        "[@container_pay-sheet_(max-height:500px)]:gap-x-3 [@container_pay-sheet_(max-height:500px)]:py-2",
      )}
    >
      {refreshProblem && (
        <div className={cn("flex basis-full items-center justify-between gap-3", HIDDEN_WHEN_SHORT)}>
          <p className="[font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [color:var(--text-primary)]">
            {refreshProblem.text}
          </p>
          {refreshProblem.onRetry && (
            <Button variant="ghost" size="sm" onClick={refreshProblem.onRetry} className="shrink-0">
              {t("retry")}
            </Button>
          )}
        </div>
      )}
      <p
        id={messageId}
        role="status"
        className={cn(
          "[font-size:var(--text-caption)] [line-height:var(--text-caption--line-height)] [font-weight:var(--font-weight-medium-body)]",
          message ? "basis-full" : "sr-only",
          message?.tone === "error" ? "[color:var(--destructive-chip-text)]" : "[color:var(--text-primary)]",
        )}
      >
        {message?.text}
      </p>
      <p className="sr-only" aria-live="polite">
        {announced}
      </p>

      <div className="flex min-w-0 flex-1 basis-full items-baseline justify-between gap-x-4 md:basis-0 [@container_pay-sheet_(max-height:500px)]:basis-0 [@container_pay-sheet_(max-height:500px)]:flex-col [@container_pay-sheet_(max-height:500px)]:items-start [@container_pay-sheet_(max-height:500px)]:justify-center">
        <span className="[font-size:var(--text-body)] [line-height:1.25rem] [color:var(--text-primary)]">
          {count > 0 ? t("count", { count }) : t("countEmpty")}
        </span>
        {total !== null && (
          <span className="flex items-baseline gap-2 whitespace-nowrap">
            <span className={cn("[font-size:var(--text-caption)] [color:var(--text-secondary)]", HIDDEN_WHEN_SHORT)}>
              {t("total")}
            </span>
            <span
              data-testid="payment-total"
              className="[font-size:1.25rem] [line-height:1.5rem] [font-weight:var(--font-weight-display)] [color:var(--text-primary)] tabular-nums [@container_pay-sheet_(max-height:500px)]:[font-size:1.0625rem]"
            >
              {total}
            </span>
          </span>
        )}
      </div>

      <div className="flex min-w-0 grow basis-full gap-2.5 md:grow-0 md:basis-auto [@container_pay-sheet_(max-height:500px)]:grow-0 [@container_pay-sheet_(max-height:500px)]:basis-auto">
        {/* `inert` rather than `disabled`: the date keeps its look while the payment is on its way. */}
        <div
          inert={isSaving}
          className={cn(
            "min-w-0 flex-1 md:w-44 md:flex-none max-[379px]:[&_button>svg]:hidden",
            !isDateProblem && HIDDEN_WHEN_SHORT,
          )}
        >
          <DatePickerInput
            id={dateId}
            value={paymentDate ? civilDayToPickerDate(paymentDate) : null}
            onChange={handleDateChange}
            placeholder={t("datePlaceholder")}
            inlineLabel={t("date")}
            displayValue={dayText && paymentDate === today ? t("dateToday", { date: dayText }) : dayText}
            maxDate={civilDayToPickerDate(today)}
            error={isDateProblem}
            aria-describedby={isDateProblem ? messageId : undefined}
            locale={locale}
            manageFocus
          />
        </div>
        <Button
          variant="secondary"
          onClick={onCancel}
          disabled={isSaving}
          className="hidden min-h-12 md:inline-flex md:min-h-12"
        >
          {t("cancel")}
        </Button>
        <Button
          ref={saveRef as RefObject<HTMLButtonElement>}
          onClick={onSave}
          onKeyDown={handleSaveKeyDown}
          loading={isSaving}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          title={t("saveShortcut")}
          className="min-h-12 min-w-0 flex-1 md:min-h-12 md:flex-none"
        >
          {isSaving ? t("saving") : t("save")}
        </Button>
      </div>
    </div>
  );
}
