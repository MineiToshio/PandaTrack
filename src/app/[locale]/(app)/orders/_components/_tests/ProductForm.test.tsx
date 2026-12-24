import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import orders from "@/i18n/locales/en/orders.json";
import common from "@/i18n/locales/en/common.json";
import { writeManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { allocation, product, transaction } from "@/lib/data/orders/_tests/productFixtures";
import { projectProduct } from "@/lib/data/orders/productQueries";
import { createOrderAction, editOrderAction } from "../../_actions/orderActions";
import stores from "@/i18n/locales/en/stores.json";
import imageIntake from "@/i18n/locales/en/imageIntake.json";
import components from "@/i18n/locales/en/components.json";
import productBreakdown from "@/i18n/locales/en/productBreakdown.json";
import storeProductTypes from "@/i18n/locales/en/storeProductTypes.json";
import { saveOrderFromDraftAction } from "../../_actions/imageIntakeSaveAction";
import IntakeReviewScreen from "../../new/image/_components/IntakeReviewScreen";
import ProductForm from "../share/ProductForm";
const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: vi.fn(), shutdown: vi.fn() }),
}));
vi.mock("next/server", () => ({ after: vi.fn() }));

let tx: ReturnType<typeof transaction>;
beforeEach(() => {
  replaceMock.mockClear();
  db.$transaction.mockClear();
  tx = transaction();
  db.$transaction.mockImplementation(async (fn) => fn(tx));
});

const replaceMock = vi.hoisted(() => vi.fn());
const addToastMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: replaceMock }) }));
vi.mock("@/contexts/ToastContext", () => ({
  useToast: () => ({ addToast: addToastMock, removeToast: vi.fn() }),
}));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
vi.mock("../../_actions/imageIntakeStoreActions", () => ({ createStoreFromIntakeAction: vi.fn() }));
vi.mock("@/components/modules/StoreCombobox", () => ({ StoreCombobox: () => null }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
vi.mock("@/lib/fx/exchangeRates", () => ({ fetchTodayRate: vi.fn(async () => ({ ok: false })) }));
const VALID_CUID = "clxxxxxxxxxxxxxxxxxxxxxx0";

function buildDraft(overrides: Partial<ImageIntakeDraft> = {}): ImageIntakeDraft {
  return {
    store: {
      matchedStoreId: VALID_CUID,
      name: { value: "Pop Dealer", source: "read" },
      phone: { value: null, source: null },
      candidates: [],
    },
    currency: { value: "PEN", source: "read" },
    orderDate: { value: "2026-07-20", source: "read" },
    totalCost: { value: 18000, source: "read" },
    groups: [
      {
        sourcePhrase: "el pack chase de Gojo",
        reason: "split",
        doubtful: false,
        priceSplit: "explicit-unit",
        products: [
          { name: "Gojo", unitPrice: 10000, suggestedProductTypeKey: null, referenceUrl: null },
          { name: "Gojo (chase)", unitPrice: 10000, suggestedProductTypeKey: null, referenceUrl: null },
        ],
      },
    ],
    payments: [],
    delivery: null,
    warnings: [],
    ...overrides,
  };
}

function photoPayment(amount: number, date = "2026-07-21"): ImageIntakeDraft["payments"][number] {
  return { amount: { value: amount, source: "read" }, paidAt: { value: date, source: "read" } };
}

function renderPhoto(draft = buildDraft()) {
  writeManualPrefillStash("u", draft, VALID_CUID);
  return renderManualForm(vi.fn(createOrderAction));
}

function save() {
  fireEvent.click(screen.getAllByRole("button", { name: orders.products.save })[0]);
}

function change(label: RegExp, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

async function savedProducts() {
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders?view=pending"));
  expect(tx.purchasedProduct.createMany).toHaveBeenCalledOnce();
  return tx.purchasedProduct.createMany.mock.calls[0][0].data;
}

it("stores the recognized PEN 180 total without changing the two PEN 100 prices", async () => {
  const action = renderPhoto();
  save();
  expect(Number(action.mock.calls[0][1].get("totalCost"))).toBe(180);
  expect(await savedProducts()).toMatchObject([
    { unitPrice: 10000, lineTotal: 9000 },
    { unitPrice: 10000, lineTotal: 9000 },
  ]);
  expect(tx.storePayment.create).not.toHaveBeenCalled();
});

it("stores one dated photo deposit and replays the receipt on retry", async () => {
  const action = renderPhoto(buildDraft({ payments: [photoPayment(5000)] }));
  expect(screen.getByLabelText(/Amount/)).toHaveValue("50.00");
  expect(screen.getByLabelText(orders.products.paymentDate)).toHaveTextContent("Jul 21, 2026");
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 5000,
    currencyCode: "PEN",
    paymentDate: new Date("2026-07-21"),
  });
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { amountMinor: 2500 },
    { amountMinor: 2500 },
  ]);
  const receipt = tx.imageIntakeUsage.update.mock.calls[0][0].data.productConfirmation;
  tx.$queryRaw.mockResolvedValue([{ status: "SUCCEEDED", productConfirmation: receipt }]);
  expect(await createOrderAction(null, action.mock.calls[0][1])).toMatchObject({
    success: true,
    paymentIds: receipt.paymentIds,
  });
  expect(tx.storePayment.create).toHaveBeenCalledOnce();
  expect(tx.purchasedProduct.createMany).toHaveBeenCalledOnce();
});

it("keeps the odd cent in position order", async () => {
  const draft = buildDraft({ totalCost: { value: 10000, source: "read" } });
  draft.groups[0].products.push({ ...draft.groups[0].products[0], name: "Third" });
  renderPhoto(draft);
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 3334 }, { lineTotal: 3333 }, { lineTotal: 3333 }]);
});

