import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import StoreCreateOrderButton from "@/app/[locale]/(app)/stores/[slug]/_components/StoreCreateOrderButton";
import AddPurchaseButton from "../../AddPurchaseButton";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));

describe("add purchase links", () => {
  it("opens the order form in one tap from the dashboard and the toolbar", () => {
    render(<AddPurchaseButton locale="es" source="toolbar" posthogProps={{ view: "pending" }} />);

    const link = screen.getByRole("link", { name: "fabLabel" });
    expect(link).toHaveAttribute("href", "/es/orders/new");
    expect(link).toHaveAttribute("data-ph-event", "order_create_method_selector_opened");
    expect(link).toHaveAttribute("data-ph-props", JSON.stringify({ source: "toolbar", view: "pending" }));
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("opens the order form with the store already chosen", () => {
    render(<StoreCreateOrderButton locale="en" storeId="store-1" label="Log order here" />);

    const link = screen.getByRole("link", { name: "Log order here" });
    expect(link).toHaveAttribute("href", "/en/orders/new?store=store-1");
    expect(link).toHaveAttribute("data-ph-props", JSON.stringify({ source: "store_detail" }));
  });
});
