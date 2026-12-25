import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import cashStrip from "@/i18n/locales/en/cashStrip.json";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import orderListing from "@/i18n/locales/en/orderListing.json";
import orders from "@/i18n/locales/en/orders.json";
import stores from "@/i18n/locales/en/stores.json";
import { FabVisibilityProvider } from "@/components/modules/CreateOrderFab/FabVisibilityContext";
import type { PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { applyProductCreditSchema } from "@/lib/orders/payProductsValidation";
import type { ProductDetail } from "../../_types/productDetail";
import ProductDetailModal, { type ProductDetailModalProps } from "../ProductDetail/ProductDetailModal";
import ProductDetailProvider, {
  useOpenProductDetail,
  useProductOptimisticChanges,
  useProvidePaySeed,
} from "../ProductDetail/ProductDetailProvider";
import StoreGroupedView from "../StoreGroupedView";
import StoreViewExpansionScope from "../StoreViewExpansionScope";

const addToast = vi.fn();
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ addToast }) }));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
const routerRefresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: routerRefresh, push: vi.fn() }) }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
const openPayment = vi.fn();
const payment = { isPaymentOpen: false, revision: 0 };
vi.mock("@/components/modules/PayProducts", () => ({ usePayProducts: () => ({ openPayment, ...payment }) }));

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
const saveProductNoteAction = vi.fn();
vi.mock("../../_actions/productNoteActions", () => ({
  saveProductNoteAction: (...args: unknown[]) => saveProductNoteAction(...args),
}));
const applyProductCreditAction = vi.fn();
vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({
  applyProductCreditAction: (...args: unknown[]) => applyProductCreditAction(...args),
}));

const TODAY = new Date("2026-12-16T00:00:00.000Z");