it("uses corrected total, quantities and deposit for both preview and write", async () => {
  renderPhoto(buildDraft({ payments: [photoPayment(5000)] }));
  fireEvent.change(screen.getAllByLabelText("Qty.")[0], { target: { value: "2" } });
  change(/^Total /, "150");
  change(/^Amount /, "60");
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  expect(screen.getByLabelText("Deposit amount for Gojo")).toHaveValue("40.00");
  change(/Deposit amount for Gojo$/, "0");
  change(/Deposit amount for Gojo \(chase\)/, "60");
  save();
  expect(tx.purchasedProduct.createMany).not.toHaveBeenCalled();
  expect(screen.getByText(orders.validation.initialPaymentSplitLineOver)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  save();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  expect(await savedProducts()).toMatchObject([{ quantity: 2, lineTotal: 10000 }, { lineTotal: 5000 }]);
  expect(tx.storePayment.create.mock.calls[0][0].data.amount).toBe(6000);
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { amountMinor: 4000 },
    { amountMinor: 2000 },
  ]);
});

it("explains the combined deposit and uses the latest payment day", async () => {
  renderPhoto(buildDraft({ payments: [photoPayment(2000, "2026-07-23"), photoPayment(3000)] }));
  expect(screen.getByText(/2 payments/)).toBeInTheDocument();
  expect(screen.getByLabelText(/Amount/)).toHaveValue("50.00");
  save();
  await savedProducts();
  expect(tx.storePayment.create).toHaveBeenCalledOnce();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 5000,
    paymentDate: new Date("2026-07-23"),
  });
});

function renderEdit({
  price = 7000,
  quantity = 1,
  paid = 0,
  total = price * quantity,
}: { price?: number; quantity?: number; paid?: number; total?: number } = {}) {
  const payment = allocation("cash", paid);
  payment.purchasedProductId = VALID_CUID;
  payment.payment.storeId = VALID_CUID;
  const row = product({
    id: VALID_CUID,
    storeId: VALID_CUID,
    quantity,
    unitPrice: price,
    lineTotal: total,
    isEstimated: true,
    paymentAllocations: paid ? [payment] : [],
  });
  tx.purchasedProduct.findMany.mockResolvedValue([row]);
  renderManualForm(vi.fn(editOrderAction.bind(null, VALID_CUID)), { ...projectProduct(row), exchangeRate: null });
  return row;
}

it.each([
  [7000, 1, 0, 1, 7500, 7500],
  [7000, 1, 3000, 1, 7500, 4500],
  [7000, 1, 7000, 1, 7500, 500],
  [7000, 2, 0, 2, 15000, 15000],
  [7500, 2, 0, 3, 22500, 22500],
])(
  "updates cost and balance from %i x %i with %i paid to quantity %i",
  async (price, quantity, paid, next, lineTotal, balance) => {
    const row = renderEdit({ price, quantity, paid });
    if (next === quantity) change(/^Unit price/, "75");
    else change(/^Quantity/, String(next));
    expect(screen.getByLabelText(/^Total /)).toHaveValue((lineTotal / 100).toFixed(2));
    save();
    await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
    expect(tx.purchasedProduct.update).toHaveBeenCalledOnce();
    const saved = projectProduct({ ...row, ...tx.purchasedProduct.update.mock.calls[0][0].data });
    expect(saved).toMatchObject({ unitPrice: 7500, quantity: next, lineTotal, paid, balance });
  },
);

it.each([true, false])("confirms a retained total (original discount: %s)", async (discount) => {
  renderEdit({ total: discount ? 6500 : 7000 });
  if (!discount) change(/^Total /, "65");
  change(/^Unit price/, "75");
  change(/^Quantity/, "2");
  save();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
  expect(tx.purchasedProduct.update).toHaveBeenCalledOnce();
  expect(tx.purchasedProduct.update.mock.calls[0][0].data).toMatchObject({
    lineTotal: 6500,
    unitPrice: 7500,
    quantity: 2,
  });
});

it("renames a discounted product without prompting or confirming its estimate", async () => {
  renderEdit({ total: 6500 });
  change(/^Name/, "New name");
  save();
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
  expect(tx.purchasedProduct.update).toHaveBeenCalledOnce();
  expect(tx.purchasedProduct.update.mock.calls[0][0].data).toMatchObject({
    name: "New name",
    lineTotal: 6500,
    isEstimated: true,
  });
});

it("blocks a calculated total below the paid amount", () => {
  renderEdit({ paid: 7000 });
  change(/^Unit price/, "60");
  save();
  expect(screen.getByText(/lower than payments/)).toBeInTheDocument();
  expect(db.$transaction).not.toHaveBeenCalled();
});

function renderManualForm(
  action = vi.fn(createOrderAction),
  editProduct?: React.ComponentProps<typeof ProductForm>["product"],
) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common, components }}>
      <ProductForm
        action={action}
        product={editProduct}
        userId="u"
        today={new Date("2026-08-01")}
        returnTo="/en/orders"
        initialStoreId={VALID_CUID}
        stores={[{ id: VALID_CUID, name: "Pop Dealer" }]}
        productTypes={[]}
        baseCurrencyCode="PEN"
      />
    </NextIntlClientProvider>,
  );
  return action;
}

it("saves the typed products and the deposit paid at purchase in one submit", async () => {
  const action = renderManualForm();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.change(screen.getByLabelText("Unit price"), { target: { value: "40.50" } });
  fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
  fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "10" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

  expect(await savedProducts()).toMatchObject([{ lineTotal: 4050 }]);
  expect(tx.storePayment.create.mock.calls[0][0].data.amount).toBe(1000);
  const data = action.mock.calls[0][1] as FormData;
  expect(data.get("storeId")).toBe(VALID_CUID);
  expect(Number(data.get("totalCost"))).toBe(40.5);
  expect(Number(data.get("initialPaymentAmount"))).toBe(10);
  expect(JSON.parse(String(data.get("items")))).toEqual([
    expect.objectContaining({ name: "Kingdom 23", quantity: 1, unitPrice: "40.50", position: 1 }),
  ]);
});

it("explains a deposit that covers the whole total beside its field instead of submitting", () => {
  const action = renderManualForm();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.change(screen.getByLabelText("Unit price"), { target: { value: "40" } });
  fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
  fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "40" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(orders.validation.initialPaymentExceedsTotal)).toBeInTheDocument();
  // Every label on the screen is copy: a missing message would render its dotted path.
  expect(document.body.textContent).not.toMatch(/orders\.(products|validation|form)\./);
});

