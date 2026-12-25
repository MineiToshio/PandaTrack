"use client";

import type { ComponentType, ReactNode } from "react";
import { useTranslations } from "next-intl";
import type { LucideProps } from "lucide-react";
import Card from "@/components/core/Card";
import Chip from "@/components/core/Chip";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import Input from "@/components/core/Input";
import SectionTitleWithAccent from "@/components/modules/SectionTitleWithAccent";
import { sanitizeDecimalInput } from "@/lib/decimalInput";
import { cn } from "@/lib/styles";

/** Label recipe every form in the Orders module uses. */
const FIELD_LABEL_CLASS = "text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-secondary)]";
export const FIELD_HELPER_CLASS = "text-[11.5px] [color:var(--text-muted)]";

export function FormSection({
  id,
  title,
  icon,
  children,
}: {
  id: string;
  title: string;
  icon: ComponentType<LucideProps>;
  children: ReactNode;
}) {
  return (
    <Card as="section" variant="outlined" padding="none" aria-labelledby={id}>
      <header className="border-border border-b px-4 py-4 md:px-5">
        <SectionTitleWithAccent as="h2" id={id} icon={icon} iconClassName="text-accent">
          {title}
        </SectionTitleWithAccent>
      </header>
      <div className="flex min-w-0 flex-col gap-4 p-4 md:p-5">{children}</div>
    </Card>
  );
}

export const fieldErrorId = (fieldId: string) => `${fieldId}-error`;

export function Field({
  htmlFor,
  label,
  required,
  error,
  helper,
  mark,
  children,
}: {
  htmlFor: string;
  label: string;
  required?: boolean;
  error?: string;
  helper?: string;
  /** The value is a guess, not something the photos say. */
  mark?: { label: string; hint: string };
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className={cn(FIELD_LABEL_CLASS, error && "[color:var(--destructive-chip-text)]")}>
        {label}
        {required && <span className="[color:var(--destructive-chip-text)]"> *</span>}
        {mark && (
          <Chip variant="warning" size="sm" className="ml-2">
            {mark.label}
          </Chip>
        )}
      </label>
      {children}
      {error ? (
        <FieldErrorMsg id={fieldErrorId(htmlFor)}>{error}</FieldErrorMsg>
      ) : mark || helper ? (
        <p className={FIELD_HELPER_CLASS}>{mark?.hint ?? helper}</p>
      ) : null}
    </div>
  );
}

export function TotalField({
  currency,
  value,
  error,
  helper,
  mark,
  onChange,
}: {
  currency: string;
  value: string;
  error?: string;
  helper: string;
  mark?: { label: string; hint: string };
  onChange: (next: string) => void;
}) {
  const t = useTranslations("orders.products");
  return (
    <Field
      htmlFor="product-total"
      label={`${t("total")}${currency ? ` (${currency})` : ""}`}
      required
      error={error}
      helper={helper}
      mark={mark}
    >
      <Input
        id="product-total"
        aria-describedby={error ? fieldErrorId("product-total") : undefined}
        inputMode="decimal"
        value={value}
        error={Boolean(error)}
        onChange={(event) => onChange(sanitizeDecimalInput(event.target.value, currency))}
      />
    </Field>
  );
}
