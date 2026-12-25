"use client";

import { LayoutDashboard, Menu, Package, ShoppingBag, Store } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ComponentType, MouseEvent } from "react";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { cn } from "@/lib/styles";
import { getActiveNavItemId, getBottomNavItems, type NavItemId } from "./navigationConfig";
import { useTouchTextEntry } from "./useTouchTextEntry";

const ICONS: Partial<Record<NavItemId, ComponentType<{ className?: string; "aria-hidden"?: boolean }>>> = {
  orders: ShoppingBag,
  dashboard: LayoutDashboard,
  deliveries: Package,
  stores: Store,
};

/** Sections that have no slot of their own and are reached through "More". */
const MORE_NAV_ITEM_IDS: NavItemId[] = ["progress", "settings"];

const ITEM_CLASSNAME =
  "flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs [font-weight:var(--font-weight-medium-body)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]";

type BottomNavProps = {
  locale: string;
  pathname: string;
  storesHref?: string;
  drawerOpen: boolean;
  onOpenMore: (event: MouseEvent<HTMLButtonElement>) => void;
};

/**
 * Phone and tablet bar with the daily sections. Its `data-bottom-nav` attribute is what makes
 * `--bottom-nav-height` non-zero (`globals.css`), so floating controls move up exactly while it shows.
 */
export default function BottomNav({ locale, pathname, storesHref, drawerOpen, onOpenMore }: BottomNavProps) {
  const t = useTranslations("appLayout");
  const isTyping = useTouchTextEntry(pathname);
  const activeId = getActiveNavItemId(pathname);
  const isMoreActive = activeId !== undefined && MORE_NAV_ITEM_IDS.includes(activeId);

  if (isTyping) return null;

  return (
    <nav
      data-bottom-nav
      aria-label={t("accessibility.bottomNavigation")}
      className="border-border bg-surface fixed inset-x-0 bottom-0 z-[37] flex border-t pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] lg:hidden"
    >
      {getBottomNavItems().map((item) => {
        const Icon = ICONS[item.id];
        const isActive = activeId === item.id;
        return (
          <Link
            key={item.id}
            href={item.id === "stores" && storesHref != null ? storesHref : item.href(locale)}
            aria-current={isActive ? "page" : undefined}
            className={cn(ITEM_CLASSNAME, isActive ? "text-accent" : "text-text-body")}
            {...getPosthogDataAttributes(POSTHOG_EVENTS.APP_SHELL.BOTTOM_NAV_CLICKED, { item: item.id })}
          >
            {Icon && <Icon className="h-5 w-5 shrink-0" aria-hidden />}
            <span className="max-w-full truncate">{t(item.labelKey)}</span>
          </Link>
        );
      })}
      <button
        type="button"
        onClick={onOpenMore}
        aria-haspopup="dialog"
        aria-expanded={drawerOpen}
        aria-controls="app-nav-drawer"
        aria-current={isMoreActive ? "true" : undefined}
        className={cn(ITEM_CLASSNAME, isMoreActive ? "text-accent" : "text-text-body")}
        {...getPosthogDataAttributes(POSTHOG_EVENTS.APP_SHELL.BOTTOM_NAV_CLICKED, { item: "more" })}
      >
        <Menu className="h-5 w-5 shrink-0" aria-hidden />
        <span className="max-w-full truncate">{t("nav.more")}</span>
      </button>
    </nav>
  );
}