function fillTwoProductsWithDeposit(deposit: string) {
  const action = renderManualForm();
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  const names = screen.getAllByLabelText("Name");
  const prices = screen.getAllByLabelText("Unit price");
  fireEvent.change(names[0], { target: { value: "Kingdom 23" } });
  fireEvent.change(prices[0], { target: { value: "100" } });
  fireEvent.change(names[1], { target: { value: "Gojo figure" } });
  fireEvent.change(prices[1], { target: { value: "50" } });
  fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
  fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: deposit } });
  return action;
}

it("previews the automatic split of a deposit and leaves it to the server when untouched", async () => {
  const action = fillTwoProductsWithDeposit("60");
  const split = document.querySelector("[data-initial-payment-split]")!;
  expect(split.getAttribute("data-initial-payment-split")).toBe("automatic");
  const amounts = [...split.querySelectorAll("[data-split-line]")].map((line) => line.textContent);
  expect(amounts[0]).toMatch(/40\.00/);
  expect(amounts[1]).toMatch(/20\.00/);

  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
  const products = await savedProducts();
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { purchasedProductId: products[0].id, amountMinor: 4000 },
    { purchasedProductId: products[1].id, amountMinor: 2000 },
  ]);
  const data = action.mock.calls[0][1] as FormData;
  expect(Number(data.get("initialPaymentAmount"))).toBe(60);
  expect(data.get("initialPaymentLines")).toBeNull();
});

it("sends the collector's manual split of the deposit, product by product", async () => {
  const action = fillTwoProductsWithDeposit("60");
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  // Manual mode starts from the automatic proposal.
  expect(screen.getByLabelText("Deposit amount for Kingdom 23")).toHaveValue("40.00");
  fireEvent.change(screen.getByLabelText("Deposit amount for Kingdom 23"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Deposit amount for Gojo figure"), { target: { value: "50" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

  const products = await savedProducts();
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { purchasedProductId: products[0].id, amountMinor: 1000 },
    { purchasedProductId: products[1].id, amountMinor: 5000 },
  ]);
  const data = action.mock.calls[0][1] as FormData;
  expect(JSON.parse(String(data.get("initialPaymentLines")))).toEqual([
    { position: 1, amountMinor: 1000 },
    { position: 2, amountMinor: 5000 },
  ]);
});

it("tracks what is left to split and refuses a manual split that does not add up", () => {
  const action = fillTwoProductsWithDeposit("60");
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  fireEvent.change(screen.getByLabelText("Deposit amount for Kingdom 23"), { target: { value: "10" } });
  expect(screen.getByText(orders.products.form.splitRemainingLabel)).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(/The breakdown has to add up to the whole deposit/)).toBeInTheDocument();
});

it("refuses a manual line above its product's price", () => {
  const action = fillTwoProductsWithDeposit("60");
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  fireEvent.change(screen.getByLabelText("Deposit amount for Kingdom 23"), { target: { value: "0" } });
  fireEvent.change(screen.getByLabelText("Deposit amount for Gojo figure"), { target: { value: "60" } });
  expect(screen.getByText(/More than this product's price/)).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(orders.validation.initialPaymentSplitLineOver)).toBeInTheDocument();
});

it("lands a new purchase on the whole Orders list, not one narrowed to its store", async () => {
  const action = renderManualForm();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.change(screen.getByLabelText("Unit price"), { target: { value: "40" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders?view=pending"));
  expect(action).toHaveBeenCalledTimes(1);
  expect(addToastMock).toHaveBeenCalledWith("Product added.", { variant: "success" });
});

it("allows cancelling a total-only mismatch without writing", () => {
  renderEdit();
  change(/^Total /, "80");
  save();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.goBack }));
  expect(db.$transaction).not.toHaveBeenCalled();
  expect(screen.getByLabelText(/^Total /)).toHaveValue("80");
});

it("uses the purchase day when the photo deposit has no date and allows full coverage", async () => {
  renderPhoto(buildDraft({ payments: [{ ...photoPayment(18000), paidAt: { value: null, source: null } }] }));
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 18000,
    paymentDate: new Date("2026-07-20"),
  });
});

it("commits a comma price and the actual balance after a deposit", async () => {
  const row = renderEdit({ paid: 3000 });
  change(/^Unit price/, "75,50");
  save();
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
  expect(projectProduct({ ...row, ...tx.purchasedProduct.update.mock.calls[0][0].data })).toMatchObject({
    unitPrice: 7550,
    lineTotal: 7550,
    balance: 4550,
  });
});

function removeFirst() {
  fireEvent.click(screen.getAllByRole("button", { name: "Delete product 1" })[0]);
}

it("keeps a matching photo total live across price, quantity, addition and deletion", async () => {
  renderPhoto(buildDraft({ totalCost: { value: 20000, source: "read" } }));
  const total = screen.getByLabelText(/^Total /);
  fireEvent.change(screen.getAllByLabelText("Unit price")[0], { target: { value: "75,50" } });
  expect(total).toHaveValue("175.50");
  fireEvent.change(screen.getAllByLabelText("Qty.")[0], { target: { value: "2" } });
  expect(total).toHaveValue("251.00");
  removeFirst();
  expect(total).toHaveValue("100.00");
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  fireEvent.change(screen.getAllByLabelText("Name")[1], { target: { value: "Second" } });
  fireEvent.change(screen.getAllByLabelText("Unit price")[1], { target: { value: "20" } });
  expect(total).toHaveValue("120.00");
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 10000 }, { lineTotal: 2000 }]);
});

it.each([false, true])("confirms a retained photo total after removal, typed: %s", async (typed) => {
  renderPhoto(buildDraft({ totalCost: { value: typed ? 20000 : 18000, source: "read" } }));
  if (typed) change(/^Total /, "180,50");
  removeFirst();
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  expect(await savedProducts()).toMatchObject([{ lineTotal: typed ? 18050 : 18000 }]);
});

