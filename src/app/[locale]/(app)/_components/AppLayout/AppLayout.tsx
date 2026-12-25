"use client";

import { useCallback, useRef, useState, type MouseEvent } from "react";
import { usePathname } from "next/navigation";
import { ShellIdentityContext } from "@/contexts/ShellIdentityContext";
import { FabVisibilityProvider } from "@/components/modules/CreateOrderFab/FabVisibilityContext";
import { ToastProvider } from "@/contexts/ToastContext";
import { ProgressionFeedbackProvider } from "@/contexts/ProgressionFeedbackContext";
import Sidebar from "@/components/modules/Sidebar";
import Header from "@/components/modules/Header";
import { PayProductsProvider } from "@/components/modules/PayProducts";
import CreateOrderFab, { isFabEligibleRoute } from "@/components/modules/CreateOrderFab";
import { useSidebarState } from "@/hooks/useSidebarState";
import { APP_SHELL_MAIN_CLASSNAME } from "@/lib/constants";
import { cn } from "@/lib/styles";
import AppNavDrawer from "./AppNavDrawer";
import BottomNav from "./BottomNav";
import { isBottomNavRoute } from "./navigationConfig";
import { HeaderTitleProvider } from "./HeaderTitleContext";
import ServiceWorkerRegistration from "./ServiceWorkerRegistration";
import SessionKeepAlive from "./SessionKeepAlive";
import TimezoneCapture from "./TimezoneCapture";
import type { PhotoCounterSnapshot } from "@/app/[locale]/(app)/orders/_components/share/photoCounterContract";
import type { AppShellUserIdentity } from "./types";

type AppLayoutProps = {
  userId: string;
  locale: string;
  signOutLabel: string;
  currentUser: AppShellUserIdentity;
  storesHref?: string;
  /** Timezone already stored for the collector; `null` when it has never been captured. */
  storedTimezone: string | null;
  /** Whether the current user is an administrator; gates the Administración nav section (BR-02-05). */
  isAdmin: boolean;
  /** Still passed by the private layout; the shell no longer shows a photo balance. */
  photoCounter?: PhotoCounterSnapshot | null;
  /** `false` while "Ocultar mi progresión" is on; the `Progreso` entry disappears (`FR-12-38`). */
  showProgression: boolean;
  /** A migrated history still owed its single aggregated welcome celebration (`FR-12-43`). */
  welcomeCelebrationPending?: boolean;
  children: React.ReactNode;
};