function buildProduct(overrides: Partial<ProductDetail> = {}): ProductDetail {
  return {
    id: "clproduct000000000000001",
    name: "Kingdom 23",
    quantity: 1,
    productTypeKey: "manga",
    store: {
      id: "store-1",
      slug: "kenshin",
      name: "Kenshin Store",
      logoUrl: null,
      status: "APPROVED",
      removalReason: null,
    },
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
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ orders, common, components, orderListing, cashStrip, stores }}
    >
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
    onRegisterPayment: vi.fn(),
    onUseUnassigned: vi.fn(),
    note: { value: "", status: "idle", onChange: vi.fn(), onBlur: vi.fn() },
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

  it("says nothing about the store while it is available", () => {
    renderModal();
    expect(screen.queryByText(stores.orderTombstone.neutral)).toBeNull();
    expect(screen.queryByText(stores.orderTombstone.sanction)).toBeNull();
  });

  it.each([
    ["CLOSED_OR_INACTIVE" as const, stores.orderTombstone.neutral, stores.orderTombstone.sanction],
    ["ABUSE" as const, stores.orderTombstone.sanction, stores.orderTombstone.neutral],
  ])("says the store was removed, keeping its name, for the reason %s", (removalReason, message, other) => {
    renderModal({
      product: buildProduct({ store: { ...buildProduct().store, status: "REJECTED", removalReason } }),
    });
    const dialog = screen.getByRole("dialog", { name: "Kingdom 23" });
    expect(within(dialog).getByText("Kenshin Store")).toBeInTheDocument();
    expect(within(dialog).getByText(message)).toBeInTheDocument();
    expect(within(dialog).queryByText(other)).toBeNull();
  });

  const gift = { lineTotal: 0, unitPrice: 0, paid: 0, balance: 0, payments: [] };

  it("reads a gift as settled, the way the list does", () => {
    renderModal({ product: buildProduct(gift) });
    expect(screen.getByText("Settled")).toBeInTheDocument();
    // The status chip and the label of the paid figure.
    expect(screen.getAllByText("Paid")).toHaveLength(2);
  });

  it.each([
    ["a cancelled gift", { cancelledAt: new Date("2026-09-01T00:00:00.000Z") }],
    ["a historical product whose price is unknown", { unitPrice: null, isEstimated: true }],
  ])("does not read %s as settled", (_case, overrides) => {
    renderModal({ product: buildProduct({ ...gift, ...overrides }) });
    expect(screen.queryByText("Settled")).toBeNull();
    // Only the label of the paid figure is left, without the status chip.
    expect(screen.getAllByText("Paid")).toHaveLength(1);
  });

  it("calls what is missing on a received product not recorded, not remaining", () => {
    renderModal({ product: buildProduct({ deliveryState: "DELIVERED" }) });
    const dialog = screen.getByRole("dialog", { name: "Kingdom 23" });
    expect(within(dialog).getByText("Not recorded")).toBeInTheDocument();
    expect(within(dialog).queryByText("Remaining")).toBeNull();
    expect(within(dialog).getByRole("progressbar").getAttribute("aria-valuetext")).toContain(
      "with no payment recorded",
    );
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

  const credit = (remainderMinor: number, day = "2026-08-20") => ({
    currencyCode: "PEN",
    paymentDate: new Date(`${day}T00:00:00.000Z`),
    remainderMinor,
  });

  it("hands the payment over without asking anything, whatever money the store holds", () => {
    const product = buildProduct({ credits: [credit(1000)] });
    const props = renderModal({ product });
    fireEvent.click(screen.getByRole("button", { name: "Pay" }));
    expect(props.onRegisterPayment).toHaveBeenCalledExactlyOnceWith(product);
    expect(props.onUseUnassigned).not.toHaveBeenCalled();
  });

  it.each([
    ["part of the balance", [credit(1000)], 1000, "S/ 10.00", /S\/ 22\.50 will be left to pay/],
    ["the whole balance and no more", [credit(3000), credit(9000)], 3250, "S/ 32.50", /It will be fully paid/],
  ])(
    "offers unassigned money for %s, with a short confirmation and no fields",
    (_case, credits, minor, label, says) => {
      const product = buildProduct({ credits });
      const props = renderModal({ product });
      fireEvent.click(screen.getByRole("button", { name: `Use ${label} unassigned` }));
      const dialog = screen.getByRole("dialog", { name: `Use ${label} unassigned` });
      expect(within(dialog).getByText(says)).toBeInTheDocument();
      expect(within(dialog).queryByRole("textbox")).toBeNull();
      fireEvent.click(within(dialog).getByRole("button", { name: `Use ${label}` }));
      expect(props.onUseUnassigned).toHaveBeenCalledExactlyOnceWith(product, minor);
    },
  );

  it.each([
    ["the store holds none", {}],
    ["it was paid before the purchase", { credits: [credit(1000, "2026-08-11")] }],
    ["it is in another currency", { credits: [{ ...credit(1000), currencyCode: "USD" }] }],
    ["the product is already paid", { balance: 0, paid: 4050, credits: [credit(1000)] }],
  ])("does not mention unassigned money when %s", (_case, overrides) => {
    renderModal({ product: buildProduct(overrides) });
    expect(screen.queryByRole("button", { name: /unassigned/ })).toBeNull();
  });

  it("leaves the delivery section out entirely while the product is in no delivery", () => {
    renderModal({ product: buildProduct({ delivery: null }) });
    const dialog = screen.getByRole("dialog", { name: "Kingdom 23" });
    // Positive control: the sibling sections render, so the absence below is not an empty body.
    expect(within(dialog).getByRole("heading", { name: orders.products.detail.paymentsTitle })).toBeInTheDocument();
    expect(within(dialog).queryByRole("heading", { name: orders.products.detail.deliveryTitle })).toBeNull();
    expect(within(dialog).queryByText("Not part of a delivery yet.")).toBeNull();
    expect(within(dialog).queryByRole("link", { name: orders.products.viewDelivery })).toBeNull();
  });

  it("shows the delivery section with its status and link once the product belongs to a delivery", () => {
    const product = buildProduct({
      deliveryState: "IN_TRANSIT",
      delivery: {
        id: "cldelivery00000000000001",
        status: "IN_TRANSIT",
        deliveryDate: new Date("2026-12-01T00:00:00.000Z"),
        receivedDate: null,
        expectedArrivalFrom: null,
        expectedArrivalTo: null,
      },
    });
    renderModal({ product });
    const dialog = screen.getByRole("dialog", { name: "Kingdom 23" });
    const heading = within(dialog).getByRole("heading", { name: orders.products.detail.deliveryTitle });
    const section = heading.closest("section") as HTMLElement;
    expect(within(section).getByText("In transit since Dec 1, 2026")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: orders.products.viewDelivery })).toHaveAttribute(
      "href",
      "/en/deliveries/cldelivery00000000000001",
    );
  });

  it("renders the coordinator's note as a labelled field and hands every keystroke and blur up", () => {
    const note = { value: "Signed copy", status: "idle" as const, onChange: vi.fn(), onBlur: vi.fn() };
    renderModal({ note });
    const field = screen.getByRole("textbox", { name: orders.products.detail.noteTitle });
    expect(field).toHaveValue("Signed copy");
    expect(field).toHaveAttribute("maxlength", "2000");
    fireEvent.change(field, { target: { value: "Signed copy, with obi" } });
    expect(note.onChange).toHaveBeenCalledWith("Signed copy, with obi");
    fireEvent.blur(field);
    expect(note.onBlur).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(orders.products.detail.noteSaved)).toBeNull();
  });

  it("names the save state under the note", () => {
    renderModal({ note: { value: "x", status: "saved", onChange: vi.fn(), onBlur: vi.fn() } });
    expect(screen.getByText(orders.products.detail.noteSaved)).toBeInTheDocument();
  });
});