it("requires a decision on a manual deposit after removing one of its products", () => {
  renderPhoto(buildDraft({ payments: [photoPayment(5000)] }));
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  change(/Deposit amount for Gojo$/, "50");
  change(/Deposit amount for Gojo \(chase\)/, "0");
  removeFirst();
  save();
  expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("keeps a manual deposit when the price it was split over is cleared but the total still covers it", async () => {
  renderPhoto(buildDraft({ payments: [photoPayment(5000)] }));
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  change(/Deposit amount for Gojo$/, "50");
  change(/Deposit amount for Gojo \(chase\)/, "0");
  editPrice(0, "");
  save();
  const products = await savedProducts();
  expect(products).toMatchObject([
    { unitPrice: null, lineTotal: 8000, isEstimated: true },
    { unitPrice: 10000, lineTotal: 10000 },
  ]);
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { purchasedProductId: products[0].id, amountMinor: 5000 },
  ]);
});

it("commits the rate and product split reviewed before switching to manual", async () => {
  const draft = buildDraft({ payments: [photoPayment(5000)], currency: { value: "USD", source: "read" } });
  writeManualPrefillStash("u", draft, VALID_CUID, {
    exchangeRate: 3.75,
    breakdown: [{ paymentIndex: 0, lines: [{ position: 1, amountMinor: 5000 }] }],
  });
  renderManualForm();
  expect(screen.getByLabelText(/Exchange rate/)).toHaveValue("3.75");
  expect(screen.getByLabelText(/Deposit amount for Gojo$/)).toHaveValue("50.00");
  save();
  const products = await savedProducts();
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { purchasedProductId: products[0].id, amountMinor: 5000 },
  ]);
  expect(Number(tx.storePayment.create.mock.calls[0][0].data.exchangeRate)).toBe(3.75);
});

