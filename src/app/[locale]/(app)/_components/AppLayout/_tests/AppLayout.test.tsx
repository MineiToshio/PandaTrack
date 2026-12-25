import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode, RefObject } from "react";
import { expect, it, vi } from "vitest";
import { useToast } from "@/contexts/ToastContext";
import AppLayout from "../AppLayout";

const { route } = vi.hoisted(() => ({ route: { pathname: "/en/orders" } }));

vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  ProgressionFeedbackProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/modules/PayProducts", () => ({
  PayProductsProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/modules/Sidebar", () => ({ default: () => null }));
vi.mock("@/components/modules/Header", () => ({
  default: ({ hideMenuButton }: { hideMenuButton?: boolean }) => (
    <p data-testid="header">{hideMenuButton ? "menu-hidden" : "menu-shown"}</p>
  ),
}));
vi.mock("@/components/modules/CreateOrderFab", () => ({ default: () => null, isFabEligibleRoute: () => false }));
vi.mock("../AppNavDrawer", () => ({
  default: ({ isOpen, returnFocusRef }: { isOpen: boolean; returnFocusRef: RefObject<HTMLButtonElement | null> }) =>
    isOpen ? <p data-testid="drawer">{returnFocusRef.current?.textContent}</p> : null,
}));
vi.mock("../ServiceWorkerRegistration", () => ({ default: () => null }));
vi.mock("../SessionKeepAlive", () => ({ default: () => null }));
vi.mock("../TimezoneCapture", () => ({ default: () => null }));

function Page() {
  const { addToast } = useToast();
  return <button onClick={() => addToast("You paid S/ 100.00")}>Pay</button>;
}

const layout = (userId: string) => (
  <AppLayout
    userId={userId}
    locale="en"
    signOutLabel="Sign out"
    currentUser={{ name: "QA", email: "qa@example.test", image: null } as never}
    storesHref="/en/stores"
    storedTimezone={null}
    isAdmin={false}
    showProgression={false}
  >
    <Page />
  </AppLayout>
);

it("keeps a notice while its owner moves around, and never shows it to the next account", () => {
  const { rerender } = render(layout("a"));
  fireEvent.click(screen.getByRole("button", { name: "Pay" }));
  expect(screen.getByText("You paid S/ 100.00")).toBeInTheDocument();

  route.pathname = "/en/stores";
  rerender(layout("a"));
  expect(screen.getByText("You paid S/ 100.00")).toBeInTheDocument();

  rerender(layout("b"));
  expect(screen.queryByText("You paid S/ 100.00")).toBeNull();
});

it("offers the bottom bar on a list and drops the header menu button there", () => {
  route.pathname = "/en/orders";
  render(layout("a"));

  expect(screen.getByRole("navigation", { name: "accessibility.bottomNavigation" })).toBeInTheDocument();
  expect(screen.getByTestId("header")).toHaveTextContent("menu-hidden");
});

it("leaves the bottom edge and the header menu button to a detail screen", () => {
  route.pathname = "/en/orders/order-1";
  render(layout("a"));

  expect(screen.queryByRole("navigation", { name: "accessibility.bottomNavigation" })).toBeNull();
  expect(screen.getByTestId("header")).toHaveTextContent("menu-shown");
});

it("opens the drawer from More and hands it that button to return focus to", () => {
  route.pathname = "/en/stores";
  render(layout("a"));

  fireEvent.click(screen.getByRole("button", { name: "nav.more" }));

  expect(screen.getByTestId("drawer")).toHaveTextContent("nav.more");
});
