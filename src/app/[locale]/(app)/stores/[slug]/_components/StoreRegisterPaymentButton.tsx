"use client";

import { CircleDollarSign } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import { usePayProducts } from "@/components/modules/PayProducts";
import { hasProductsToPay } from "@/lib/orders/storePaymentPresentation";
import { useStorePaymentState } from "./StorePaymentStateProvider";

export default function StoreRegisterPaymentButton({ storeId, storeName }: { storeId: string; storeName: string }) {
  const t = useTranslations("stores.redesign.detail.actions");
  const { storeDebtByCurrency } = useStorePaymentState();
  const { openPayment } = usePayProducts();
  if (!hasProductsToPay(storeDebtByCurrency)) return null;
  return (
    <Button
      type="button"
      onClick={() => openPayment({ storeId, storeName, source: "store" })}
      variant="ghost"
      leadingIcon={<CircleDollarSign size={16} aria-hidden />}
      fullWidth
      className="justify-start"
    >
      {t("registerPayment")}
    </Button>
  );
}