it("does not round a fractional JPY photo total or advance", () => {
  renderPhoto(
    buildDraft({
      currency: { value: "JPY", source: "read" },
      totalCost: { value: 18050, source: "read" },
      payments: [photoPayment(5050)],
    }),
  );
  expect(screen.getByLabelText(/^Total /)).toHaveValue("180.50");
  expect(screen.getByLabelText(/^Amount /)).toHaveValue("50.50");
  save();
  expect(screen.getAllByRole("alert")).toHaveLength(2);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("announces combined payments and links the note to the amount", () => {
  renderPhoto(buildDraft({ payments: [photoPayment(1000), photoPayment(2000)] }));
  const amount = screen.getByLabelText(/^Amount /);
  expect(amount).toHaveAccessibleDescription(/2 payments/);
  expect(screen.getByText(/2 payments/).closest('[role="status"]')).not.toBeNull();
});

it("explains how to recover a legacy payment without retry protection", () => {
  writeManualPrefillStash("u", buildDraft({ payments: [photoPayment(5000)] }));
  renderManualForm();
  expect(screen.getByRole("alert")).toHaveTextContent(/photo/i);
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("does not claim success after the transaction rolls back", async () => {
  db.$transaction.mockImplementationOnce(async (fn) => {
    await fn(tx);
    throw new Error("Simulated rollback");
  });
  renderPhoto();
  save();
  expect(await screen.findByText(orders.error.server_error)).toBeInTheDocument();
  expect(replaceMock).not.toHaveBeenCalled();
});

it("leaves an impossible payment day blank for correction", () => {
  renderPhoto(buildDraft({ payments: [photoPayment(5000, "2026-02-30")] }));
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(orders.products.detail.paymentDateInvalid);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("clears an estimate when the same total is explicitly confirmed", async () => {
  renderEdit();
  change(/^Total /, "70");
  save();
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
  expect(tx.purchasedProduct.update.mock.calls[0][0].data.isEstimated).toBe(false);
});

it("clears the previous rate and reformats whole amounts when changing currency", async () => {
  renderPhoto(buildDraft({ currency: { value: "USD", source: "read" }, payments: [photoPayment(5000)] }));
  change(/Exchange rate/, "3,75");
  fireEvent.click(document.getElementById("purchase-currency")!);
  fireEvent.click(await screen.findByRole("option", { name: "JPY" }));
  expect(screen.getByLabelText(/Exchange rate/)).toHaveValue("");
  expect(screen.getAllByLabelText("Unit price")[0]).toHaveValue("100");
  expect(screen.getByLabelText(/^Total /)).toHaveValue("180");
  expect(screen.getByLabelText(/^Amount /)).toHaveValue("50");
  save();
  expect(await savedProducts()).toMatchObject([{ currencyCode: "JPY", lineTotal: 9000 }, { lineTotal: 9000 }]);
});

it("keeps an invalid whole-currency total visible even if the read price matches", () => {
  const draft = buildDraft({ currency: { value: "JPY", source: "read" }, totalCost: { value: 20050, source: "read" } });
  draft.groups[0].products[0].unitPrice = 10050;
  renderPhoto(draft);
  expect(screen.getByLabelText(/^Total /)).toHaveValue("200.50");
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("confirms a discount after pricing changed in review", async () => {
  writeManualPrefillStash("u", buildDraft(), VALID_CUID, { exchangeRate: null, pricesChanged: true });
  renderManualForm();
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  expect(await savedProducts()).toMatchObject([{ lineTotal: 9000 }, { lineTotal: 9000 }]);
});

it("saves a name-only correction on a discounted photo without confirmation", async () => {
  renderPhoto();
  fireEvent.change(screen.getAllByLabelText("Name")[0], { target: { value: "Corrected" } });
  save();
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect(await savedProducts()).toMatchObject([{ name: "Corrected", lineTotal: 9000 }, { lineTotal: 9000 }]);
});

function renderReview(draft: ImageIntakeDraft) {
  const direct = vi.fn(saveOrderFromDraftAction);
  const manual = vi.fn(writeManualPrefillStash);
  const view = render(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={{ orders, common, imageIntake, stores, components, productBreakdown, storeProductTypes }}
    >
      <IntakeReviewScreen
        initialDraft={draft}
        baseCurrencyCode="PEN"
        storeOptions={[{ id: VALID_CUID, name: "Pop Dealer" }]}
        productTypeKeys={[]}
        isSaving={false}
        onSave={(data, rate, split) => void direct(data, rate, split, VALID_CUID, "u")}
        onManualClick={(data, review) => manual("u", data, VALID_CUID, review)}
        spentPhotoCount={1}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />
    </NextIntlClientProvider>,
  );
  return {
    expectBlocked() {
      for (const label of [orders.create.submit, imageIntake.review.manual]) {
        fireEvent.click(screen.getAllByText(label)[0]);
        expect(screen.getAllByRole("alert").length).toBeGreaterThan(0);
        expect(direct).not.toHaveBeenCalled();
        expect(manual).not.toHaveBeenCalled();
      }
    },
    async direct() {
      fireEvent.click(screen.getAllByText(orders.create.submit)[0]);
      confirmMismatch();
      expect(direct).toHaveBeenCalledOnce();
      expect(await direct.mock.results[0].value).toMatchObject({ ok: true });
    },
    manual() {
      fireEvent.click(screen.getAllByText(imageIntake.review.manual)[0]);
      expect(manual).toHaveBeenCalledOnce();
      view.unmount();
      tx = transaction();
      replaceMock.mockClear();
      return renderManualForm();
    },
  };
}

function chooseReviewCurrency(code: string) {
  fireEvent.click(document.getElementById("intake-currency")!);
  fireEvent.click(screen.getByRole("option", { name: code }));
}

function editPrice(index: number, value: string) {
  fireEvent.change(screen.getAllByLabelText("Unit price")[index], { target: { value } });
}

function pricesDraft(prices: number[], currency = "PEN", discount = 0) {
  const draft = buildDraft({
    currency: { value: currency, source: "read" },
    totalCost: { value: prices.reduce((a, b) => a + b) - discount, source: "read" },
  });
  const group = draft.groups[0];
  group.products = prices.map((unitPrice, index) => ({ ...group.products[0], name: `Product ${index}`, unitPrice }));
  return draft;
}

it.each(["JPY", "PEN", "edited"])("keeps exact prices through %s currency corrections in both writes", async (path) => {
  const draft = pricesDraft([7549, 2451], path === "JPY" ? "JPY" : "PEN");
  draft.payments = [photoPayment(5000)];
  const review = renderReview(draft);
  if (path !== "JPY") chooseReviewCurrency("JPY");
  expect(screen.getAllByLabelText("Unit price")[0]).toHaveValue("75.49");
  expect(screen.getAllByLabelText("Unit price")[0]).toHaveAttribute("aria-invalid", "true");
  if (path === "edited") {
    editPrice(0, "75,51");
    editPrice(1, "24,49");
  }
  chooseReviewCurrency("PEN");
  const expected = path === "edited" ? [7551, 2449] : [7549, 2451];
  const split = path === "edited" ? [3776, 1224] : [3775, 1225];
  function checkPrices() {
    expect(screen.getAllByLabelText("Unit price").map((input) => (input as HTMLInputElement).value)).toEqual(
      expected.map((price) => (price / 100).toFixed(2)),
    );
  }
  function checkWrite() {
    expect(tx.purchasedProduct.createMany.mock.calls[0][0].data).toMatchObject(
      expected.map((unitPrice) => ({ unitPrice, lineTotal: unitPrice })),
    );
    expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject(
      split.map((amountMinor) => ({ amountMinor })),
    );
  }
  checkPrices();
  await review.direct();
  checkWrite();
  review.manual();
  checkPrices();
  save();
  await savedProducts();
  checkWrite();
});

it("confirms a total-only review change after the handoff", async () => {
  const review = renderReview(pricesDraft([10000, 5000]));
  fireEvent.change(document.getElementById("intake-total")!, { target: { value: "120" } });
  review.manual();
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(orders.discrepancyModal.saveAnyway));
  expect(await savedProducts()).toMatchObject([{ lineTotal: 8000 }, { lineTotal: 4000 }]);
});

it("recovers the other rows and payment with a missing name through session storage", async () => {
  const draft = pricesDraft([10000, 5000]);
  draft.payments = [photoPayment(5000)];
  const review = renderReview(draft);
  fireEvent.change(screen.getAllByLabelText("Name")[0], { target: { value: "" } });
  review.manual();
  const names = screen.getAllByLabelText("Name");
  expect(names).toHaveLength(2);
  expect(names[0]).toHaveValue("");
  expect(names[1]).toHaveValue("Product 1");
  expect(screen.getAllByLabelText("Unit price")[0]).toHaveValue("100.00");
  expect(screen.getByLabelText(/^Amount /)).toHaveValue("50.00");
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
  fireEvent.change(names[0], { target: { value: "Recovered" } });
  save();
  expect(await savedProducts()).toMatchObject([{ name: "Recovered", lineTotal: 10000 }, { lineTotal: 5000 }]);
});

it.each(["amount", "date"])("requires correction of a legacy payment with invalid %s before merging", (issue) => {
  const draft = pricesDraft([10000, 5000], issue === "amount" ? "JPY" : "PEN");
  draft.payments =
    issue === "amount"
      ? [photoPayment(2550), photoPayment(2450)]
      : [photoPayment(2500, "2026-02-30"), photoPayment(2500)];
  renderPhoto(draft);
  if (issue === "amount") {
    expect(screen.getByLabelText(/^Amount /)).toHaveValue("");
    expect(screen.getByLabelText(/^Amount /)).toHaveAccessibleDescription(/25.50 .* 24.50/);
  }
  save();
  expect(screen.getByRole("alert")).toHaveTextContent(
    issue === "date" ? orders.products.detail.paymentDateInvalid : orders.validation.initialPaymentInvalid,
  );
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("reformats a corrected fractional input consistently in the manual form", () => {
  renderPhoto(pricesDraft([10000, 5000], "JPY"));
  editPrice(0, "75,49");
  fireEvent.click(document.getElementById("purchase-currency")!);
  fireEvent.click(screen.getByRole("option", { name: "PEN" }));
  expect(screen.getAllByLabelText("Unit price")[0]).toHaveValue("75.49");
});

function confirmMismatch() {
  const confirm = screen.queryByText(orders.discrepancyModal.saveAnyway);
  if (confirm) fireEvent.click(confirm);
}

it("keeps displayed money equal to both writes across seeded photo edits", async () => {
  let seed = 74030;
  function random(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  }
  const shown = (input: HTMLElement) => Math.round(Number((input as HTMLInputElement).value) * 100);
  const shownPrices = () => screen.getAllByLabelText("Unit price").map(shown);
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  // Independent oracle for these small fixtures. Award each leftover unit to the largest
  // shortfall, breaking ties by displayed position. Never call the production allocator here.
  function shares(amount: number, weights: number[], step: number) {
    const denominator = sum(weights);
    const result = weights.map((weight) => Math.floor((amount * weight) / (denominator * step)) * step);
    while (sum(result) < amount) {
      const gaps = weights.map((weight, index) => amount * weight - result[index] * denominator);
      result[gaps.indexOf(Math.max(...gaps))] += step;
    }
    return result;
  }

  function identifyPayments() {
    let index = 0;
    tx.storePayment.create.mockImplementation(async () => ({ id: `payment-${index++}` }));
  }

  function checkWrite(currency: string, names: string[], prices: number[], total: number, payments: number[]) {
    const step = currency === "JPY" ? 100 : 1;
    const remaining = shares(total, prices, step);
    expect(tx.purchasedProduct.createMany).toHaveBeenCalledOnce();
    const rows: { id: string }[] = tx.purchasedProduct.createMany.mock.calls[0][0].data;
    expect(rows).toMatchObject(
      prices.map((unitPrice, index) => ({
        name: names[index],
        unitPrice,
        lineTotal: remaining[index],
        currencyCode: currency,
      })),
    );
    expect(tx.storePayment.create.mock.calls.map(([{ data }]) => data.amount)).toEqual(payments);
    expect(tx.paymentAllocation.createMany).toHaveBeenCalledTimes(payments.length);
    for (const [index, amount] of payments.entries()) {
      const expected = shares(amount, remaining, step).flatMap((amountMinor, productIndex) => {
        remaining[productIndex] -= amountMinor;
        return amountMinor
          ? [{ paymentId: `payment-${index}`, purchasedProductId: rows[productIndex].id, amountMinor }]
          : [];
      });
      expect(tx.paymentAllocation.createMany.mock.calls[index][0].data).toMatchObject(expected);
    }
  }

  // Cover every product/payment count pair. Randomize money, currency and corrections within each.
  for (let count = 1; count <= 4; count++) {
    for (let paymentCount = 0; paymentCount <= 3; paymentCount++) {
      tx = transaction();
      const currency = ["PEN", "USD", "JPY"][random(3)];
      const step = currency === "JPY" ? 100 : 1;
      const prices = Array.from({ length: count }, () => (50 + random(200)) * step);
      const discount = random(2) ? 0 : (1 + random(10)) * step;
      const draft = pricesDraft(prices, currency, discount);
      draft.payments = Array.from({ length: paymentCount }, () => photoPayment((1 + random(9)) * step));
      if (count === 2 && paymentCount === 1) draft.currency.value = "JPY";
      const review = renderReview(draft);
      if (draft.currency.value !== currency) {
        expect(shownPrices()).toEqual(prices);
        chooseReviewCurrency(currency);
      }
      const names = draft.groups[0].products.map((product) => product.name);
      const position = random(count);
      const input = screen.getAllByLabelText("Unit price")[position] as HTMLInputElement;
      const original = draft.totalCost.value!;
      if (paymentCount % 2) {
        input.select();
        fireEvent.change(input, { target: { value: "" } });
      } else {
        const previous = input.value;
        for (let n = previous.length - 1; n >= 0; n--)
          fireEvent.change(input, { target: { value: previous.slice(0, n) } });
      }
      expect(shown(document.getElementById("intake-total")!)).toBe(original);
      prices[position] += (1 + random(20)) * step;
      for (const digit of String(prices[position] / 100)) {
        fireEvent.change(input, { target: { value: input.value + digit } });
      }
      if (currency !== "JPY" && paymentCount === 1) {
        chooseReviewCurrency("JPY");
        expect(shownPrices()).toEqual(prices);
        chooseReviewCurrency(currency);
      }
      if (count === 4 && paymentCount === 2) {
        removeFirst();
        prices.shift();
        names.shift();
      }
      if (count === 2 && paymentCount === 1) {
        fireEvent.click(screen.getByText(orders.create.addProductButton));
        const sheet = within(screen.getByRole("dialog"));
        fireEvent.change(sheet.getByLabelText("Name"), { target: { value: "Extra" } });
        fireEvent.change(sheet.getByLabelText(/Unit price/), { target: { value: "2" } });
        fireEvent.click(sheet.getByText(orders.create.addProduct.add));
        names.push("Extra");
        prices.push(200);
      }
      const editTotal = random(4) === 0;
      const expectedTotal = editTotal ? sum(prices) - step : discount ? draft.totalCost.value : sum(prices);
      if (editTotal)
        fireEvent.change(document.getElementById("intake-total")!, {
          target: { value: String((sum(prices) - step) / 100) },
        });
      const total = shown(document.getElementById("intake-total")!);
      expect(total).toBe(expectedTotal);
      if (paymentCount > 1) {
        const input = document.getElementById("intake-payment-amount-0")!;
        fireEvent.change(input, { target: { value: String((total + step * (1 + random(10))) / 100) } });
        review.expectBlocked();
        fireEvent.change(input, { target: { value: String(((10 + random(5)) * step) / 100) } });
      }
      const payments = draft.payments.map((_, n) => shown(document.getElementById(`intake-payment-amount-${n}`)!));
      const paid = sum(payments);
      expect(shownPrices()).toEqual(prices);
      identifyPayments();
      await review.direct();
      checkWrite(currency, names, prices, total, payments);
      review.manual();
      identifyPayments();
      expect(shownPrices()).toEqual(prices);
      expect(shown(screen.getByLabelText(/^Total /))).toBe(total);
      if (paid) expect(shown(screen.getByLabelText(/^Amount /))).toBe(paid);
      fireEvent.click(screen.getAllByText(orders.products.save)[0]);
      confirmMismatch();
      await savedProducts();
      checkWrite(currency, names, prices, total, paid ? [paid] : []);
      cleanup();
    }
  }
}, 20_000);

it.each(["Backspace", "select all"])("restores the photo total after clearing a price with %s", async (method) => {
  const draft = pricesDraft([10000, 5000]);
  draft.payments = [photoPayment(5000)];
  const review = renderReview(draft);
  const input = screen.getAllByLabelText("Unit price")[0];
  const user = userEvent.setup({ delay: null });
  await user.click(input);
  if (method === "Backspace") await user.keyboard("{End}{Backspace>6/}");
  else await user.clear(input);
  expect(input).toHaveValue("");
  expect(document.getElementById("intake-total")).toHaveValue("150.00");
  await review.direct();
  const rows = tx.purchasedProduct.createMany.mock.calls[0][0].data;
  expect(rows).toMatchObject([
    { unitPrice: null, lineTotal: 10000 },
    { unitPrice: 5000, lineTotal: 5000 },
  ]);
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { purchasedProductId: rows[0].id, amountMinor: 3333 },
    { purchasedProductId: rows[1].id, amountMinor: 1667 },
  ]);

  review.manual();
  expect(screen.getByLabelText(/^Total /)).toHaveValue("150.00");
  expect(screen.getByText(/The product without a price will get S\/\s?100\.00/)).toBeVisible();
  editPrice(0, "120");
  expect(screen.getByLabelText(/^Total /)).toHaveValue("170.00");
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 12000 }, { lineTotal: 5000 }]);
});

it("recovers the original photo total after review corrections and incomplete manual rows", () => {
  const review = renderReview(pricesDraft([10000, 5000]));
  editPrice(0, "120");
  review.manual();
  const total = screen.getByLabelText(/^Total /);
  expect(total).toHaveValue("170.00");
  editPrice(0, "");
  expect(total).toHaveValue("150.00");
  editPrice(0, "80");
  expect(total).toHaveValue("130.00");
  fireEvent.click(screen.getByText(orders.products.addProduct));
  expect(total).toHaveValue("150.00");
  editPrice(2, "1");
  expect(total).toHaveValue("131.00");
  change(/^Total /, "99");
  editPrice(0, "");
  expect(total).toHaveValue("99");
});

it("derives the total from valid current prices on currency changes", () => {
  renderReview(pricesDraft([10000, 5000]));
  editPrice(0, "123.45");
  expect(document.getElementById("intake-total")).toHaveValue("173.45");
  chooseReviewCurrency("JPY");
  expect(document.getElementById("intake-total")).toHaveValue("150");
  chooseReviewCurrency("PEN");
  expect(document.getElementById("intake-total")).toHaveValue("173.45");
});

it("keeps unnamed photo products editable at 375px, including after adding another product", async ({
  onTestFinished,
}) => {
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: window.innerWidth <= Number(/max-width: (\d+)px/.exec(query)?.[1]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const draft = pricesDraft([10000, 5000]);
  draft.groups[0].products[0].name = "";
  draft.payments = [photoPayment(5000)];
  renderReview(draft).manual();
  expect(screen.getByRole("button", { name: /Unnamed/ })).toBeVisible();
  fireEvent.click(screen.getByText(orders.create.addProductButton));
  const add = within(screen.getByRole("dialog"));
  fireEvent.change(add.getByLabelText("Name"), { target: { value: "Extra" } });
  fireEvent.change(add.getByLabelText(/Unit price/), { target: { value: "20" } });
  fireEvent.click(add.getByText(orders.create.addProduct.add));
  fireEvent.click(screen.getByRole("button", { name: /Unnamed/ }));
  const edit = within(screen.getByRole("dialog"));
  expect(edit.getByLabelText("Name")).toHaveValue("");
  expect(edit.getByLabelText(/Unit price/)).toHaveValue("100.00");
  fireEvent.change(edit.getByLabelText("Name"), { target: { value: "Recovered" } });
  fireEvent.click(edit.getByText(orders.create.addProduct.save));
  save();
  expect(await savedProducts()).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ name: "Recovered", lineTotal: 10000 }),
      expect.objectContaining({ name: "Product 1", lineTotal: 5000 }),
      expect.objectContaining({ name: "Extra", lineTotal: 2000 }),
    ]),
  );
});

