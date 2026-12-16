"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Check } from "lucide-react";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import MoneyAmountInput from "@/components/core/MoneyAmountInput";
import Switch from "@/components/core/Switch";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { cn } from "@/lib/styles";

export type InitialPaymentSplitLine = {
  key: string;
  name: string;
  /** What the product costs (unit price x quantity): the ceiling of its line. */
  capacityMinor: number;
  /** Its share of the automatic split, the one the write path applies when nothing is typed. */
  automaticMinor: number;
  /** What the field shows in manual mode. */
  value: string;
  /** The typed amount is above the product's price. */
  isOver: boolean;
};

type Props = {
  lines: InitialPaymentSplitLine[];
  currencyCode: string;
  advanceMinor: number;
  /** `advance - typed`, only meaningful in manual mode. */
  remainingMinor: number;
  manual: boolean;
  onManualChange: (manual: boolean) => void;
  onValueChange: (key: string, raw: string) => void;
  /** Submit-time refusal for the split as a whole (it does not add up to the advance). */
  error?: string;
  disabled?: boolean;
};

/**
 * How the advance of a new purchase lands on its products.
 *
 * By default it shows the automatic split, read-only, so the collector sees exactly what will be
 * stored without having to do anything. "Repartir manualmente" turns each amount into a field,
 * pre-filled with that same split, and the foot tracks what is still to place, live. The visual
 * grammar is the payment breakdown's (`OrderPaymentBreakdownRow`): product name over a muted static
 * fact, a compact `MoneyAmountInput` on the right, the figure the collector is working against in a
 * hairline foot.
 */
export default function InitialPaymentSplit({
  lines,
  currencyCode,
  advanceMinor,
  remainingMinor,
  manual,
  onManualChange,
  onValueChange,
  error,
  disabled,
}: Props) {
  const t = useTranslations("orders.products.form");
  const locale = useLocale();
  const id = useId();
  const titleId = `${id}-title`;
  const hintId = `${id}-hint`;
  const money = (minor: number) => formatAmountSymbolOnly(minor, currencyCode, locale);

  return (
    <div
      data-initial-payment-split={manual ? "manual" : "automatic"}
      className="rounded-[var(--radius-md)] p-3 [background:var(--surface-elevated)] [border:1px_solid_var(--border)] md:p-3.5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0">
          <p
            id={titleId}
            className="text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]"
          >
            {t("splitTitle")}
          </p>
          <p id={hintId} className="text-[11.5px] [color:var(--text-muted)]">
            {manual ? t("splitManualHint") : t("splitAutoHint")}
          </p>
        </div>
        {/* The canonical switch, with its label at the section's own 13px scale: the Switch's
            built-in label is body size and would outweigh the block title beside it. */}
        <div className="flex min-h-11 items-center gap-2 md:min-h-0">
          <Switch id={`${id}-manual`} size="sm" checked={manual} disabled={disabled} onChange={onManualChange} />
          <label
            htmlFor={`${id}-manual`}
            className="cursor-pointer text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)] select-none"
          >
            {t("splitManualToggle")}
          </label>
        </div>
      </div>

      <ul aria-labelledby={titleId} className="mt-2 list-none">
        {lines.map((line) => {
          const factId = `${id}-${line.key}-fact`;
          const messageId = `${id}-${line.key}-message`;
          return (
            <li
              key={line.key}
              data-split-line={line.key}
              className={cn(
                "border-l-2 pl-2",
                line.isOver && manual ? "[border-left-color:var(--destructive)]" : "[border-left-color:transparent]",
              )}
            >
              <div className="grid min-h-[52px] grid-cols-[1fr_auto] items-center gap-3 [border-top:1px_solid_var(--border)]">
                <div className="min-w-0 py-1.5">
                  <p title={line.name} className="line-clamp-2 text-[13px] leading-[18px] [color:var(--text-primary)]">
                    {line.name}
                  </p>
                  <p id={factId} className="text-[11px] leading-4 [color:var(--text-muted)] tabular-nums">
                    {t("splitPrice", { amount: money(line.capacityMinor) })}
                  </p>
                </div>
                {manual ? (
                  <div className="w-[104px] md:w-[112px]">
                    <MoneyAmountInput
                      value={line.value}
                      onChange={(raw) => onValueChange(line.key, raw)}
                      error={line.isOver}
                      disabled={disabled}
                      ariaLabel={t("splitAmountAria", { name: line.name })}
                      describedById={line.isOver ? `${factId} ${messageId}` : factId}
                      placeholder="0"
                    />
                  </div>
                ) : (
                  <span className="numeric text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
                    {money(line.automaticMinor)}
                  </span>
                )}
              </div>
              {manual && line.isOver && (
                <p id={messageId} className="pb-1.5 text-[11px] leading-4 [color:var(--destructive-chip-text)]">
                  {t("splitLineOver", { amount: money(line.capacityMinor) })}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <div
        aria-live="polite"
        className="flex items-baseline justify-between gap-3 pt-2.5 text-[13px] tabular-nums [border-top:1px_solid_var(--border)]"
      >
        {!manual ? (
          <>
            <span className="[color:var(--text-secondary)]">{t("splitAdvance")}</span>
            <span className="numeric [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
              {money(advanceMinor)}
            </span>
          </>
        ) : remainingMinor === 0 ? (
          <span className="inline-flex items-center gap-1.5 [color:var(--success-chip-text)]">
            <Check size={14} aria-hidden />
            {t("splitComplete", { amount: money(advanceMinor) })}
          </span>
        ) : remainingMinor > 0 ? (
          <>
            <span className="[color:var(--warning-chip-text)]">{t("splitRemainingLabel")}</span>
            <span className="numeric [font-weight:var(--font-weight-medium-body)] [color:var(--warning-chip-text)]">
              {money(remainingMinor)}
            </span>
          </>
        ) : (
          <>
            <span className="[color:var(--destructive-chip-text)]">{t("splitOverLabel")}</span>
            <span className="numeric [font-weight:var(--font-weight-medium-body)] [color:var(--destructive-chip-text)]">
              {money(-remainingMinor)}
            </span>
          </>
        )}
      </div>
      {error && <FieldErrorMsg className="mt-1.5">{error}</FieldErrorMsg>}
    </div>
  );
}
