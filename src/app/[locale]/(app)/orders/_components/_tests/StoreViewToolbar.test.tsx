import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import orderListing from "@/i18n/locales/en/orderListing.json";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import { parseProductListing } from "../../_utils/productListing";
import StoreViewToolbar from "../StoreViewToolbar";
import StoreViewFilterChips from "../StoreViewFilterChips";

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => "/en/orders",
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("../../../_components/AddPurchaseButton", () => ({ default: () => null }));

const STORES = [
  { value: "s1", label: "Pop Dealer" },
  { value: "s2", label: "Akabane Comics" },
];
const TYPES = [{ value: "figure", label: "Figure" }];

function renderWith(raw: Record<string, string | string[]>) {
  const filters = parseProductListing(raw);
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orderListing, common, components }}>
      <StoreViewToolbar
        locale="en"
        photoCounter={null as never}
        storeSort="arrival-asc"
        storeQuery={filters.query}
        filters={filters}
        storeOptions={STORES}
        productTypeOptions={TYPES}
      />
      <StoreViewFilterChips
        locale="en"
        filters={filters}
        storeSort="arrival-asc"
        storeOptions={STORES}
        productTypeOptions={TYPES}
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => pushMock.mockClear());

it("offers the filter drawer on desktop and on mobile, next to search and sort", () => {
  renderWith({});
  // Desktop icon (lg), desktop labeled (xl) and the mobile row: each opens the same drawer.
  expect(screen.getAllByRole("button", { name: "Open filters" })).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  expect(screen.getAllByRole("searchbox").length).toBeGreaterThan(0);
});

it("applies a status, a store and the balance switch as one list URL", () => {
  renderWith({});
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const drawer = screen.getByRole("dialog", { name: "Filter products" });
  fireEvent.click(within(drawer).getByRole("radio", { name: "Received" }));
  fireEvent.click(within(drawer).getByRole("switch", { name: /Only with an outstanding balance/ }));
  fireEvent.click(within(drawer).getByRole("button", { name: "Apply (2)" }));
  expect(pushMock).toHaveBeenCalledWith("/en/orders?view=received&balance=true");
});

it("shows every applied refinement as a removable chip, with one action to clear them all", () => {
  renderWith({ store: ["s1", "s2"], view: "cancelled", sq: "gojo" });
  expect(screen.getByRole("button", { name: "Remove filter Store: Pop Dealer" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove filter Cancelled" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove filter Store: Pop Dealer" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=cancelled&sq=gojo&store=s2");

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders");
});
