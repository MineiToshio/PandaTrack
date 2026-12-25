import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BottomNav from "../BottomNav";

const translationMap: Record<string, string> = {
  "nav.purchases": "Orders",
  "nav.dashboard": "Summary",
  "nav.deliveries": "Deliveries",
  "nav.stores": "Stores",
  "nav.more": "More",
  "accessibility.bottomNavigation": "Sections",
};

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => translationMap[key] ?? key }));

function renderBar(pathname: string, props: { storesHref?: string; onOpenMore?: () => void } = {}) {
  return render(
    <>
      <input aria-label="Search" />
      <input aria-label="Accept" type="checkbox" />
      <BottomNav
        locale="en"
        pathname={pathname}
        drawerOpen={false}
        onOpenMore={props.onOpenMore ?? vi.fn()}
        storesHref={props.storesHref}
      />
    </>,
  );
}

const bar = () => screen.queryByRole("navigation", { name: "Sections" });

describe("BottomNav", () => {
  it("offers the four daily sections and More, in that order", () => {
    renderBar("/en/orders");

    expect(screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["Orders", "/en/orders?view=pending"],
      ["Summary", "/en/dashboard"],
      ["Deliveries", "/en/deliveries?status=all"],
      ["Stores", "/en/stores?includeClosed=false"],
    ]);
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("announces the current section only", () => {
    renderBar("/en/dashboard");

    expect(screen.getByRole("link", { name: "Summary" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "Orders" })).not.toHaveAttribute("aria-current");
    expect(screen.getByRole("button", { name: "More" })).not.toHaveAttribute("aria-current");
  });

  it("marks More for the sections that live in the drawer", () => {
    renderBar("/en/settings");

    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "true");
  });

  it("marks nothing on the admin space", () => {
    renderBar("/en/admin");

    expect(screen.getByRole("button", { name: "More" })).not.toHaveAttribute("aria-current");
    for (const link of screen.getAllByRole("link")) expect(link).not.toHaveAttribute("aria-current");
  });

  it("carries the collector's store filters and names each tap for analytics", () => {
    renderBar("/en/orders", { storesHref: "/en/stores?country=PE" });

    const stores = screen.getByRole("link", { name: "Stores" });
    expect(stores).toHaveAttribute("href", "/en/stores?country=PE");
    expect(stores).toHaveAttribute("data-ph-event", "app_shell_bottom_nav_clicked");
    expect(stores).toHaveAttribute("data-ph-props", JSON.stringify({ item: "stores" }));
    expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
      "data-ph-props",
      JSON.stringify({ item: "more" }),
    );
  });

  it("opens the drawer from More", () => {
    const onOpenMore = vi.fn();
    renderBar("/en/orders", { onOpenMore });

    fireEvent.click(screen.getByRole("button", { name: "More" }));

    expect(onOpenMore).toHaveBeenCalledTimes(1);
  });

  describe("with the on-screen keyboard", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const stubPointer = (coarse: boolean) =>
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: coarse && query === "(pointer: coarse)" }));

    it("gets out of the way while a text field is focused and comes back after", () => {
      stubPointer(true);
      renderBar("/en/orders");

      act(() => screen.getByRole("textbox", { name: "Search" }).focus());
      expect(bar()).toBeNull();

      act(() => screen.getByRole("textbox", { name: "Search" }).blur());
      act(() => void vi.runAllTimers());
      expect(bar()).toBeInTheDocument();
    });

    it("stays for a control that opens no keyboard", () => {
      stubPointer(true);
      renderBar("/en/orders");

      act(() => screen.getByRole("checkbox", { name: "Accept" }).focus());

      expect(bar()).toBeInTheDocument();
    });

    it("stays when a mouse user types", () => {
      stubPointer(false);
      renderBar("/en/orders");

      act(() => screen.getByRole("textbox", { name: "Search" }).focus());

      expect(bar()).toBeInTheDocument();
    });
  });
});
