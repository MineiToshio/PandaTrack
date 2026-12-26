import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DeliveriesListPageItem } from "@/lib/data/deliveries/deliveryQueries";
import DeliveriesTable from "../DeliveriesTable";
import DeliveryCard from "../DeliveryCard";

vi.mock("next-intl", () => ({ useTranslations: () => (key: string) => key }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/en/deliveries" }));

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const arrival = (id: string, overrides: Partial<DeliveriesListPageItem> = {}): DeliveriesListPageItem => ({
  id,
  humanReadableId: id,
  deliveryDate: day("2026-05-05"),
  expectedArrivalFrom: null,
  expectedArrivalTo: null,
  receivedDate: day("2026-05-05"),
  status: "DELIVERED",
  cost: 0,
  currencyCode: "PEN",
  store: { id: "s", name: "Store", slug: "store", logoUrl: null, status: "APPROVED", removalReason: null },
  productCount: 1,
  items: [{ id: "p", name: "Figure", quantity: 1, productTypeKey: null }],
  ...overrides,
});
const common = { locale: "en", today: day("2026-05-20"), returnTo: "/en/deliveries", onToggle: vi.fn() };

describe("deliveries table", () => {
  const renderTable = (deliveries: DeliveriesListPageItem[]) =>
    render(<DeliveriesTable {...common} deliveries={deliveries} expandedIds={new Set(["DLV-1"])} />);

  it("has no cost column when nobody wrote a cost", () => {
    renderTable([arrival("DLV-1"), arrival("DLV-2")]);
    expect(screen.queryByText("list.table.headerCost")).toBeNull();
    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.queryByText("—")).toBeNull();
    expect(screen.queryByText(/table\.shipped/)).toBeNull();
  });

  it("shows the column for the rows that have one and a dash in the others", () => {
    renderTable([arrival("DLV-1"), arrival("DLV-2", { cost: 1500, deliveryDate: day("2026-05-01") })]);
    expect(screen.getByText("list.table.headerCost")).toBeInTheDocument();
    const [, free, paid] = screen.getAllByRole("row");
    expect(within(free).getByText("—")).toBeInTheDocument();
    expect(within(paid).getByText(/15\.00/)).toBeInTheDocument();
    expect(within(paid).getByText(/table\.shipped/)).toBeInTheDocument();
  });
});

describe("delivery card", () => {
  it("shows a cost and a dispatch date only when they were written", () => {
    const { unmount } = render(<DeliveryCard {...common} delivery={arrival("DLV-1")} isExpanded={false} />);
    expect(screen.queryByText(/0\.00/)).toBeNull();
    expect(screen.queryByText(/table\.shipped/)).toBeNull();
    unmount();

    const written = arrival("DLV-1", { cost: 1500, deliveryDate: day("2026-05-01") });
    render(<DeliveryCard {...common} delivery={written} isExpanded={false} />);
    expect(screen.getByText(/15\.00/)).toBeInTheDocument();
    expect(screen.getByText(/table\.shipped/)).toBeInTheDocument();
  });

  it("is late from its only expected day", () => {
    const late = arrival("DLV-1", { status: "IN_TRANSIT", receivedDate: null, expectedArrivalFrom: day("2026-05-10") });
    render(<DeliveryCard {...common} delivery={late} isExpanded={false} />);
    expect(screen.getByText(/table\.expected/)).toBeInTheDocument();
  });
});

describe("a delivery whose store was removed by moderation", () => {
  const fromStore = (
    store: Partial<DeliveriesListPageItem["store"]>,
    overrides: Partial<DeliveriesListPageItem> = {},
  ) => arrival("DLV-1", { store: { ...arrival("DLV-1").store, ...store }, ...overrides });
  const surfaces = {
    card: (delivery: DeliveriesListPageItem) => <DeliveryCard {...common} delivery={delivery} isExpanded={false} />,
    table: (delivery: DeliveriesListPageItem) => (
      <DeliveriesTable {...common} deliveries={[delivery]} expandedIds={new Set()} />
    ),
  };

  describe.each(["card", "table"] as const)("in the %s", (surface) => {
    it.each(["APPROVED", "PENDING"] as const)("says nothing for a store that is %s", (status) => {
      render(surfaces[surface](fromStore({ status })));
      expect(screen.queryByText(/orderTombstone/)).toBeNull();
      expect(screen.getByRole("link")).not.toHaveAttribute("aria-describedby");
    });

    it.each([
      ["CLOSED_OR_INACTIVE" as const, "orderTombstone.neutral"],
      ["ABUSE" as const, "orderTombstone.sanction"],
    ])("keeps the name and says so for the reason %s", (removalReason, message) => {
      render(surfaces[surface](fromStore({ status: "REJECTED", removalReason })));
      expect(screen.getByText("Store")).toBeInTheDocument();
      expect(screen.getByText(message)).toBeVisible();
      const link = screen.getByRole("link");
      expect(link).toHaveAttribute("href", expect.stringContaining("/en/deliveries/DLV-1"));
      expect(link).toHaveAccessibleDescription(message);
    });

    it("says so on a cancelled delivery too", () => {
      render(surfaces[surface](fromStore({ status: "REJECTED" }, { status: "CANCELLED", receivedDate: null })));
      expect(screen.getByText("orderTombstone.neutral")).toBeVisible();
    });
  });

  /** The nearest element that fades this one, itself included. */
  const fadedBy = (node: Element | null) => node?.closest('[class~="opacity-[0.6]"]') ?? null;
  const FADES_ALL_BUT_THE_NOTICE = "[&>*:not([data-store-notice])]:opacity-[0.6]";
  const cancelled = { status: "CANCELLED", receivedDate: null } as const;

  describe.each([
    ["card", "article"],
    ["table", "li"],
  ] as const)("cancelled, in the %s", (surface, row) => {
    it.each(["CLOSED_OR_INACTIVE", "ABUSE"] as const)("fades everything but the message: %s", (removalReason) => {
      const { container } = render(surfaces[surface](fromStore({ status: "REJECTED", removalReason }, cancelled)));
      const rowElement = container.querySelector(row);
      const notice = screen.getByText(/orderTombstone/).closest("p");
      expect(fadedBy(notice)).toBeNull();
      expect(rowElement).toHaveClass(FADES_ALL_BUT_THE_NOTICE);
      // The rule reaches direct children only, and it skips this one by its attribute.
      expect(notice?.parentElement).toBe(rowElement);
      expect(notice).toHaveAttribute("data-store-notice");
    });

    it("fades the whole row when the store is still there", () => {
      const { container } = render(surfaces[surface](fromStore({}, cancelled)));
      const rowElement = container.querySelector(row);
      expect(rowElement).toHaveClass("opacity-[0.6]");
      expect(rowElement).not.toHaveClass(FADES_ALL_BUT_THE_NOTICE);
    });
  });

  it.each(["card", "table"] as const)("lets a press on the message open the delivery, in the %s", (surface) => {
    render(surfaces[surface](fromStore({ status: "REJECTED" })));
    expect(screen.getByText(/orderTombstone/).closest("p")).toHaveClass("pointer-events-none");
  });

  it("does not change the look of a table row whose store is still there", () => {
    const NORMAL_ROW =
      "relative grid items-center gap-3 px-4 py-3 [grid-template-columns:40px_minmax(0,1.6fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,1.1fr)_24px] [border-top:1px_solid_var(--border)] transition-[background-color] [transition-duration:var(--motion-fast)] hover:[background:color-mix(in_oklch,var(--text-primary)_3%,transparent)]";
    const { container, rerender } = render(surfaces.table(fromStore({})));
    expect(container.querySelector("li")?.className).toBe(NORMAL_ROW);
    rerender(surfaces.table(fromStore({}, cancelled)));
    expect(container.querySelector("li")?.className).toBe(`${NORMAL_ROW} opacity-[0.6]`);
  });

  it("keeps the ids of the card and the table apart, since both are in the page", () => {
    const delivery = fromStore({ status: "REJECTED" });
    const { container } = render(
      <>
        {surfaces.card(delivery)}
        {surfaces.table(delivery)}
      </>,
    );
    const ids = [...container.querySelectorAll("p[id]")].map((node) => node.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });
});
