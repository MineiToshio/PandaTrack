import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import components from "@/i18n/locales/en/components.json";
import deliveries from "@/i18n/locales/en/deliveries.json";
import { DEFAULT_PAGE_SIZE, POSTHOG_EVENTS } from "@/lib/constants";
import DeliveryListFilterChips from "../DeliveryListFilterChips";
import DeliveryListFilters from "../DeliveryListFilters";
import type { DeliveryListActiveFilters } from "../../_utils/deliveryListingParams";

const { push, capture } = vi.hoisted(() => ({ push: vi.fn(), capture: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/en/deliveries", useRouter: () => ({ push }) }));
vi.mock("posthog-js", () => ({ default: { capture } }));
vi.mock("@/hooks/useMediaQuery", () => ({ useHasDesktopToolbar: () => true }));

const defaultFilters: DeliveryListActiveFilters = {
  nameQuery: undefined,
  statuses: ["IN_TRANSIT"],
  overdueOnly: false,
  arrivalFromIso: undefined,
  arrivalToIso: undefined,
  storeId: undefined,
  productQuery: undefined,
  shippedFromIso: undefined,
  shippedToIso: undefined,
  sort: "recent",
  perPage: DEFAULT_PAGE_SIZE,
};

function renderFilters(filters = defaultFilters) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ components, deliveries }}>
      <DeliveryListFilters initial={filters} storeOptions={[]} />
      <DeliveryListFilterChips basePath="/en/deliveries" locale="en" filters={filters} storesById={{}} />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it("keeps the status chip, trigger badge, drawer and apply event in agreement", () => {
  renderFilters();
  const trigger = screen.getByRole("button", { name: "Filter" });
  expect(trigger).toHaveTextContent("1");
  expect(screen.getByRole("button", { name: "Remove filter In transit" })).toBeVisible();

  fireEvent.click(trigger);
  const drawer = within(screen.getByRole("dialog"));
  expect(drawer.getByRole("checkbox", { name: "In transit" })).toBeChecked();
  fireEvent.click(drawer.getByRole("button", { name: "Apply (1)" }));
  expect(capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.DELIVERY.LIST_FILTERED, expect.objectContaining({
    filter_count: 1,
  }));
  expect(push).toHaveBeenLastCalledWith("/en/deliveries?status=IN_TRANSIT");
});

it("uses the all-status URL for the status chip, clear filters, and a cleared drawer", () => {
  renderFilters({ ...defaultFilters, perPage: 50 });
  fireEvent.click(screen.getByRole("button", { name: "Remove filter In transit" }));
  expect(push).toHaveBeenNthCalledWith(1, "/en/deliveries?status=all&perPage=50");

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(push).toHaveBeenNthCalledWith(2, "/en/deliveries?status=all&perPage=50");

  const trigger = screen.getByRole("button", { name: "Filter" });
  fireEvent.click(trigger);
  const drawer = within(screen.getByRole("dialog"));
  fireEvent.click(drawer.getByRole("button", { name: "Clear" }));
  expect(trigger).toHaveTextContent("1");
  fireEvent.click(drawer.getByRole("button", { name: "Apply (0)" }));
  expect(push).toHaveBeenNthCalledWith(3, "/en/deliveries?status=all&perPage=50");
  expect(capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.DELIVERY.LIST_FILTERED, expect.objectContaining({
    filter_count: 0,
  }));
});

it("excludes search from chips, the trigger, the drawer count and analytics", () => {
  renderFilters({ ...defaultFilters, nameQuery: "#42 % &", statuses: [] });
  const trigger = screen.getByRole("button", { name: "Filter" });
  expect(trigger).toHaveTextContent(/^Filter$/);
  expect(screen.queryByRole("button", { name: /^Remove filter/ })).not.toBeInTheDocument();

  fireEvent.click(trigger);
  expect(capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.DELIVERY.LIST_FILTER_DRAWER_OPENED, {
    filter_count: 0,
  });
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Apply (0)" }));
  expect(capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.DELIVERY.LIST_FILTERED, expect.objectContaining({
    filter_count: 0,
    query_present: true,
  }));

  const [search] = screen.getAllByRole("searchbox");
  fireEvent.keyDown(search, { key: "Enter" });
  expect(push).toHaveBeenNthCalledWith(2, "/en/deliveries?q=%2342+%25+%26&status=all");
  expect(capture).toHaveBeenLastCalledWith(POSTHOG_EVENTS.DELIVERY.LIST_SEARCHED, {
    filter_count: 0,
    query_present: true,
  });
});
