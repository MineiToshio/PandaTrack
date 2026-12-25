import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { formatDomainShortDate } from "@/lib/domainDate";
import orderListing from "@/i18n/locales/en/orderListing.json";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import { parseProductListing } from "../../_utils/productListing";
import StoreViewToolbar from "../StoreViewToolbar";
import StoreViewFilterChips from "../StoreViewFilterChips";

const { pushMock, captureMock } = vi.hoisted(() => ({ pushMock: vi.fn(), captureMock: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  usePathname: () => "/en/orders",
  useSearchParams: () => new URLSearchParams({ view: "pending", product: "p1" }),
}));
vi.mock("posthog-js", () => ({ default: { capture: captureMock } }));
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

beforeEach(() => vi.clearAllMocks());

it("offers the filter drawer on desktop and on mobile, next to search and sort", () => {
  renderWith({});
  // Desktop icon (lg), desktop labeled (xl) and the mobile row: each opens the same drawer.
  expect(screen.getAllByRole("button", { name: "Open filters" })).toHaveLength(2);
  expect(screen.getByRole("button", { name: "Filter" })).toBeInTheDocument();
  expect(screen.getAllByRole("searchbox").length).toBeGreaterThan(0);
});

it("adds a status without silently replacing the visibly selected pending state", () => {
  renderWith({});
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const drawer = screen.getByRole("dialog", { name: "Filter products" });
  expect(within(drawer).getByRole("checkbox", { name: "Pending" })).toBeChecked();
  fireEvent.click(within(drawer).getByRole("checkbox", { name: "Received" }));
  fireEvent.click(within(drawer).getByRole("button", { name: "Apply (2)" }));
  expect(pushMock).toHaveBeenCalledWith("/en/orders?view=pending&view=received");
  expect(captureMock).toHaveBeenCalledWith(
    POSTHOG_EVENTS.ORDER.LIST_FILTERED,
    expect.objectContaining({ filter_count: 2, view: "pending,received" }),
  );
});

it("shows every applied refinement as a removable chip, with one action to clear them all", () => {
  renderWith({ store: ["s1", "s2"], view: "cancelled", sq: "gojo" });
  expect(screen.getByRole("button", { name: "Remove filter Store: Pop Dealer" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Remove filter Cancelled" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Remove filter Store: Pop Dealer" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=cancelled&sq=gojo&store=s2");

  fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=all");
});

it("shows a removable pending chip on entry", () => {
  renderWith({});
  fireEvent.click(screen.getByRole("button", { name: "Remove filter Pending" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=all");
});

it("shows no status chips or selections for the unfiltered state", () => {
  renderWith({ view: "all" });
  expect(screen.queryByRole("button", { name: /Remove filter/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const drawer = screen.getByRole("dialog", { name: "Filter products" });
  expect(within(drawer).queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
});

it("widens a search from the default to an explicit all-state URL", () => {
  renderWith({});
  const input = screen.getAllByRole("searchbox")[0];
  fireEvent.change(input, { target: { value: "chainsaw" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=all&product=p1&sq=chainsaw");
});

it("renders and counts two independent status chips", () => {
  renderWith({ view: ["pending", "received"] });
  expect(within(screen.getByRole("button", { name: "Filter" })).getByText("2")).toBeInTheDocument();
  const pending = screen.getByRole("button", { name: "Remove filter Pending" });
  const received = screen.getByRole("button", { name: "Remove filter Received" });
  fireEvent.click(pending);
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=received");
  fireEvent.click(received);
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=pending");
});

it("preserves balance when the last status chip is removed", () => {
  renderWith({ view: "received", balance: "true" });
  fireEvent.click(screen.getByRole("button", { name: "Remove filter Received" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=all&balance=true");
  fireEvent.click(screen.getByRole("button", { name: "Remove filter With an outstanding balance" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=received");
});

it("normalizes all three checked statuses to no status restriction", () => {
  renderWith({ view: ["pending", "received"] });
  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const drawer = within(screen.getByRole("dialog", { name: "Filter products" }));
  fireEvent.click(drawer.getByRole("checkbox", { name: "Cancelled" }));
  fireEvent.click(drawer.getByRole("button", { name: "Apply (0)" }));
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=all");
  expect(captureMock).toHaveBeenCalledWith(
    POSTHOG_EVENTS.ORDER.LIST_FILTERED,
    expect.objectContaining({ filter_count: 0 }),
  );
});

it("says in the desktop search box that a search also covers what already arrived", () => {
  renderWith({});
  expect(screen.getAllByPlaceholderText("Store or product, including what arrived").length).toBeGreaterThan(0);
});

it.each<Record<string, string>>([
  { ready: "true" },
  { due: "2026-12" },
  { paidFrom: "2026-12-01" },
  { paidTo: "2026-12-31" },
])("keeps a search inside %o instead of widening it into history", (raw) => {
  renderWith(raw);
  const [input] = screen.getAllByRole("searchbox");
  fireEvent.change(input, { target: { value: "kingdom" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(pushMock).toHaveBeenLastCalledWith("/en/orders?view=pending&product=p1&sq=kingdom");
});

it.each([
  [{ ready: "true" }, "Ready at store"],
  [{ due: "overdue" }, "Payment overdue"],
  [{ due: "none" }, "No payment date"],
  [{ due: "2001-03" }, "Due in March 2001"],
  [{ paidFrom: "2001-12-01", paidTo: "2001-12-31" }, "Paid December 2001 1 to 31"],
  [{ paidFrom: "2001-12-01" }, `Paid from ${formatDomainShortDate(new Date("2001-12-01T00:00:00.000Z"), "en")}`],
])("shows %o as a removable chip reading %s", (raw, label) => {
  renderWith(raw as Record<string, string>);
  fireEvent.click(screen.getByRole("button", { name: `Remove filter ${label}` }));
  expect(pushMock).toHaveBeenCalledWith("/en/orders?view=pending");
});
