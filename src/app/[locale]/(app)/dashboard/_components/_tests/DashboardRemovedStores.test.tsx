import { render, screen, within } from "@testing-library/react";
import { createTranslator, NextIntlClientProvider } from "next-intl";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import components from "@/i18n/locales/en/components.json";
import dashboard from "@/i18n/locales/en/dashboard.json";
import storeProductTypes from "@/i18n/locales/en/storeProductTypes.json";
import stores from "@/i18n/locales/en/stores.json";

const MESSAGES = { components, dashboard, storeProductTypes, stores };

vi.mock("next-intl/server", () => ({
  getTranslations: async ({ namespace }: { namespace: "dashboard" }) =>
    createTranslator({ locale: "en", messages: MESSAGES, namespace }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), prefetch: vi.fn() }) }));
vi.mock("../DashboardActivityQuickArrival", () => ({ default: () => <button type="button">arrived</button> }));
vi.mock("@/lib/data/catalog/storeProductTypeQueries", () => ({
  listAuthoredStoreProductTypeNamesCached: async () => [],
}));

import { buildDashboardData } from "@/lib/data/dashboard/dashboardAggregation";
import type { DashboardOrderInput } from "@/lib/data/dashboard/dashboardTypes";
import DashboardActivityZone from "../DashboardActivityZone";
import DashboardCollectionZone from "../DashboardCollectionZone";
import DashboardUpcomingPaymentsZone from "../DashboardUpcomingPaymentsZone";

const { neutral, sanction, short } = stores.orderTombstone;
const ANY_MESSAGE = [neutral, sanction, short.neutral, short.sanction];
type StoreState = Pick<DashboardOrderInput["store"], "status" | "removalReason">;

/** One open product with a balance, late unless it is given another date. */
function order(store: StoreState, overrides: Partial<DashboardOrderInput> = {}): DashboardOrderInput {
  return {
    id: "p1",
    humanReadableId: "Saber figure",
    orderDate: new Date("2026-06-01T00:00:00Z"),
    expectedDeliveryFrom: new Date("2026-07-01T00:00:00Z"),
    expectedDeliveryTo: new Date("2026-07-10T00:00:00Z"),
    currencyCode: "USD",
    exchangeRate: null,
    exchangeRateBaseCode: null,
    totalCost: 5000,
    status: "OPEN",
    store: { id: "s1", name: "Akiba Books", slug: "akiba-books", logoUrl: null, ...store },
    items: [
      {
        id: "p1",
        name: "Saber figure",
        quantity: 1,
        productTypeKey: null,
        unitPrice: 5000,
        deliveryState: "NONE",
        deliveryDates: [],
      },
    ],
    payments: [],
    openBalanceMinor: 5000,
    ...overrides,
  };
}

/** The same purchase, due in five days instead of late. */
const upcomingOrder = (store: StoreState) =>
  order(store, {
    id: "p2",
    humanReadableId: "Rin figure",
    expectedDeliveryFrom: new Date("2026-07-20T00:00:00Z"),
    expectedDeliveryTo: new Date("2026-07-25T00:00:00Z"),
  });

const ZONES = {
  activity: DashboardActivityZone,
  payments: DashboardUpcomingPaymentsZone,
  topStores: DashboardCollectionZone,
};

async function renderZone(zone: keyof typeof ZONES, store: StoreState) {
  const data = buildDashboardData({
    // The activity zone has one list for what is late and another for what is about to arrive.
    orders: zone === "activity" ? [order(store), upcomingOrder(store)] : [order(store)],
    deliveries: [],
    now: new Date("2026-07-15T12:00:00Z"),
    timezone: "UTC",
    baseCurrencyCode: "USD",
    budgetAmountMinor: null,
    budgetResetDayOfMonth: null,
  });
  const jsx: ReactElement = await ZONES[zone]({ data, locale: "en", storesHref: "/en/stores" });
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={MESSAGES}>
      {jsx}
    </NextIntlClientProvider>,
  );
}

