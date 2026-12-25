import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FabVisibilityProvider } from "@/components/modules/CreateOrderFab/FabVisibilityContext";
import { PayProductsProvider } from "@/components/modules/PayProducts";
import { ToastProvider } from "@/contexts/ToastContext";
import cashStrip from "@/i18n/locales/en/cashStrip.json";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import orderListing from "@/i18n/locales/en/orderListing.json";
import orders from "@/i18n/locales/en/orders.json";
import payProducts from "@/i18n/locales/en/payProducts.json";
import type { PendingProductRow, PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import type { PayableProductsResult } from "@/lib/orders/payProducts.types";
import type { ProductDetail } from "../../_types/productDetail";
import ProductDetailProvider from "../ProductDetail/ProductDetailProvider";
import StoreGroupedView from "../StoreGroupedView";
import StoreViewExpansionScope from "../StoreViewExpansionScope";

/** The real list, detail and payment screen together, over a server that takes its time. */

const server = vi.hoisted(() => ({
  read: vi.fn<() => Promise<PayableProductsResult>>(),
  applyCredit: vi.fn<() => Promise<unknown>>(),
  getDetail: vi.fn(),
}));
vi.mock("@/lib/orders/payableProductsRequest", () => ({ readPayableProducts: server.read }));
vi.mock("@/app/[locale]/(app)/_actions/productPaymentActions", () => ({
  payProductsAction: vi.fn(),
  resolvePaymentAttemptAction: vi.fn(),
  undoPaymentAction: vi.fn(),
}));
vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({ applyProductCreditAction: server.applyCredit }));
vi.mock("../../_actions/productDetailActions", () => ({ getProductDetailAction: server.getDetail }));
vi.mock("../../_actions/productLifecycleActions", () => ({
  cancelOrderAction: vi.fn(),
  reactivateOrderAction: vi.fn(),
}));
vi.mock("../../_actions/productNoteActions", () => ({ saveProductNoteAction: vi.fn() }));
vi.mock("@/app/[locale]/(app)/_actions/storeArrivalAction", () => ({ storeArrivalAction: vi.fn() }));
vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  getSettlementContextAction: vi.fn(),
  retrySettlementAction: vi.fn(),
}));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
const router = { refresh: vi.fn(), push: vi.fn(), replace: vi.fn() };
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const now = new Date();
const TODAY = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
const BOUGHT = new Date("2026-08-12T00:00:00.000Z");
const STORE = {
  id: "store-1",
  slug: "kenshin",
  name: "Kenshin Store",
  logoUrl: null,
  status: "APPROVED",
  removalReason: null,
} as const;

const DETAIL: ProductDetail = {
  id: "clproduct000000000000001",
  name: "Kingdom 23",
  quantity: 1,
  productTypeKey: "manga",
  store: STORE,
  currencyCode: "PEN",
  lineTotal: 10000,
  unitPrice: 10000,
  paid: 0,
  balance: 10000,
  isEstimated: false,
  purchaseDate: BOUGHT,
  expectedDeliveryFrom: null,
  expectedDeliveryTo: null,
  deliveryState: "NONE",
  delivery: null,
  cancelledAt: null,
  cancellationReason: null,
  cancellationDisposition: null,
  note: null,
  payments: [],
  credits: [{ currencyCode: "PEN", paymentDate: BOUGHT, remainderMinor: 4000 }],
};

const GROUP: PendingProductsByStoreGroup = {
  store: { ...STORE, sellerType: "RETAILER", status: "APPROVED" },
  openOrdersCount: 1,
  pendingProducts: [
    {
      itemId: DETAIL.id,
      name: DETAIL.name,
      quantity: 1,
      deliveryState: "open",
      unitPrice: 10000,
      allocatedMinor: 0,
      orderId: "order-1",
      orderHumanReadableId: "PED-001",
      orderDate: BOUGHT,
      expectedDeliveryFrom: null,
      expectedDeliveryTo: null,
      orderAllocatedAmountMinor: 0,
      orderHasUndetailedMoney: false,
      orderTotalCost: 10000,
      orderItemCount: 1,
      currencyCode: "PEN",
      basePagableMinor: 10000,
    } as PendingProductRow,
  ],
  debts: [{ currencyCode: "PEN", debtMinor: 10000, openOrderDebtMinor: 10000, unrecordedPaymentsMinor: 0 }],
  undetailedByOrder: [],
};