describe("ProductDetailProvider", () => {
  beforeEach(() => {
    saveProductNoteAction.mockReset();
  });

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

  const tree = (product: ProductDetail) => (
    <Intl>
      <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
        {null}
      </ProductDetailProvider>
    </Intl>
  );

  it("sends the unassigned money in exactly the shape the server accepts", async () => {
    const product = buildProduct({
      store: { ...buildProduct().store, id: "clstore000000000000000001" },
      credits: [{ currencyCode: "PEN", paymentDate: new Date("2026-08-20T00:00:00.000Z"), remainderMinor: 1000 }],
    });
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    applyProductCreditAction.mockResolvedValue({ ok: true, progression: null });
    render(tree(product));
    fireEvent.click(await screen.findByRole("button", { name: "Use S/ 10.00 unassigned" }));
    fireEvent.click(screen.getByRole("button", { name: "Use S/ 10.00" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    const sent = applyProductCreditAction.mock.calls[0][0];
    // The real schema refuses any field it does not know.
    expect(applyProductCreditSchema.parse(sent)).toEqual({
      storeId: product.store.id,
      productId: product.id,
      currencyCode: "PEN",
      amount: 1000,
    });
    await waitFor(() =>
      expect(addToast).toHaveBeenCalledWith("You used S/ 10.00 of unassigned money.", { variant: "success" }),
    );
    expect(routerRefresh).toHaveBeenCalled();
  });

  it("starts over when the same product is opened again after using part of the money", async () => {
    const product = buildProduct({
      credits: [{ currencyCode: "PEN", paymentDate: new Date("2026-08-20T00:00:00.000Z"), remainderMinor: 1000 }],
    });
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    applyProductCreditAction.mockResolvedValue({ ok: true, progression: null });
    function OpenAgain() {
      const openProduct = useOpenProductDetail();
      return <button onClick={() => openProduct?.({ id: product.id, name: product.name })}>open again</button>;
    }
    render(
      <Intl>
        <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
          <OpenAgain />
        </ProductDetailProvider>
      </Intl>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Use S/ 10.00 unassigned" }));
    fireEvent.click(screen.getByRole("button", { name: "Use S/ 10.00" }));
    getProductDetailAction.mockResolvedValue({
      ok: true,
      product: { ...product, paid: 1800, balance: 2250, credits: [] },
    });
    fireEvent.click(screen.getByRole("button", { name: "open again" }));
    expect(await screen.findByRole("button", { name: "Pay" })).toBeInTheDocument();
    expect(screen.queryByText(/S\/ 0\.00/)).toBeNull();
  });

  it("closes and hands the product to the payment screen", async () => {
    const product = buildProduct();
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    render(tree(product));
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(openPayment).toHaveBeenCalledExactlyOnceWith({
      storeId: "store-1",
      storeName: "Kenshin Store",
      source: "product",
      products: [{ id: product.id, name: "Kingdom 23" }],
    });
  });

  it("hands over what the list behind knows of the store, while that list is there", async () => {
    const product = buildProduct();
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    const readPaySeed = vi.fn(() => null);
    function List() {
      useProvidePaySeed(readPaySeed);
      const openProduct = useOpenProductDetail();
      return <button onClick={() => openProduct?.({ id: product.id, name: product.name })}>open again</button>;
    }
    function Reopen() {
      const openProduct = useOpenProductDetail();
      return <button onClick={() => openProduct?.({ id: product.id, name: product.name })}>open again</button>;
    }
    const view = (child: ReactNode) => (
      <Intl>
        <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
          {child}
        </ProductDetailProvider>
      </Intl>
    );
    const { rerender } = render(view(<List />));
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }));
    expect(readPaySeed).toHaveBeenCalledExactlyOnceWith(product);
    expect(openPayment.mock.calls.at(-1)?.[0]).toHaveProperty("seed", null);

    rerender(view(<Reopen />));
    fireEvent.click(screen.getByRole("button", { name: "open again" }));
    fireEvent.click(await screen.findByRole("button", { name: "Pay" }));
    expect(readPaySeed).toHaveBeenCalledOnce();
    expect(openPayment.mock.calls.at(-1)?.[0].seed).toBeUndefined();
  });

  it("opens the payment with the balance the product was just read with, not the older one of the list", async () => {
    const product = buildProduct({ lineTotal: 5000, unitPrice: 5000, paid: 1500, balance: 3500 });
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    const group: PendingProductsByStoreGroup = {
      store: { ...product.store, sellerType: "RETAILER", status: "APPROVED" },
      openOrdersCount: 1,
      pendingProducts: [],
      debts: [{ currencyCode: "PEN", debtMinor: 5000, openOrderDebtMinor: 5000, unrecordedPaymentsMinor: 0 }],
      undetailedByOrder: [],
    };
    const now = new Date();
    const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    render(
      <Intl>
        <FabVisibilityProvider>
          <StoreViewExpansionScope chips={null}>
            <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
              <StoreGroupedView
                groups={[group]}
                locale="en"
                returnTo="/en/orders"
                storeSort="arrival-asc"
                today={today}
                timeZone={null}
              />
            </ProductDetailProvider>
          </StoreViewExpansionScope>
        </FabVisibilityProvider>
      </Intl>,
    );
    fireEvent.click(
      within(await screen.findByRole("dialog", { name: "Kingdom 23" })).getByRole("button", { name: "Pay" }),
    );
    expect(openPayment.mock.calls.at(-1)?.[0].seed).toMatchObject({
      products: [{ id: product.id, paidMinor: 1500, balanceMinor: 3500, canEditPrice: false }],
      areFiguresKnown: false,
    });
  });

  it("shows new figures after a payment, and closes when the payment screen opens by itself", async () => {
    const product = buildProduct();
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    const { rerender } = render(tree(product));
    await screen.findByRole("dialog", { name: "Kingdom 23" });

    getProductDetailAction.mockResolvedValue({ ok: true, product: { ...product, paid: 4050, balance: 0 } });
    payment.revision = 1;
    rerender(tree(product));
    await screen.findByText("Settled");

    payment.isPaymentOpen = true;
    rerender(tree(product));
    expect(screen.queryByRole("dialog")).toBeNull();
    payment.isPaymentOpen = false;
    rerender(tree(product));
    expect(screen.queryByRole("dialog")).toBeNull();
    payment.revision = 0;
  });

  async function openNoteField(note: string | null) {
    const product = buildProduct({ note });
    getProductDetailAction.mockResolvedValue({ ok: true, product });
    render(
      <Intl>
        <ProductDetailProvider initialProductId={product.id} locale="en" today={TODAY}>
          {null}
        </ProductDetailProvider>
      </Intl>,
    );
    await screen.findByRole("dialog", { name: "Kingdom 23" });
    return { product, field: screen.getByRole("textbox", { name: orders.products.detail.noteTitle }) };
  }

  it("saves the note through the action while the modal stays open, and keeps it across a mode switch", async () => {
    addToast.mockClear();
    saveProductNoteAction.mockResolvedValue({ ok: true, note: "Pre-order bonus", updatedAt: new Date() });
    const { product, field } = await openNoteField(null);

    fireEvent.change(field, { target: { value: "Pre-order bonus" } });
    fireEvent.blur(field);

    expect(saveProductNoteAction).toHaveBeenCalledWith(product.id, "Pre-order bonus");
    await screen.findByText(orders.products.detail.noteSaved);
    expect(screen.getByRole("dialog", { name: "Kingdom 23" })).toBeInTheDocument();
    expect(addToast).not.toHaveBeenCalled();

    // The cancel confirmation unmounts the body; back must show the saved note, not the loaded one.
    fireEvent.click(screen.getByRole("button", { name: "Cancel product" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: orders.products.detail.noteTitle })).toHaveValue("Pre-order bonus");
  });

  it("puts the stored note back and explains it in a toast when the save is refused", async () => {
    addToast.mockClear();
    let settle: (value: { ok: false; error: string }) => void = () => {};
    saveProductNoteAction.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const { product, field } = await openNoteField("Signed copy");

    fireEvent.change(field, { target: { value: "" } });
    fireEvent.blur(field);
    expect(saveProductNoteAction).toHaveBeenCalledWith(product.id, null);
    // Optimistic: the cleared text stays on screen while the server has not answered.
    expect(field).toHaveValue("");

    await act(async () => settle({ ok: false, error: "server_error" }));
    await waitFor(() => expect(field).toHaveValue("Signed copy"));
    expect(addToast).toHaveBeenCalledWith(orders.products.detail.noteSaveError, { variant: "error" });

    fireEvent.click(screen.getByRole("button", { name: "Cancel product" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Back" }));
    expect(screen.getByRole("textbox", { name: orders.products.detail.noteTitle })).toHaveValue("Signed copy");
  });

  it("treats a transport failure like a refusal", async () => {
    addToast.mockClear();
    saveProductNoteAction.mockRejectedValue(new Error("network"));
    const { field } = await openNoteField(null);

    fireEvent.change(field, { target: { value: "Gift" } });
    fireEvent.blur(field);

    await waitFor(() => expect(field).toHaveValue(""));
    expect(addToast).toHaveBeenCalledWith(orders.products.detail.noteSaveError, { variant: "error" });
  });

  it("keeps the field and the coordinator in step when a refusal lands after a mode switch", async () => {
    addToast.mockClear();
    let settle: (value: { ok: boolean }) => void = () => {};
    saveProductNoteAction.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
    const { product, field } = await openNoteField("Signed copy");

    fireEvent.change(field, { target: { value: "Obi included" } });
    fireEvent.blur(field);
    // Switch to the cancel confirmation and back while the save is still out.
    fireEvent.click(screen.getByRole("button", { name: "Cancel product" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Back" }));
    const remounted = screen.getByRole("textbox", { name: orders.products.detail.noteTitle });
    expect(remounted).toHaveValue("Obi included");

    await act(async () => settle({ ok: false }));
    await waitFor(() => expect(remounted).toHaveValue("Signed copy"));

    // The field now agrees with what is stored, so typing the same text again is a real save.
    saveProductNoteAction.mockResolvedValueOnce({ ok: true, note: "Obi included", updatedAt: new Date() });
    fireEvent.change(remounted, { target: { value: "Obi included" } });
    fireEvent.blur(remounted);
    expect(saveProductNoteAction).toHaveBeenLastCalledWith(product.id, "Obi included");
    expect(saveProductNoteAction).toHaveBeenCalledTimes(2);
  });

  it("still stores the newest note when it is typed back to the original and the modal closes mid-save", async () => {
    let settleFirst: (value: { ok: boolean }) => void = () => {};
    saveProductNoteAction
      .mockImplementationOnce(() => new Promise((resolve) => (settleFirst = resolve)))
      .mockResolvedValueOnce({ ok: true, note: "Signed copy", updatedAt: new Date() });
    const { product, field } = await openNoteField("Signed copy");

    fireEvent.change(field, { target: { value: "Unsigned" } });
    fireEvent.blur(field);
    fireEvent.change(field, { target: { value: "Signed copy" } });
    fireEvent.keyDown(document, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(saveProductNoteAction).toHaveBeenCalledTimes(1);

    await act(async () => settleFirst({ ok: true }));
    await waitFor(() => expect(saveProductNoteAction).toHaveBeenCalledTimes(2));
    expect(saveProductNoteAction).toHaveBeenLastCalledWith(product.id, "Signed copy");
  });

  it("sends a note still waiting on its typing pause the moment the modal closes", async () => {
    saveProductNoteAction.mockResolvedValue({ ok: true, note: "Gift", updatedAt: new Date() });
    const { product, field } = await openNoteField(null);

    fireEvent.change(field, { target: { value: "Gift" } });
    expect(saveProductNoteAction).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(saveProductNoteAction).toHaveBeenCalledWith(product.id, "Gift");
  });
});