const topStores = () => screen.getByRole("region", { name: dashboard.collection.topStoresLabel });

describe.each(["activity", "payments", "topStores"] as const)("Resumen, %s: a store that is still there", (zone) => {
  it.each(["APPROVED", "PENDING"] as const)("says nothing when it is %s", async (status) => {
    const { container } = await renderZone(zone, { status, removalReason: null });
    expect(screen.getAllByText("Akiba Books").length).toBeGreaterThan(0);
    for (const message of ANY_MESSAGE) expect(screen.queryByText(message)).toBeNull();
    expect(container.querySelector("[aria-describedby]")).toBeNull();
  });
});

describe.each([
  ["CLOSED_OR_INACTIVE" as const, short.neutral, neutral],
  ["ABUSE" as const, short.sanction, sanction],
])("Resumen: a store removed for %s", (removalReason, words, sentence) => {
  const removed = { status: "REJECTED", removalReason } as const;

  it.each([
    ["recent", 2],
    ["upcoming", 1],
    ["overdue", 1],
  ])("is named in a few words in the %s list", async (list, rows) => {
    const { container } = await renderZone("activity", removed);
    expect(screen.queryByText(sentence)).toBeNull();
    // Every tab is mounted, the hidden ones too.
    const links = [...container.querySelectorAll(`a[data-ph-props='{"list":"${list}"}']`)];
    expect(links).toHaveLength(rows);
    for (const link of links) {
      expect(link).toHaveAttribute("href", expect.stringContaining("/en/orders"));
      expect(link).toHaveAccessibleDescription(words);
    }
  });

  it("is named in a few words in the upcoming payments", async () => {
    await renderZone("payments", removed);
    expect(screen.getByText(words)).toBeVisible();
    const link = screen.getByRole("link", { name: /Akiba Books/ });
    expect(link).toHaveAttribute("href", expect.stringContaining("/en/orders"));
    expect(link).toHaveAccessibleDescription(words);
    // On a line of its own: beside the date chip, a phone's name column is narrower than one word.
    const notice = screen.getByText(words).closest("p");
    expect(notice?.parentElement).toBe(link);
    expect(notice).toHaveClass("basis-full");
    expect(link).toHaveClass("flex-wrap");
  });

  it("has the whole sentence and no link in the top stores", async () => {
    await renderZone("topStores", removed);
    const section = within(topStores());
    expect(section.getByText("Akiba Books")).toBeInTheDocument();
    expect(section.getByText(sentence)).toBeVisible();
    expect(section.queryByRole("link")).toBeNull();
    // The number of products was only ever in the link's label: it is still said without it.
    expect(section.getByText(/^Akiba Books, .+ across 1 product$/)).toBeInTheDocument();
  });
});

it("links a top store that is still there to its page", async () => {
  await renderZone("topStores", { status: "PENDING", removalReason: null });
  expect(within(topStores()).getByRole("link", { name: /Akiba Books/ })).toHaveAttribute(
    "href",
    "/en/stores/akiba-books",
  );
});

// The owner wants these rows exactly as they are, hover and focus included.
describe("Resumen: the look of a row whose store is still there", () => {
  const available = { status: "APPROVED", removalReason: null } as const;

  it("does not change in the top stores", async () => {
    await renderZone("topStores", available);
    expect(within(topStores()).getByRole("link", { name: /Akiba Books/ }).className).toBe(
      "-mx-1 grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_auto] items-center gap-2.5 rounded-[var(--radius-md)] px-1 py-[7px] transition-colors hover:[background:color-mix(in_oklab,var(--text-primary)_4%,transparent)] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
    );
  });

  it("does not change in the upcoming payments", async () => {
    await renderZone("payments", available);
    expect(screen.getByRole("link", { name: /Akiba Books/ }).className).toBe(
      "flex items-center gap-3 rounded-[var(--radius-md)] px-1 py-2.5 transition-colors hover:[background:color-mix(in_oklab,var(--text-primary)_4%,transparent)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
    );
  });
});