function readServer(creditApplied: boolean): PayableProductsResult {
  const paidMinor = creditApplied ? 4000 : 0;
  return {
    ok: true,
    store: {
      store: { id: STORE.id, name: STORE.name },
      today: TODAY.toISOString().slice(0, 10),
      currencies: [{ currencyCode: "PEN", owedMinor: 10000 - paidMinor, unassignedMinor: creditApplied ? 0 : 4000 }],
      products: [
        {
          id: DETAIL.id,
          name: DETAIL.name,
          quantity: 1,
          currencyCode: "PEN",
          lineTotalMinor: 10000,
          paidMinor,
          balanceMinor: 10000 - paidMinor,
          isEstimated: false,
          canEditPrice: true,
          isReceived: false,
          deliveryState: "open",
          purchaseDate: BOUGHT,
          expectedDeliveryFrom: null,
          expectedDeliveryTo: null,
        },
      ],
    },
  };
}

describe("paying a product right after using unassigned money on it", () => {
  beforeEach(() => vi.clearAllMocks());

  it("keeps what is written and never goes back to the balance from before", async () => {
    let isApplied = false;
    let confirm = (_result: unknown) => {};
    server.applyCredit.mockImplementation(() => new Promise((resolve) => (confirm = resolve)));
    server.read.mockImplementation(async () => readServer(isApplied));
    server.getDetail.mockResolvedValueOnce({ ok: true, product: DETAIL });
    render(
      <NextIntlClientProvider
        locale="en"
        timeZone="UTC"
        messages={{ orders, common, components, orderListing, cashStrip, payProducts }}
      >
        <ToastProvider>
          <FabVisibilityProvider>
            <PayProductsProvider userId="u1">
              <StoreViewExpansionScope chips={null}>
                <ProductDetailProvider initialProductId={DETAIL.id} locale="en" today={TODAY}>
                  <StoreGroupedView
                    groups={[GROUP]}
                    locale="en"
                    returnTo="/en/orders"
                    storeSort="arrival-asc"
                    today={TODAY}
                    timeZone={null}
                  />
                </ProductDetailProvider>
              </StoreViewExpansionScope>
            </PayProductsProvider>
          </FabVisibilityProvider>
        </ToastProvider>
      </NextIntlClientProvider>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use S/ 40.00 unassigned" }));
    fireEvent.click(screen.getByRole("button", { name: "Use S/ 40.00" }));
    await waitFor(() => expect(server.applyCredit).toHaveBeenCalledOnce());

    fireEvent.click(screen.getByRole("button", { name: /^Pay for products/ }));
    const dialog = await screen.findByRole("dialog", { name: payProducts.title });
    const row = within(dialog).getByRole<HTMLInputElement>("checkbox", { name: DETAIL.name });
    const amount = () =>
      within(dialog).getByRole<HTMLInputElement>("textbox", { name: `This payment: ${DETAIL.name}` });
    fireEvent.click(row);
    // What the credit leaves, not the balance from before it.
    expect(amount().value).toBe("60.00");
    fireEvent.change(amount(), { target: { value: "15" } });
    await act(async () => {});

    isApplied = true;
    await act(async () => confirm({ ok: true, progression: null }));
    await waitFor(() => expect(server.read).toHaveBeenCalled());
    await act(async () => {});
    expect(row).toBeChecked();
    expect(amount().value).toBe("15");
    expect(within(dialog).queryByText(/Unticked/)).toBeNull();
    expect(dialog).toHaveTextContent(/60\.00/);
    expect(dialog).not.toHaveTextContent(/unassigned/);
  });
});