function stubPhone(onTestFinished: (fn: () => void) => void) {
  vi.stubGlobal("innerWidth", 375);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: window.innerWidth <= Number(/max-width: (\d+)px/.exec(query)?.[1]),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
}

function fillProduct(index: number, name: string, price: string) {
  if (index > 0) fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  fireEvent.change(screen.getAllByLabelText("Name")[index], { target: { value: name } });
  editPrice(index, price);
}

function unpricedPhoto(totalCost: number, prices: (number | null)[], overrides: Partial<ImageIntakeDraft> = {}) {
  const draft = buildDraft({ totalCost: { value: totalCost, source: "read" }, ...overrides });
  const group = draft.groups[0];
  group.products = prices.map((unitPrice, index) => ({ ...group.products[0], name: `Product ${index}`, unitPrice }));
  return draft;
}

it("asks for the price of a hand-entered product on its own row and moves the focus there", () => {
  const action = renderManualForm();
  fillProduct(0, "Kingdom 23", "100");
  fillProduct(1, "Kingdom 24", "");
  save();
  const price = screen.getAllByLabelText("Unit price")[1];
  expect(price).toHaveAccessibleDescription(orders.validation.unitPriceRequired);
  expect(price).toHaveAttribute("aria-invalid", "true");
  expect(price).toHaveFocus();
  expect(action).not.toHaveBeenCalled();
});

