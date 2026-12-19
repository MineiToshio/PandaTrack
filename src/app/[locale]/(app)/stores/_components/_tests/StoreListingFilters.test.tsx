import { fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import countries from "@/i18n/locales/en/countries.json";
import stores from "@/i18n/locales/en/stores.json";
import storeListing from "@/i18n/locales/en/storeListing.json";
import { POSTHOG_EVENTS } from "@/lib/constants";
import StoreListingFilters from "../StoreListingFilters";
import { StoreListingPendingContext } from "../StoreListingPendingContext";

const { captureMock, navigateMock } = vi.hoisted(() => ({ captureMock: vi.fn(), navigateMock: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/en/stores" }));
vi.mock("posthog-js", () => ({ default: { capture: captureMock } }));
vi.mock("@/app/[locale]/(app)/_components/StoreProductTypeNamesProvider", () => ({
  useStoreProductTypeName: () => (key: string) => key,
}));

const unrestrictedEvent = {
  query_present: false,
  product_type_count: 0,
  country_count: 0,
  import_country_count: 0,
  presence_count: 0,
  seller_type_count: 0,
  receives_orders: false,
  has_stock: false,
  include_closed: true,
  only_own_private: false,
};

function renderFilters(query = "") {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ common, components, countries, stores, storeListing }}>
      <StoreListingPendingContext.Provider value={{ isPending: false, navigate: navigateMock }}>
        <StoreListingFilters
          locale="en"
          productTypeOptions={[]}
          countryOptions={[]}
          initialNameQuery={query}
          initialProductTypeKeys={[]}
          initialCountryCodes={[]}
          initialImportCountryCodes={[]}
          initialPresenceTypes={[]}
          initialSellerTypes={[]}
          initialReceivesOrders={false}
          initialHasStock={false}
          initialIncludeClosed={false}
          initialOnlyOwnPrivate={false}
          initialSort="topRated"
        />
      </StoreListingPendingContext.Provider>
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

it("tracks the same next filter state when opening the catalog through a chip or the drawer", () => {
  renderFilters();
  fireEvent.click(screen.getByRole("button", { name: "Clear Open stores only" }));
  expect(captureMock).toHaveBeenLastCalledWith(POSTHOG_EVENTS.STORE.SEARCHED, unrestrictedEvent);
  expect(navigateMock).toHaveBeenLastCalledWith("/en/stores?includeClosed=true");

  fireEvent.click(screen.getByRole("button", { name: "Filter" }));
  const drawer = within(screen.getByRole("dialog", { name: "Filter stores" }));
  fireEvent.click(drawer.getByRole("switch", { name: "Open stores only" }));
  fireEvent.click(drawer.getByRole("button", { name: /^Apply/ }));
  expect(captureMock).toHaveBeenCalledTimes(2);
  expect(captureMock).toHaveBeenLastCalledWith(POSTHOG_EVENTS.STORE.SEARCHED, unrestrictedEvent);
});

it("tracks the cleared search and filters when clearing the listing", () => {
  renderFilters("figures");
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(captureMock).toHaveBeenCalledExactlyOnceWith(POSTHOG_EVENTS.STORE.SEARCHED, unrestrictedEvent);
  expect(navigateMock).toHaveBeenCalledWith("/en/stores?includeClosed=true");
});
