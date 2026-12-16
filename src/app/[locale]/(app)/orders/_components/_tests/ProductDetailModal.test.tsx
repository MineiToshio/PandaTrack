import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import orderListing from "@/i18n/locales/en/orderListing.json";
import orders from "@/i18n/locales/en/orders.json";
import type { ProductDetail } from "../../_types/productDetail";
import ProductDetailModal, { type ProductDetailModalProps } from "../ProductDetail/ProductDetailModal";
import ProductDetailProvider, { useProductOptimisticChanges } from "../ProductDetail/ProductDetailProvider";

const addToast = vi.fn();
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ addToast }) }));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }) }));
// The date field is not under test; its popover machinery only adds noise to jsdom.
vi.mock("@/components/core/DatePickerInput", () => ({ default: () => null }));

const getProductDetailAction = vi.fn();
vi.mock("../../_actions/productDetailActions", () => ({
  getProductDetailAction: (...args: unknown[]) => getProductDetailAction(...args),
}));
const cancelOrderAction = vi.fn();
const reactivateOrderAction = vi.fn();
vi.mock("../../_actions/productLifecycleActions", () => ({
  cancelOrderAction: (...args: unknown[]) => cancelOrderAction(...args),
  reactivateOrderAction: (...args: unknown[]) => reactivateOrderAction(...args),
}));
vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({
  createStorePaymentAction: vi.fn(),
  applyProductCreditAction: vi.fn(),
}));

const TODAY = new Date("2026-12-16T00:00:00.000Z");

function buildProduct(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    id: "clproduct000000000000001",
    name: "Kingdom 23",
    quantity: 1,
    productTypeKey: "manga",
    store: { id: "store-1", slug: "kenshin", name: "Kenshin Store", logoUrl: null },
    currencyCode: "PEN",
    lineTotal: 4050,
    unitPrice: 4050,
    paid: 800,
    balance: 3250,
    isEstimated: false,
    purchaseDate: new Date("2026-08-12T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    deliveryState: "NONE",
    delivery: null,
    cancelledAt: null,
    cancellationReason: null,
    cancellationDisposition: null,
    note: null,
    payments: [
      {
        id: "alloc-1",
        paymentDate: new Date("2026-08-15T00:00:00.000Z"),
        amountMinor: 800,
        sourceAmountMinor: 1600,
        shared: true,
        settledOnArrival: false,
      },
    ],
    credits: [],
    ...overrides,
  };
}

function Intl({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common, components, orderListing }}>
      {children}
    </NextIntlClientProvider>
  );
}

function renderModal(overrides: Partial<ProductDetailModalProps> = {}) {
  const props: ProductDetailModalProps = {
    isOpen: true,
    onClose: vi.fn(),
    preview: null,
    product: buildProduct(),
    status: "ready",
    onRetry: vi.fn(),
    locale: "en",
    today: TODAY,
    onEdit: vi.fn(),
    onCancel: vi.fn(),
    onReopen: vi.fn(),
    onPayBalance: vi.fn(),
    ...overrides,
  };
  render(
    <Intl>
      <ProductDetailModal {...props} />
    </Intl>,
  );
  return props;
}

describe("ProductDetailModal", () => {
  it("titles the dialog with the product and shows its figures, status and payments in copy, never keys", () => {
    renderModal();
    const dialog = screen.getByRole("dialog", { name: "Kingdom 23" });
    expect(within(dialog).getByText("Kenshin Store")).toBeInTheDocument();
    expect(within(dialog).getByText("S/ 40.50")).toBeInTheDocument();
    expect(within(dialog).getAllByText("S/ 8.00").length).toBeGreaterThan(0);
    expect(within(dialog).getByText("S/ 32.50")).toBeInTheDocument();
    expect(within(dialog).getByText("Part of a S/ 16.00 payment")).toBeInTheDocument();
    // A missing message renders as its dotted path; none may reach the collector.
    expect(dialog.textContent).not.toMatch(/orders\.products\.|components\.statusChip\./);
  });

  it("asks what to do with the money before cancelling a paid product, then hands the choice up", () => {
    const props = renderModal();
    fireEvent.click(screen.getByRole("button", { name: "Cancel product" }));

    const confirm = screen.getByRole("alertdialog", { name: "Cancel product" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel product" }));
    expect(props.onCancel).not.toHaveBeenCalled();
    expect(within(confirm).getByText("Choose what to do with what you paid.")).toBeInTheDocument();

    fireEvent.click(within(confirm).getByLabelText("Release as store credit"));
    fireEvent.change(within(confirm).getByLabelText("Reason (optional)"), { target: { value: " out of stock " } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel product" }));
    expect(props.onCancel).toHaveBeenCalledWith(props.product, { reason: "out of stock", choice: "credit" });
  });

  it("offers reopen, not cancel, on a cancelled product", () => {
    const product = buildProduct({
      cancelledAt: new Date("2026-09-01T00:00:00.000Z"),
      cancellationDisposition: "CREDIT",
      cancellationReason: "No stock",
    });
    const props = renderModal({ product });
    expect(screen.queryByRole("button", { name: "Cancel product" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reopen" }));
    const dialog = screen.getByRole("dialog", { name: "Reopen product" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reopen" }));
    expect(props.onReopen).toHaveBeenCalledWith(product);
  });

  it("subtracts usable store credit from the balance it records", () => {
    const product = buildProduct({
      credits: [
        { currencyCode: "PEN", paymentDate: new Date("2026-08-20T00:00:00.000Z"), remainderMinor: 1000 },
      ],
    });
    const props = renderModal({ product });
    fireEvent.click(screen.getByRole("button", { name: "I paid the balance" }));
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect(props.onPayBalance).toHaveBeenCalledWith(product, {
      paymentDate: TODAY,
      cashMinor: 2250,
      creditMinor: 1000,
    });
  });
});

describe("ProductDetailProvider", () => {
  it("closes before the cancel lands, removes the row at once, and puts it back with a toast when refused", async () => {
    const product = buildProduct();
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    let settle: (value: { ok: false; error: string }) => void = () => {};
    cancelOrderAction.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const changes: string[] = [];
    function Listener() {
      useProductOptimisticChanges((change) => {
        changes.push(`apply:${change.type}`);
        return () => changes.push(`rollback:${change.type}`);
      });
      return null;
    }

    render(
      <Intl>
        <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
          <Listener />
        </ProductDetailProvider>
      </Intl>,
    );
    await screen.findByRole("dialog", { name: "Kingdom 23" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel product" }));
    const confirm = screen.getByRole("alertdialog");
    fireEvent.click(within(confirm).getByLabelText("Keep as a loss"));
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel product" }));

    // Optimistic Confirmation: gone and applied while the server has not answered yet.
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(changes).toEqual(["apply:remove"]);
    expect(cancelOrderAction).toHaveBeenCalledWith(product.id, null, "lost", 800);

    await act(async () => settle({ ok: false, error: "server_error" }));
    await waitFor(() => expect(changes).toEqual(["apply:remove", "rollback:remove"]));
    expect(addToast).toHaveBeenCalledWith(orders.products.error, { variant: "error" });
    expect(routerRefresh).not.toHaveBeenCalled();
  });
});
