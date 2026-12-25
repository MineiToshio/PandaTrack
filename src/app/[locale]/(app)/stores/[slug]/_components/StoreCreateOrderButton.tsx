"use client";

import { PlusCircle } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/core/Button/buttonVariants";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { cn } from "@/lib/styles";

type StoreCreateOrderButtonProps = {
  locale: string;
  storeId: string;
  label: string;
};

/** Store detail's "Log order here" action: the order form with this store already chosen. */
export default function StoreCreateOrderButton({ locale, storeId, label }: StoreCreateOrderButtonProps) {
  return (
    <Link
      href={`/${locale}${ROUTES.ordersNew}?store=${encodeURIComponent(storeId)}`}
      className={cn(buttonVariants({ variant: "primary", fullWidth: true }), "justify-start")}
      // The event keeps its original name so the series of taps on "Add" is not cut.
      {...getPosthogDataAttributes(POSTHOG_EVENTS.ORDER.CREATE_METHOD_SELECTOR_OPENED, { source: "store_detail" })}
    >
      <span className="flex flex-shrink-0 items-center" aria-hidden="true">
        <PlusCircle size={16} />
      </span>
      {label}
    </Link>
  );
}