export default function AppLayout({
  userId,
  locale,
  signOutLabel,
  currentUser: initialUser,
  storesHref,
  storedTimezone,
  isAdmin,
  showProgression,
  welcomeCelebrationPending = false,
  children,
}: AppLayoutProps) {
  const pathname = usePathname();
  const { expanded, toggle, floatingOpen, setFloatingOpen } = useSidebarState();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const burgerButtonRef = useRef<HTMLButtonElement>(null);
  // Whichever control opened the drawer (burger or the bottom bar's "More") gets focus back.
  const drawerReturnFocusRef = useRef<HTMLButtonElement | null>(null);
  const [currentUser, setCurrentUser] = useState<AppShellUserIdentity>(initialUser);
  // Held here rather than inside the feedback provider because the navigation entry that has to
  // disappear with it is rendered by this component, which is that provider's own parent. The
  // server value seeds it so a hidden layer never flashes in before the client catches up.
  const [progressionVisible, setProgressionVisible] = useState(showProgression);
  // Dashboard + Orders list only, shared with the FAB itself so the toast inset and the list's
  // reserved bottom padding never drift from where the button actually renders.
  const fabEligible = isFabEligibleRoute(pathname ?? "", locale);
  const bottomNavShown = isBottomNavRoute(pathname ?? "");

  const updateUser = useCallback((patch: Partial<AppShellUserIdentity>) => {
    setCurrentUser((prev) => ({ ...prev, ...patch }));
  }, []);

  // Content offset follows ONLY the pinned `expanded` state — hover-expand floats over content
  // (does not push). PUSH is reserved for the manual collapse/expand toggle.
  const sidebarCurrentW = expanded ? "var(--sidebar-w-expanded)" : "var(--sidebar-w-collapsed)";

  const openDrawerFrom = (trigger: HTMLButtonElement | null) => {
    drawerReturnFocusRef.current = trigger;
    setDrawerOpen(true);
  };
  const handleOpenDrawer = () => openDrawerFrom(burgerButtonRef.current);
  const handleOpenMore = (event: MouseEvent<HTMLButtonElement>) => openDrawerFrom(event.currentTarget);
  const handleCloseDrawer = () => setDrawerOpen(false);

  return (
    <ShellIdentityContext.Provider value={{ user: currentUser, updateUser }}>
      <FabVisibilityProvider>
        {/* Keyed by account: neither a notice nor a payment without an answer outlives its owner's session. */}
        <ToastProvider key={userId} fabOffsetActive={fabEligible}>
          <ProgressionFeedbackProvider
            locale={locale}
            progressionVisible={progressionVisible}
            onProgressionVisibleChange={setProgressionVisible}
            welcomeCelebrationPending={welcomeCelebrationPending}
          >
            <PayProductsProvider userId={userId}>
              <ServiceWorkerRegistration />
              <SessionKeepAlive />
              <TimezoneCapture storedTimezone={storedTimezone} />
              {/* Shell root: carries --sidebar-current-w so all children can reference it */}
              <div
                className="flex min-h-screen flex-col"
                style={{ "--sidebar-current-w": sidebarCurrentW } as React.CSSProperties}
              >
                {/* Skip link */}
                <a
                  href="#main-content"
                  className="focus:bg-surface sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-[200] focus:rounded-lg focus:px-4 focus:py-2 focus:shadow-lg focus:outline-none"
                >
                  Saltar al contenido
                </a>

                {/* Desktop sidebar — PUSH: width drives content offset via --sidebar-current-w */}
                <Sidebar
                  locale={locale}
                  currentUser={currentUser}
                  signOutLabel={signOutLabel}
                  expanded={expanded}
                  onToggle={toggle}
                  floatingOpen={floatingOpen}
                  onFloatingChange={setFloatingOpen}
                  storesHref={storesHref}
                  isAdmin={isAdmin}
                  showProgression={progressionVisible}
                />

                {/* Mobile nav drawer */}
                <AppNavDrawer
                  locale={locale}
                  currentUser={currentUser}
                  signOutLabel={signOutLabel}
                  isOpen={drawerOpen}
                  onClose={handleCloseDrawer}
                  returnFocusRef={drawerReturnFocusRef}
                  storesHref={storesHref}
                  isAdmin={isAdmin}
                  showProgression={progressionVisible}
                />

                {/* Content area: padded left on desktop to accommodate sidebar PUSH */}
                <div className="flex min-w-0 flex-1 flex-col transition-[padding-left] duration-[var(--motion-base)] ease-[var(--ease-out-expressive)] motion-reduce:transition-none lg:pl-[var(--sidebar-current-w)]">
                  <HeaderTitleProvider>
                    <Header
                      locale={locale}
                      pathname={pathname ?? ""}
                      drawerOpen={drawerOpen}
                      onOpenDrawer={handleOpenDrawer}
                      burgerButtonRef={burgerButtonRef}
                      hideMenuButton={bottomNavShown}
                    />
                    <main
                      id="main-content"
                      className={cn(
                        APP_SHELL_MAIN_CLASSNAME,
                        // Keep the end of a page clear of the bottom bar and of the floating button.
                        // Both variants are needed: `max-lg:` alone loses to `sm:py-8` on tablets.
                        bottomNavShown &&
                          "max-lg:pb-[calc(var(--bottom-nav-height)+var(--space-6))] sm:max-lg:pb-[calc(var(--bottom-nav-height)+var(--space-8))]",
                        // The same inset the floating button raises the toast by, so the last list
                        // card never ends up underneath it.
                        fabEligible &&
                          "max-lg:pb-[calc(var(--bottom-nav-height)+var(--fab-offset)+var(--fab-h)+var(--space-3))] sm:max-lg:pb-[calc(var(--bottom-nav-height)+var(--fab-offset)+var(--fab-h)+var(--space-3))]",
                      )}
                    >
                      {children}
                    </main>
                  </HeaderTitleProvider>
                </div>
              </div>
              <CreateOrderFab locale={locale} />
              {bottomNavShown && (
                <BottomNav
                  locale={locale}
                  pathname={pathname ?? ""}
                  storesHref={storesHref}
                  drawerOpen={drawerOpen}
                  onOpenMore={handleOpenMore}
                />
              )}
            </PayProductsProvider>
          </ProgressionFeedbackProvider>
        </ToastProvider>
      </FabVisibilityProvider>
    </ShellIdentityContext.Provider>
  );
}
