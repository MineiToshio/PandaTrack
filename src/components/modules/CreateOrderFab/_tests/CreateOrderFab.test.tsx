import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import CreateOrderFab from "../CreateOrderFab";

let mockPathname = "/en/orders";

vi.mock("next-intl", () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
}));

describe("CreateOrderFab", () => {
  it("renders the single-action pill on the Orders list", () => {
    mockPathname = "/en/orders";
    render(<CreateOrderFab locale="en" />);
    expect(screen.getByRole("link", { name: "fabLabel" })).toBeInTheDocument();
  });

  it("renders on the Dashboard", () => {
    mockPathname = "/en/dashboard";
    render(<CreateOrderFab locale="en" />);
    expect(screen.getByRole("link", { name: "fabLabel" })).toBeInTheDocument();
  });

  it("does not render on order detail", () => {
    mockPathname = "/en/orders/ord-1";
    render(<CreateOrderFab locale="en" />);
    expect(screen.queryByRole("link", { name: "fabLabel" })).not.toBeInTheDocument();
  });

  it("does not render inside the manual creation wizard", () => {
    mockPathname = "/en/orders/new";
    render(<CreateOrderFab locale="en" />);
    expect(screen.queryByRole("link", { name: "fabLabel" })).not.toBeInTheDocument();
  });

  it("does not render on Stores or Deliveries", () => {
    mockPathname = "/en/stores";
    render(<CreateOrderFab locale="en" />);
    expect(screen.queryByRole("link", { name: "fabLabel" })).not.toBeInTheDocument();
  });

  it("links straight to the order form and keeps its click event", () => {
    mockPathname = "/en/orders";
    render(<CreateOrderFab locale="en" />);

    const link = screen.getByRole("link", { name: "fabLabel" });
    expect(link).toHaveAttribute("href", "/en/orders/new");
    expect(link).toHaveAttribute("data-ph-event", "order_create_method_selector_opened");
    expect(link).toHaveAttribute("data-ph-props", JSON.stringify({ source: "fab" }));
  });

  it("sits above the phone bottom bar", () => {
    mockPathname = "/en/orders";
    render(<CreateOrderFab locale="en" />);

    expect(screen.getByRole("link", { name: "fabLabel" }).className).toContain("var(--bottom-nav-height,0px)");
  });
});
