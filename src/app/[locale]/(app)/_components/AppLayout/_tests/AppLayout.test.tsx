import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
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
vi.mock("@/components/modules/Header", () => ({ default: () => null }));
vi.mock("@/components/modules/CreateOrderFab", () => ({ default: () => null, isFabEligibleRoute: () => false }));
vi.mock("../AppNavDrawer", () => ({ default: () => null }));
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
