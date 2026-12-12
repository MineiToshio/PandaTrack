"use client";

import { CircleDollarSign } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import { ROUTES } from "@/lib/constants";
import { useStorePaymentState } from "./StorePaymentStateProvider";

export default function StoreRegisterPaymentButton({ locale, storeId }: { locale: string; storeId: string }) {
  const t = useTranslations("orders.products");
  const { storeDebtByCurrency } = useStorePaymentState();
  const canPay = storeDebtByCurrency.some((debt) => debt.debtMinor > 0);
  if (!canPay) return null;
  const hasOpenBalance = storeDebtByCurrency.some((debt) => debt.openOrderDebtMinor > 0);
  const search = new URLSearchParams({
    store: storeId,
    balance: "true",
    view: hasOpenBalance ? "pending" : "received",
  });
  return (
    <Button
      as="a"
      href={`/${locale}${ROUTES.orders}?${search}`}
      variant="ghost"
      leadingIcon={<CircleDollarSign size={16} aria-hidden />}
      fullWidth
      className="justify-start"
    >
      {t("registerPayment")}
    </Button>
  );
}