it("saves a purchase made only of gifts", async () => {
  const action = renderManualForm();
  fillProduct(0, "Sticker sheet", "0");
  expect(screen.queryByRole("checkbox")).toBeNull();
  save();
  expect(await savedProducts()).toMatchObject([{ unitPrice: 0, lineTotal: 0, isEstimated: false }]);
  expect(Number(action.mock.calls[0][1].get("totalCost"))).toBe(0);
});

it("stores approximate prices with their mark only while the box is ticked", async () => {
  const action = renderManualForm();
  fillProduct(0, "Kingdom 23", "100");
  const box = screen.getByRole("checkbox", { name: "The price is approximate" });
  expect(box).not.toBeChecked();
  expect(box).toHaveAccessibleDescription(orders.products.form.approximateHelper);
  fireEvent.click(box);
  save();
  expect(await savedProducts()).toMatchObject([{ unitPrice: 10000, lineTotal: 10000, isEstimated: true }]);
  expect(action.mock.calls[0][1].get("pricesApproximate")).toBe("true");
});

it("sends no approximate mark when the box was left alone, and counts the prices it is about", async () => {
  const action = renderManualForm();
  fillProduct(0, "Kingdom 23", "100");
  fillProduct(1, "Kingdom 24", "50");
  fillProduct(2, "Sticker sheet", "0");
  expect(screen.getByRole("checkbox", { name: "The prices are approximate" })).toBeInTheDocument();
  save();
  await savedProducts();
  expect(action.mock.calls[0][1].get("pricesApproximate")).toBeNull();
});

