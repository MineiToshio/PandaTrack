"use client";

import { useLocale, useTranslations } from "next-intl";
import DateRangePickerInput from "@/components/core/DateRangePickerInput";
import { useIsMobile } from "@/hooks/useIsMobile";

type OrderDeliveryRangeFieldProps = {
  id: string;
  from: Date | null;
  to: Date | null;
  onChange: (from: Date | null, to: Date | null) => void;
  error?: boolean;
};

/** The expected arrival window. A store gives real dates, so it is a calendar without shortcuts. */
export default function OrderDeliveryRangeField({ id, from, to, onChange, error }: OrderDeliveryRangeFieldProps) {
  const t = useTranslations("orders.form");
  const locale = useLocale();
  const isMobile = useIsMobile();

  return (
    <DateRangePickerInput
      id={id}
      from={from}
      to={to}
      onChange={onChange}
      placeholder={t("deliveryRangePlaceholder")}
      clearLabel={t("deliveryRangeClearLabel")}
      locale={locale}
      error={error}
      numberOfMonths={isMobile ? 1 : 2}
    />
  );
}
