"use client";

import { Plus } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { type ButtonProps } from "@/components/core/Button/Button";
import { buttonVariants } from "@/components/core/Button/buttonVariants";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { cn } from "@/lib/styles";
import type { PhotoCounterSnapshot } from "../orders/_components/share/photoCounterContract";

type AddPurchaseButtonProps = {
  locale: string;
  source: "dashboard_header" | "dashboard_empty_state" | "toolbar";
  /** Still passed by some callers; the link itself shows no photo balance. */
  photoCounter?: PhotoCounterSnapshot | null;
  /** Overrides the default "New order" label (e.g. the empty state's "Create your first order"). */
  label?: string;
  /** Extra PostHog props merged alongside `source`, for callers that tracked more context before. */
  posthogProps?: Record<string, unknown>;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  leadingIcon?: ReactNode;
  className?: string;
};

/**
 * Every "new order" CTA on the dashboard and the orders toolbar: a link to the order form. Used for
 * the desktop header CTA (the FAB only covers viewports below `1024px`) and the empty states.
 */
export default function AddPurchaseButton({
  locale,
  source,
  label,
  posthogProps,
  variant = "primary",
  size = "md",
  leadingIcon = <Plus className="size-4" aria-hidden="true" />,
  className,
}: AddPurchaseButtonProps) {
  const t = useTranslations("orders.createEntry");

  return (
    <Link
      href={`/${locale}${ROUTES.ordersNew}`}
      className={cn(buttonVariants({ variant, size }), className)}
      // The event keeps its original name so the series of taps on "Add" is not cut.
      {...getPosthogDataAttributes(POSTHOG_EVENTS.ORDER.CREATE_METHOD_SELECTOR_OPENED, { source, ...posthogProps })}
    >
      <span className="flex flex-shrink-0 items-center" aria-hidden="true">
        {leadingIcon}
      </span>
      {label ?? t("fabLabel")}
    </Link>
  );
}
