"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { buttonVariants } from "@/components/core/Button/buttonVariants";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { cn } from "@/lib/styles";
import { useFabSelectionActive } from "./FabVisibilityContext";
import { isFabEligibleRoute } from "./fabRouteGate";

type CreateOrderFabProps = {
  locale: string;
};

/**
 * Single-action "Nuevo pedido" floating button: a labelled pill, never a bare circle, that links
 * to the order form. Mounted once at the shell root and self-gated by route (Dashboard / Orders
 * list only) and breakpoint (below `1024px` via `lg:hidden`); see `fabRouteGate.ts` for the route
 * contract shared with the matching raised toast inset. It sits above the phone bottom bar.
 */
export default function CreateOrderFab({ locale }: CreateOrderFabProps) {
  const pathname = usePathname();
  const selectionActive = useFabSelectionActive();
  const t = useTranslations("orders.createEntry");

  if (selectionActive || !isFabEligibleRoute(pathname ?? "", locale)) return null;

  return (
    <Link
      href={`/${locale}${ROUTES.ordersNew}`}
      className={cn(
        buttonVariants({ variant: "primary", size: "md" }),
        "fixed right-[calc(env(safe-area-inset-right,0px)+var(--fab-offset))] bottom-[calc(max(env(safe-area-inset-bottom,0px),var(--bottom-nav-height,0px))+var(--fab-offset))] z-[var(--z-fab,38)] min-h-[var(--fab-h)] rounded-[var(--radius-pill)] px-5 shadow-[0_8px_24px_oklch(20%_0.02_50/0.24)] lg:hidden",
      )}
      // The event keeps its original name so the series of taps on "Add" is not cut.
      {...getPosthogDataAttributes(POSTHOG_EVENTS.ORDER.CREATE_METHOD_SELECTOR_OPENED, { source: "fab" })}
    >
      <span className="flex flex-shrink-0 items-center" aria-hidden="true">
        <Plus size={18} />
      </span>
      {t("fabLabel")}
    </Link>
  );
}