it("does not offer the approximate mark while editing", () => {
  renderEdit();
  expect(screen.queryByRole("checkbox")).toBeNull();
});

it("says what a product without a price will receive, then saves without asking about the difference", async () => {
  renderPhoto(unpricedPhoto(10000, [8000, null]));
  expect(screen.getByText(/The product without a price will get S\/\s?20\.00/)).toBeVisible();
  save();
  expect(screen.queryByRole("button", { name: orders.discrepancyModal.saveAnyway })).toBeNull();
  expect(await savedProducts()).toMatchObject([
    { unitPrice: 8000, lineTotal: 8000, isEstimated: false },
    { unitPrice: null, lineTotal: 2000, isEstimated: true },
  ]);
});

it("refuses a photo total that leaves nothing for a missing price until the total is corrected", async () => {
  const action = renderPhoto(unpricedPhoto(10000, [10000, null]));
  save();
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(orders.validation.unpricedNotCovered)).toBeVisible();
  expect(screen.getAllByLabelText("Unit price")[1]).toHaveAccessibleDescription(orders.validation.unitPriceRequired);
  expect(screen.getAllByLabelText("Unit price")[1]).toHaveFocus();
  change(/^Total /, "120");
  expect(screen.queryByText(orders.validation.unpricedNotCovered)).toBeNull();
  expect(screen.getAllByLabelText("Unit price")[1]).not.toHaveAttribute("aria-invalid", "true");
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 10000 }, { unitPrice: null, lineTotal: 2000 }]);
});

it("splits a deposit by hand over a product whose price the total covers", async () => {
  renderPhoto(unpricedPhoto(10000, [8000, null], { payments: [photoPayment(3000)] }));
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  change(/Deposit amount for Product 0/, "10");
  change(/Deposit amount for Product 1/, "20");
  save();
  await savedProducts();
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data).toMatchObject([
    { amountMinor: 1000 },
    { amountMinor: 2000 },
  ]);
});

it("does not let an edit erase the price of a product", () => {
  renderEdit({ price: 10000 });
  change(/Unit price/, "");
  save();
  expect(screen.getByLabelText(/Unit price/)).toHaveAccessibleDescription(orders.validation.unitPriceRequired);
  expect(screen.getByLabelText(/Unit price/)).toHaveFocus();
  expect(tx.purchasedProduct.update).not.toHaveBeenCalled();
});

it("lets a product stored without a unit price change another field and keep its money", async () => {
  const row = product({ id: VALID_CUID, storeId: VALID_CUID, unitPrice: null, lineTotal: 5000, isEstimated: true });
  tx.purchasedProduct.findMany.mockResolvedValue([row]);
  renderManualForm(vi.fn(editOrderAction.bind(null, VALID_CUID)), { ...projectProduct(row), exchangeRate: null });
  change(/^Name/, "Renamed");
  save();
  await waitFor(() => expect(tx.purchasedProduct.update).toHaveBeenCalledOnce());
  expect(tx.purchasedProduct.update.mock.calls[0][0].data).toMatchObject({
    name: "Renamed",
    unitPrice: null,
    lineTotal: 5000,
    isEstimated: true,
  });
});

it("requires the price inside the mobile sheet and keeps it open with the focus on the field", ({ onTestFinished }) => {
  stubPhone(onTestFinished);
  renderManualForm();
  fireEvent.click(screen.getByText(orders.create.addProductButton));
  const sheet = within(screen.getByRole("dialog"));
  const price = sheet.getByLabelText(/Unit price/);
  expect(price).toHaveAccessibleDescription(orders.create.addProduct.unitPriceHelperRequired);
  fireEvent.change(sheet.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.click(sheet.getByText(orders.create.addProduct.add));
  expect(price).toHaveAccessibleDescription(orders.validation.unitPriceRequired);
  expect(price).toHaveFocus();
  fireEvent.change(price, { target: { value: "0" } });
  fireEvent.click(sheet.getByText(orders.create.addProduct.add));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(screen.getByRole("button", { name: /Kingdom 23/ })).toBeVisible();
});

it("names the missing price on its row in the mobile list", ({ onTestFinished }) => {
  stubPhone(onTestFinished);
  const action = renderPhoto(unpricedPhoto(10000, [10000, null]));
  save();
  const row = screen.getByRole("button", { name: /Product 1/ });
  expect(row).toHaveAccessibleDescription(orders.validation.unitPriceRequired);
  expect(row).toHaveFocus();
  expect(screen.queryByText(orders.products.formInvalid)).toBeNull();
  expect(action).not.toHaveBeenCalled();
});

it.each([false, true])(
  "refuses a photo total of zero beside a price before asking about it (edited: %s)",
  async (edited) => {
    const action = renderPhoto(unpricedPhoto(edited ? 10000 : 0, [10000, 0]));
    const total = screen.getByLabelText(/^Total /);
    if (edited) change(/^Total /, "0");
    save();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(total).toHaveAccessibleDescription(orders.validation.totalCostZeroWithPrices);
    expect(total).toHaveAttribute("aria-invalid", "true");
    expect(total).toHaveFocus();
    expect(action).not.toHaveBeenCalled();
    editPrice(0, "0");
    expect(total).not.toHaveAttribute("aria-invalid", "true");
    save();
    expect(await savedProducts()).toMatchObject([
      { unitPrice: 0, lineTotal: 0, isEstimated: false },
      { unitPrice: 0, lineTotal: 0, isEstimated: false },
    ]);
  },
);

it("asks before splitting an untouched photo total across prices that are all zero", async () => {
  const action = renderPhoto(unpricedPhoto(10000, [0, 0]));
  save();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(action).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  expect(await savedProducts()).toMatchObject([{ lineTotal: 5000 }, { lineTotal: 5000 }]);
});
