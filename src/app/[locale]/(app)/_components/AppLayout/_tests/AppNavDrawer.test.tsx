import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { RefObject } from "react";
import { describe, expect, it, vi } from "vitest";
import AppNavDrawer from "../AppNavDrawer";

const translationMap: Record<string, string> = {
  "nav.dashboard": "Dashboard",
  "nav.stores": "Stores",
  "nav.purchases": "Orders",
  "nav.deliveries": "Deliveries",
  "nav.progress": "Progress",
  "drawer.openMenu": "Open menu",
  "drawer.closeMenu": "Close menu",
  "drawer.preferencesAriaLabel": "Preferences and account",
  "account.triggerLabel": "collector-fox account actions",
  "account.identityCaption": "Account and preferences",
  "account.settings": "Settings",
  "account.privacy": "Privacy Policy",
  "account.terms": "Terms and Conditions",
  "accessibility.mainNavigation": "Main navigation",
  "accessibility.languageNavigation": "Language",
  "nav.section": "Administration",
  "nav.moderation": "Moderation",
  "nav.audit": "Audit log",
};

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => translationMap[key] ?? key,
}));

const { route } = vi.hoisted(() => ({ route: { pathname: "/en/dashboard" } }));

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("posthog-js", () => ({
  default: { capture: vi.fn() },
}));

vi.mock("@/app/[locale]/(landing)/_components/Menu/LanguageToggle", () => ({
  default: () => <div data-testid="drawer-language-toggle" />,
}));

vi.mock("@/app/[locale]/(landing)/_components/Menu/ThemeToggle", () => ({
  default: () => <div data-testid="drawer-theme-toggle" />,
}));

vi.mock("@/lib/auth/auth-client", () => ({
  authClient: { signOut: vi.fn() },
}));

describe("AppNavDrawer", () => {
  const drawerProps = {
    currentUser: { username: "collector-fox", name: "Collector Fox", image: null },
    signOutLabel: "Sign out",
    onClose: vi.fn(),
    returnFocusRef: { current: null } as RefObject<HTMLButtonElement | null>,
    isAdmin: false,
    showProgression: true,
  };

  it("renders nothing when closed", () => {
    const { container } = render(<AppNavDrawer locale="en" isOpen={false} {...drawerProps} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders overlay and panel with primary nav when open", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} />);

    expect(screen.getByRole("dialog", { name: "Main navigation" })).toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Main navigation" })).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Dashboard" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Stores" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Orders" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Deliveries" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Progress" })).toHaveAttribute("href", "/en/progress");
    expect(screen.queryByRole("link", { name: "Settings" })).not.toBeInTheDocument();

    expect(screen.getByRole("region", { name: "Preferences and account" })).toBeInTheDocument();
    expect(screen.getByTestId("drawer-language-toggle")).toBeInTheDocument();
    expect(screen.getByTestId("drawer-theme-toggle")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "collector-fox account actions" })).toBeInTheDocument();
  });

  it("opens the inline account menu with settings, sign out, and legal links", async () => {
    const user = userEvent.setup();
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} />);

    await user.click(screen.getByRole("button", { name: "collector-fox account actions" }));

    expect(screen.getByRole("link", { name: "Settings" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: "Terms and Conditions" })).toHaveAttribute("target", "_blank");
  });

  it("calls onClose when panel close button is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} onClose={onClose} />);

    await user.click(screen.getByRole("button", { name: "Close menu" }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("calls onClose when backdrop is clicked", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const { container } = render(<AppNavDrawer locale="en" isOpen {...drawerProps} onClose={onClose} />);

    const backdrop = container.querySelector("button[aria-hidden='true']");
    expect(backdrop).toBeInstanceOf(HTMLButtonElement);
    await user.click(backdrop as HTMLButtonElement);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hides the Administración section for non-administrators", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} />);

    expect(screen.queryByRole("link", { name: "Moderation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Audit log" })).not.toBeInTheDocument();
  });

  it("renders the Administración section for administrators", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} isAdmin />);

    expect(screen.getByRole("link", { name: "Moderation" })).toHaveAttribute("href", "/en/admin");
    expect(screen.getByRole("link", { name: "Audit log" })).toHaveAttribute("href", "/en/admin/audit");
  });

  it("drops the progression entry entirely when the collector hid the layer", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} showProgression={false} />);

    expect(screen.queryByRole("link", { name: "Progress" })).not.toBeInTheDocument();
    // The rest of the primary nav is untouched: hiding one layer never reorders the others.
    expect(screen.getByRole("link", { name: "Deliveries" })).toBeInTheDocument();
  });

  it("marks current route link as current page", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} />);
    const dashboardLink = screen.getByRole("link", { name: "Dashboard" });
    expect(dashboardLink).toHaveAttribute("aria-current", "page");
  });

  it("marks no collector entry on the admin space", () => {
    route.pathname = "/en/admin";
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} isAdmin />);

    expect(screen.getByRole("link", { name: "Orders" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("link", { name: "Moderation" })).toHaveAttribute("aria-current", "page");
    route.pathname = "/en/dashboard";
  });

  it("adds centralized PostHog data attributes to nav links", () => {
    render(<AppNavDrawer locale="en" isOpen {...drawerProps} />);
    const storesLink = screen.getByRole("link", { name: "Stores" });

    expect(storesLink).toHaveAttribute("data-ph-event", "app_shell_nav_clicked");
    expect(storesLink).toHaveAttribute(
      "data-ph-props",
      JSON.stringify({ destination: "stores", navigation_level: "primary", stores_href_kind: "plain" }),
    );
  });
});
