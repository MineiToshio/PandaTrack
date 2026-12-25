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
  store: { id: "s", name: "Store", slug: "store", logoUrl: null },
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
