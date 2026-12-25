"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import posthog from "posthog-js";
import Button from "@/components/core/Button/Button";
import Chip from "@/components/core/Chip";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import ToggleChoiceGroup from "@/components/core/ToggleChoiceGroup";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { sanitizeDecimalInput } from "@/lib/decimalInput";
import { cn } from "@/lib/styles";
import { NOTHING_PAID, type PaidEntry } from "./usePaidColumn";

const PRESET_PERCENTS = [0, 10, 20, 50, 100] as const;
const ERROR_ID = "paid-other-error";

type Props = {
  entry: PaidEntry;
  currency: string;
  error?: string;
  onChange: (entry: PaidEntry) => void;
  /** Turns several dated payments into a single one the collector can change. */
  onMergeDated: () => void;
};

/** "How much did you pay?": a percentage or an amount that fills the Paid column. */
export default function PaidAmountField({ entry, currency, error, onChange, onMergeDated }: Props) {
  const t = useTranslations("orders.products.form");
  const locale = useLocale();
  const [restingUnit, setRestingUnit] = useState<"percent" | "amount">("percent");
  const unit = entry.kind === "free" ? entry.unit : restingUnit;
  const symbol = (currency && formatAmountSymbolOnly(0, currency, locale).replace(/[\d.,\s]/g, "")) || currency || "$";
  const percent = new Intl.NumberFormat(locale, { style: "percent" });

  function handlePreset(value: string) {
    onChange({ kind: "preset", percent: Number(value) });
    posthog.capture(POSTHOG_EVENTS.ORDER.PAID_PRESET_SELECTED, { preset: value });
  }

  function handleText(raw: string) {
    const text = sanitizeDecimalInput(raw, unit === "amount" ? currency : undefined);
    setRestingUnit(unit);
    onChange(text ? { kind: "free", unit, text } : NOTHING_PAID);
  }

  function handleUnit(next: "percent" | "amount") {
    setRestingUnit(next);
    if (entry.kind === "free") onChange({ ...entry, unit: next });
  }

  const label = (
    <span
      id="paid-amount-label"
      className="text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]"
    >
      {t("paidQuestion")}
    </span>
  );

  if (entry.kind === "dated")
    return (
      <div role="group" aria-labelledby="paid-amount-label" className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {label}
          <span className="text-[13px] [color:var(--text-primary)]">
            {t("datedPayments", { count: entry.payments.length })}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={onMergeDated}>
            {t("changePaid")}
          </Button>
        </div>
        {error && <FieldErrorMsg id={ERROR_ID}>{error}</FieldErrorMsg>}
      </div>
    );

  return (
    <div role="group" aria-labelledby="paid-amount-label" className="space-y-1.5">
      <div className="flex flex-col gap-2 md:flex-row md:flex-wrap md:items-center md:gap-x-3">
        <span className="flex items-center gap-2">
          {label}
          {entry.kind === "custom" && (
            <Chip variant="neutral" size="sm">
              {t("paidCustom")}
            </Chip>
          )}
        </span>
        <ToggleChoiceGroup
          mode="single"
          value={entry.kind === "preset" ? String(entry.percent) : ""}
          onChange={handlePreset}
          options={PRESET_PERCENTS.map((value) => ({
            value: String(value),
            label: value === 0 ? t("paidNothing") : value === 100 ? t("paidAll") : percent.format(value / 100),
          }))}
          className="max-md:grid max-md:grid-cols-5 max-md:gap-1.5 md:gap-1.5"
          itemClassName="justify-center max-md:min-h-11 max-md:px-0 md:h-8 md:px-2.5 md:py-0"
        />
        <div
          className={cn(
            "flex h-11 items-stretch overflow-hidden rounded-[var(--radius-md)] [background:var(--surface-elevated)] has-[input:focus-visible]:outline has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:[outline-color:var(--focus-ring)] md:h-8",
            error ? "[border:1px_solid_var(--destructive)]" : "[border:1px_solid_var(--border-strong)]",
          )}
        >
          <input
            id="paid-other"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            aria-label={unit === "percent" ? t("paidOtherPercentLabel") : t("paidOtherAmount")}
            placeholder={unit === "percent" ? t("paidOtherPercent") : t("paidOtherAmount")}
            value={entry.kind === "free" ? entry.text : ""}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? ERROR_ID : undefined}
            onChange={(event) => handleText(event.target.value)}
            className="w-full min-w-0 flex-1 border-0 bg-transparent px-3 text-[13px] [color:var(--text-primary)] tabular-nums outline-none placeholder:[color:var(--text-muted)] max-md:text-[16px] md:w-[96px] md:flex-none"
          />
          {(
            [
              ["percent", "%", t("paidUnitPercent")],
              ["amount", symbol, t("paidUnitAmount")],
            ] as const
          ).map(([value, text, ariaLabel]) => (
            <button
              key={value}
              type="button"
              aria-label={ariaLabel}
              aria-pressed={unit === value}
              onClick={() => handleUnit(value)}
              className={cn(
                "min-w-11 px-2 text-[12.5px] transition-colors [border-left:1px_solid_var(--border)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)] md:min-w-8",
                unit === value
                  ? "[font-weight:var(--font-weight-medium-body)] [color:var(--accent)] [background:color-mix(in_oklch,var(--accent)_10%,transparent)]"
                  : "[color:var(--text-secondary)] hover:[color:var(--text-primary)]",
              )}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
      {error && <FieldErrorMsg id={ERROR_ID}>{error}</FieldErrorMsg>}
    </div>
  );
}
