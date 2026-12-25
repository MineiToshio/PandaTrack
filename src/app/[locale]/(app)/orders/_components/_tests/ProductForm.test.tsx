import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import orders from "@/i18n/locales/en/orders.json";
import common from "@/i18n/locales/en/common.json";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { allocation, product, transaction } from "@/lib/data/orders/_tests/productFixtures";
import { projectProduct } from "@/lib/data/orders/productQueries";
import { createOrderAction, editOrderAction } from "../../_actions/orderActions";
import imageIntake from "@/i18n/locales/en/imageIntake.json";
import components from "@/i18n/locales/en/components.json";
import type PhotoIntakePanel from "../share/photoIntake/PhotoIntakePanel";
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
  addToastMock.mockClear();
  fetchTodayRate.mockReset().mockResolvedValue({ ok: false });
  db.$transaction.mockClear();
  tx = transaction();
  // No save of these forms was stored before, so looking its batch up finds nothing.
  tx.purchasedProduct.findMany.mockResolvedValue([]);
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
vi.mock("../../_actions/imageIntakeStoreActions", () => ({
  createStoreFromIntakeAction: vi.fn(),
  confirmStoreMatchAction: vi.fn(async () => undefined),
}));
vi.mock("@/components/modules/StoreCombobox", () => ({ StoreCombobox: () => null }));
type PanelProps = React.ComponentProps<typeof PhotoIntakePanel>;
const panel = vi.hoisted(() => ({ props: null as unknown }));
// The block that attaches and reads photos has its own tests. Here a reading simply arrives.
vi.mock("../share/photoIntake/PhotoIntakePanel", () => ({
  default: (props: unknown) => {
    panel.props = props;
    return null;
  },
}));
const photos = () => panel.props as PanelProps;
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
const fetchTodayRate = vi.hoisted(() => vi.fn());
vi.mock("@/lib/fx/exchangeRates", () => ({ fetchTodayRate }));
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

type FormAction = React.ComponentProps<typeof ProductForm>["action"];

function renderManualForm(
  action = vi.fn<FormAction>(createOrderAction),
  editProduct?: React.ComponentProps<typeof ProductForm>["product"],
  initialStoreId: string | undefined = VALID_CUID,
) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common, components, imageIntake }}>
      <ProductForm
        action={action}
        product={editProduct}
        userId="u"
        today={new Date("2026-08-01")}
        returnTo="/en/orders"
        initialStoreId={initialStoreId}
        stores={[{ id: VALID_CUID, name: "Pop Dealer" }]}
        productTypes={[]}
        baseCurrencyCode="PEN"
      />
    </NextIntlClientProvider>,
  );
  return action;
}

function readPhotos(draft: ImageIntakeDraft, photoCount = 1) {
  act(() => photos().onRead({ draft, usageId: VALID_CUID, photoCount }));
}

function renderPhoto(draft = buildDraft(), photoCount = 1) {
  const action = renderManualForm(undefined, undefined, "");
  readPhotos(draft, photoCount);
  return action;
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const paidCells = () => screen.getAllByLabelText<HTMLInputElement>("Paid").map(({ value }) => value);
const otherAmount = () => screen.getByLabelText<HTMLInputElement>("Other amount");
const allocations = () => tx.paymentAllocation.createMany.mock.calls.map(([{ data }]) => data);
const sentLines = (action: ReturnType<typeof renderPhoto>) => {
  const raw = (action.mock.calls[0][1] as FormData).get("initialPaymentLines");
  return raw === null ? null : JSON.parse(String(raw));
};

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

it("does not claim success after the transaction rolls back", async () => {
  db.$transaction.mockImplementationOnce(async (fn) => {
    await fn(tx);
    throw new Error("Simulated rollback");
  });
  renderPhoto(pricesDraft([10000]));
  save();
  expect(await screen.findByText(orders.error.server_error)).toBeInTheDocument();
  expect(replaceMock).not.toHaveBeenCalled();
});

it("clears an estimate when the same total is explicitly confirmed", async () => {
  renderEdit();
  change(/^Total /, "70");
  save();
  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders"));
  expect(tx.purchasedProduct.update.mock.calls[0][0].data.isEstimated).toBe(false);
});

function editPrice(index: number, value: string) {
  fireEvent.change(screen.getAllByLabelText("Unit price")[index], { target: { value } });
}

function pricesDraft(
  prices: number[],
  currency = "PEN",
  { orderDay = "2026-07-20", ...overrides }: Partial<ImageIntakeDraft> & { orderDay?: string } = {},
): ImageIntakeDraft {
  const draft = buildDraft({
    currency: { value: currency, source: "read" },
    orderDate: { value: orderDay, source: "read" },
    totalCost: { value: prices.reduce((sum, price) => sum + price, 0), source: "read" },
    ...overrides,
  });
  const [group] = draft.groups;
  group.products = prices.map((unitPrice, index) => ({ ...group.products[0], name: `Product ${index}`, unitPrice }));
  return draft;
}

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

it("refuses a photo total of zero beside a price before asking about it", async () => {
  const action = renderPhoto(unpricedPhoto(0, [10000, 0]));
  const total = screen.getByLabelText(/^Total /);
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
});

it("asks before splitting an untouched photo total across prices that are all zero", async () => {
  const action = renderPhoto(unpricedPhoto(10000, [0, 0]));
  save();
  expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  expect(action).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: orders.discrepancyModal.saveAnyway }));
  expect(await savedProducts()).toMatchObject([{ lineTotal: 5000 }, { lineTotal: 5000 }]);
});

it("splits 20% across three products exactly, with nothing marked as estimated", async () => {
  const action = renderManualForm();
  fillProduct(0, "One", "33.33");
  fillProduct(1, "Two", "33.33");
  fillProduct(2, "Three", "33.35");
  press("20%");
  expect(paidCells()).toEqual(["6.67", "6.66", "6.67"]);
  save();
  expect(await savedProducts()).toMatchObject([{ isEstimated: false }, { isEstimated: false }, { isEstimated: false }]);
  expect(sentLines(action)).toEqual([
    { position: 1, amountMinor: 667 },
    { position: 2, amountMinor: 666 },
    { position: 3, amountMinor: 667 },
  ]);
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 2000,
    paymentDate: new Date("2026-08-01"),
  });
  expect(allocations()[0]).toMatchObject([{ amountMinor: 667 }, { amountMinor: 666 }, { amountMinor: 667 }]);
});

it("leaves a loose amount over several products to the server, which marks it", async () => {
  const action = renderManualForm();
  fillProduct(0, "One", "100");
  fillProduct(1, "Two", "50");
  press("As money");
  change(/^Other amount/, "60");
  expect(paidCells()).toEqual(["40.00", "20.00"]);
  save();
  expect(await savedProducts()).toMatchObject([{ isEstimated: true }, { isEstimated: true }]);
  expect(sentLines(action)).toBeNull();
  expect(allocations()[0]).toMatchObject([{ amountMinor: 4000 }, { amountMinor: 2000 }]);
});

it("states the payment of a single product exactly", async () => {
  renderManualForm();
  fillProduct(0, "One", "40.50");
  press("As money");
  change(/^Other amount/, "10");
  save();
  expect(await savedProducts()).toMatchObject([{ isEstimated: false }]);
  expect(allocations()[0]).toMatchObject([{ amountMinor: 1000 }]);
});

it("saves everything as paid", async () => {
  renderManualForm();
  fillProduct(0, "One", "40");
  fillProduct(1, "Two", "60");
  press("All");
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls[0][0].data.amount).toBe(10000);
  expect(allocations()[0]).toMatchObject([{ amountMinor: 4000 }, { amountMinor: 6000 }]);
});

it("recalculates a percentage with the prices but never moves what was typed by hand", async () => {
  const action = renderManualForm();
  fillProduct(0, "One", "100");
  fillProduct(1, "Two", "50");
  press("50%");
  editPrice(0, "200");
  expect(paidCells()).toEqual(["100.00", "25.00"]);
  fireEvent.change(screen.getAllByLabelText("Paid")[0], { target: { value: "30" } });
  expect(screen.getByText("Custom")).toBeInTheDocument();
  editPrice(1, "20");
  expect(paidCells()).toEqual(["30", "25.00"]);
  save();
  expect(action).not.toHaveBeenCalled();
  const cell = screen.getAllByLabelText("Paid")[1];
  expect(cell).toHaveAttribute("aria-invalid", "true");
  expect(cell).toHaveFocus();
  fireEvent.change(cell, { target: { value: "20" } });
  save();
  await savedProducts();
  expect(sentLines(action)).toEqual([
    { position: 1, amountMinor: 3000 },
    { position: 2, amountMinor: 2000 },
  ]);
});

it("refuses to pay more than the total", () => {
  const action = renderManualForm();
  fillProduct(0, "One", "40");
  press("As money");
  change(/^Other amount/, "41");
  save();
  expect(action).not.toHaveBeenCalled();
  expect(otherAmount()).toHaveAttribute("aria-invalid", "true");
  expect(document.body.textContent).not.toMatch(/(orders|imageIntake)\.[a-z]+\./);
});

it("creates one purchase on a double press", async () => {
  const action = renderManualForm();
  fillProduct(0, "One", "40");
  const [button] = screen.getAllByRole("button", { name: orders.products.save });
  fireEvent.click(button);
  fireEvent.click(button);
  await savedProducts();
  expect(action).toHaveBeenCalledOnce();
});

it("repeats the same save under one key and gives a changed purchase a new one", async () => {
  const action = renderManualForm(vi.fn<FormAction>().mockRejectedValue(new Error("response lost")));
  const saveAgain = async (times: number) => {
    fireEvent.click((await screen.findAllByRole("button", { name: orders.products.save }))[0]);
    await waitFor(() => expect(action).toHaveBeenCalledTimes(times));
    expect(await screen.findByText(orders.products.error)).toBeInTheDocument();
    return (action.mock.calls[times - 1][1] as FormData).get("submissionKey");
  };
  fillProduct(0, "One", "40");
  const first = await saveAgain(1);
  expect(first).toEqual(expect.any(String));
  expect(await saveAgain(2)).toBe(first);
  editPrice(0, "41");
  expect(await saveAgain(3)).not.toBe(first);
});

it("keeps a payment typed on a row without a price in sight and asks for the price", () => {
  const action = renderManualForm();
  fillProduct(0, "One", "40");
  press("Add product");
  fireEvent.change(screen.getAllByLabelText("Paid")[1], { target: { value: "5" } });
  expect(paidCells()).toEqual(["", "5"]);
  expect(screen.getByText(orders.validation.paidNeedsPrice)).toBeInTheDocument();
  save();
  expect(action).not.toHaveBeenCalled();
});

it("saves the same record by hand and with a photo", async () => {
  const strip = () => {
    const [row] = tx.purchasedProduct.createMany.mock.calls[0][0].data;
    const { id, batchId, imageIntakeUsageId, ...rest } = row;
    void [id, batchId, imageIntakeUsageId];
    return { rest, allocated: allocations()[0].map(({ amountMinor }: { amountMinor: number }) => amountMinor) };
  };
  renderPhoto(pricesDraft([10000], "PEN", { payments: [photoPayment(5000, "2026-08-01")], orderDay: "2026-08-01" }));
  save();
  await savedProducts();
  const fromPhoto = strip();
  cleanup();
  tx = transaction();
  tx.purchasedProduct.findMany.mockResolvedValue([]);
  replaceMock.mockClear();
  renderManualForm();
  fillProduct(0, "Product 0", "100");
  press("50%");
  save();
  await savedProducts();
  expect(strip()).toEqual(fromPhoto);
});

it("keeps a read total that differs from the prices, after asking", async () => {
  renderPhoto();
  expect(screen.getByLabelText(/^Total /)).toHaveValue("180.00");
  save();
  expect(db.$transaction).not.toHaveBeenCalled();
  press(orders.discrepancyModal.saveAnyway);
  expect(await savedProducts()).toMatchObject([
    { unitPrice: 10000, lineTotal: 9000 },
    { unitPrice: 10000, lineTotal: 9000 },
  ]);
});

it("adopts the sum of the products from the mismatch notice", async () => {
  renderPhoto();
  press(orders.products.form.useProductsTotal);
  expect(screen.queryByText(orders.products.form.totalMismatchTitle)).toBeNull();
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 10000 }, { lineTotal: 10000 }]);
});

it("counts a read shipping cost before calling it a mismatch", async () => {
  renderPhoto(
    buildDraft({
      totalCost: { value: 21500, source: "read" },
      delivery: {
        expectedFrom: { value: "2026-09-01", source: "read" },
        expectedTo: { value: "2026-09-30", source: "read" },
        cost: { value: 1500, source: "read" },
      },
    }),
  );
  expect(screen.queryByText(orders.products.form.totalMismatchTitle)).toBeNull();
  save();
  expect(await savedProducts()).toMatchObject([
    { expectedDeliveryFrom: new Date("2026-09-01"), expectedDeliveryTo: new Date("2026-09-30") },
    {},
  ]);
});

it("saves one dated photo payment on its own day and replays the receipt on retry", async () => {
  const action = renderPhoto(pricesDraft([10000, 10000], "PEN", { payments: [photoPayment(5000)] }));
  expect(otherAmount()).toHaveValue("50.00");
  expect(screen.getByLabelText(orders.products.paymentDate)).toHaveTextContent("Jul 21, 2026");
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 5000,
    paymentDate: new Date("2026-07-21"),
  });
  const receipt = tx.imageIntakeUsage.update.mock.calls[0][0].data.productConfirmation;
  tx.$queryRaw.mockResolvedValue([{ status: "SUCCEEDED", productConfirmation: receipt }]);
  expect(await createOrderAction(null, action.mock.calls[0][1])).toMatchObject({
    success: true,
    paymentIds: receipt.paymentIds,
  });
  expect(tx.storePayment.create).toHaveBeenCalledOnce();
});

it("adds up payments of one same day and says so", async () => {
  renderPhoto(pricesDraft([10000], "PEN", { payments: [photoPayment(1000), photoPayment(2000)] }));
  expect(otherAmount()).toHaveValue("30.00");
  expect(screen.getByText(/2 payments/).closest('[role="status"]')).not.toBeNull();
  save();
  await savedProducts();
  expect(tx.storePayment.create).toHaveBeenCalledOnce();
});

it("keeps payments of different days apart", async () => {
  renderPhoto(pricesDraft([10000, 5000], "PEN", { payments: [photoPayment(2000, "2026-07-23"), photoPayment(3000)] }));
  expect(screen.getByText(/2 payments on different dates/)).toBeInTheDocument();
  expect(screen.queryByLabelText("Other amount")).toBeNull();
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls.map(([{ data }]) => [data.amount, data.paymentDate])).toEqual(
    expect.arrayContaining([
      [2000, new Date("2026-07-23")],
      [3000, new Date("2026-07-21")],
    ]),
  );
});

it("refuses dated payments the chosen currency cannot express", async () => {
  const action = renderPhoto(
    pricesDraft([10000, 5000], "PEN", { payments: [photoPayment(1050), photoPayment(2050, "2026-07-22")] }),
  );
  fireEvent.click(document.getElementById("purchase-currency")!);
  fireEvent.click(await screen.findByRole("option", { name: "JPY" }));
  save();
  expect(screen.getByText(orders.validation.paidInvalid)).toBeInTheDocument();
  expect(action).not.toHaveBeenCalled();
});

it("turns payments of different days into one that can be changed", async () => {
  renderPhoto(pricesDraft([10000, 5000], "PEN", { payments: [photoPayment(2000, "2026-07-23"), photoPayment(3000)] }));
  press("Change");
  expect(otherAmount()).toHaveValue("50.00");
  save();
  await savedProducts();
  expect(tx.storePayment.create).toHaveBeenCalledOnce();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 5000,
    paymentDate: new Date("2026-07-23"),
  });
});

it.each(["amount", "date"])("does not save photo payments with an unusable %s until they are corrected", (issue) => {
  renderPhoto(
    pricesDraft([10000, 5000], issue === "amount" ? "JPY" : "PEN", {
      payments:
        issue === "amount"
          ? [photoPayment(2550), photoPayment(2450)]
          : [photoPayment(2500, "2026-02-30"), photoPayment(2500)],
    }),
  );
  if (issue === "amount") expect(screen.getByText(/25.50 .* 24.50/)).toBeInTheDocument();
  save();
  expect(
    screen.getByText(issue === "date" ? orders.products.detail.paymentDateInvalid : orders.validation.paidInvalid),
  ).toBeInTheDocument();
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("takes the purchase day for a photo payment without one", async () => {
  renderPhoto(
    pricesDraft([10000], "PEN", { payments: [{ ...photoPayment(10000), paidAt: { value: null, source: null } }] }),
  );
  save();
  await savedProducts();
  expect(tx.storePayment.create.mock.calls[0][0].data).toMatchObject({
    amount: 10000,
    paymentDate: new Date("2026-07-20"),
  });
});

it("shows a fraction the currency does not have instead of rounding it", () => {
  renderPhoto(buildDraft({ currency: { value: "JPY", source: "read" }, totalCost: { value: 18050, source: "read" } }));
  expect(screen.getByLabelText(/^Total /)).toHaveValue("180.50");
  save();
  expect(screen.getByLabelText(/^Total /)).toHaveAttribute("aria-invalid", "true");
  expect(db.$transaction).not.toHaveBeenCalled();
});

it.each(["PEN", "JPY", "KRW"])("splits every percentage of the total to the unit in %s", async (code) => {
  const step = code === "PEN" ? 1 : 100;
  const prices = [3333, 3333, 3335].map((price) => price * step);
  const action = renderPhoto(pricesDraft(prices, code));
  press("10%");
  save();
  await savedProducts();
  const lines: { amountMinor: number }[] = sentLines(action);
  const expected = Math.round(10001 * 0.1) * step;
  expect(lines.reduce((sum, { amountMinor }) => sum + amountMinor, 0)).toBe(expected);
  expect(lines.every(({ amountMinor }) => amountMinor % step === 0)).toBe(true);
  expect(tx.storePayment.create.mock.calls[0][0].data.amount).toBe(expected);
});

it("fills in today's exchange rate, and leaves a typed one alone", async () => {
  fetchTodayRate.mockResolvedValue({ ok: true, rate: 3.7512345678, date: "2026-07-31" });
  renderPhoto(pricesDraft([10000], "USD"));
  const rate = screen.getByLabelText(/Exchange rate/);
  await waitFor(() => expect(rate).toHaveValue("3.751235"));
  expect(screen.getByText(/Exchange rate from Jul 31, 2026/)).toBeInTheDocument();
  change(/Exchange rate/, "4");
  expect(rate).toHaveValue("4");
  save();
  await savedProducts();
  expect(fetchTodayRate).toHaveBeenCalledOnce();
});

it("saves without a rate when the lookup fails", async () => {
  renderPhoto(pricesDraft([10000], "USD"));
  expect(await screen.findByText(orders.products.form.rateNotFound)).toBeInTheDocument();
  save();
  await savedProducts();
});

it("keeps what was typed by hand when photos are read, and says so", () => {
  renderManualForm();
  fillProduct(0, "Typed", "15");
  press("50%");
  readPhotos(pricesDraft([10000, 5000], "PEN", { payments: [photoPayment(5000)] }));
  expect(screen.getAllByLabelText<HTMLInputElement>("Name").map(({ value }) => value)).toEqual([
    "Typed",
    "Product 0",
    "Product 1",
  ]);
  expect(screen.getByRole("button", { name: "50%" })).toHaveAttribute("aria-pressed", "true");
  expect(photos().hasKeptTyped).toBe(true);
  expect(photos().hasEditedRead).toBe(false);
});

it("replaces the previous reading, not the hand-typed rows, and warns once something read was edited", () => {
  renderPhoto(pricesDraft([10000, 5000]));
  expect(photos().hasEditedRead).toBe(false);
  editPrice(0, "90");
  expect(photos().hasEditedRead).toBe(true);
  fillProduct(2, "Typed", "15");
  readPhotos(pricesDraft([7000]));
  expect(screen.getAllByLabelText<HTMLInputElement>("Name").map(({ value }) => value)).toEqual(["Typed", "Product 0"]);
  expect(screen.getAllByLabelText<HTMLInputElement>("Unit price").map(({ value }) => value)).toEqual(["15", "70.00"]);
  expect(photos().hasEditedRead).toBe(false);
});

it("warns before another reading drops a payment typed on a read product", () => {
  renderPhoto(pricesDraft([10000, 5000]));
  press("50%");
  expect(photos().hasEditedRead).toBe(false);
  fireEvent.change(screen.getAllByLabelText("Paid")[0], { target: { value: "30" } });
  expect(photos().hasEditedRead).toBe(true);
});

it("takes back only what the photos filled when they are removed", async () => {
  const action = renderPhoto(pricesDraft([10000, 5000], "PEN", { payments: [photoPayment(5000)] }));
  editPrice(1, "60");
  act(() => photos().onClear());
  expect(screen.getAllByLabelText<HTMLInputElement>("Name").map(({ value }) => value)).toEqual(["Product 1"]);
  expect(screen.getByRole("button", { name: "Nothing" })).toHaveAttribute("aria-pressed", "true");
  save();
  expect(action).not.toHaveBeenCalled();
  expect(screen.getByText(orders.validation.storeRequired)).toBeInTheDocument();
});

it("does not save while photos are being read", () => {
  const action = renderManualForm();
  fillProduct(0, "One", "40");
  act(() => photos().onReadingChange(true));
  expect(screen.getAllByRole("button", { name: orders.products.save })[0]).toBeDisabled();
  fireEvent.submit(document.querySelector("form")!);
  expect(action).not.toHaveBeenCalled();
});

it("marks what the photos did not say", () => {
  renderPhoto(
    pricesDraft([10000], "PEN", {
      currency: { value: "PEN", source: "assumed" },
      orderDate: { value: "2026-07-20", source: "assumed" },
    }),
  );
  expect(screen.getAllByText(orders.products.form.guessed)).toHaveLength(2);
  expect(screen.getAllByText(orders.products.form.guessedHint)).toHaveLength(2);
});

it("warns when the photos are in another currency than the one chosen by hand", () => {
  renderManualForm();
  fireEvent.click(document.getElementById("purchase-currency")!);
  fireEvent.click(screen.getByRole("option", { name: "USD" }));
  readPhotos(pricesDraft([10000], "PEN"));
  expect(screen.getByText(/The photos say PEN/)).toBeInTheDocument();
});

it("asks for a total only when the photos bring neither it nor every price", async () => {
  renderPhoto(unpricedPhoto(0, [8000, null], { totalCost: { value: null, source: null } }));
  save();
  expect(screen.getByLabelText(/^Total /)).toHaveAttribute("aria-invalid", "true");
  editPrice(1, "20");
  expect(screen.queryByLabelText(/^Total /)).toBeNull();
  save();
  expect(await savedProducts()).toMatchObject([{ lineTotal: 8000 }, { lineTotal: 2000 }]);
});

it("does not let a product the photos could not name pass unnoticed", async () => {
  const draft = pricesDraft([10000, 5000]);
  draft.groups[0].products[0].name = "";
  renderPhoto(draft);
  save();
  expect(screen.getAllByLabelText("Name")[0]).toHaveAttribute("aria-invalid", "true");
  expect(db.$transaction).not.toHaveBeenCalled();
  fireEvent.change(screen.getAllByLabelText("Name")[0], { target: { value: "Recovered" } });
  save();
  expect(await savedProducts()).toMatchObject([{ name: "Recovered", lineTotal: 10000 }, { lineTotal: 5000 }]);
});

it("discards the draft when the account changed under it", async () => {
  renderManualForm(vi.fn<FormAction>(async () => ({ success: false, error: "account_changed" })));
  fillProduct(0, "Private figure", "40");
  save();
  expect(await screen.findByText(orders.create.draftAccountChanged)).toBeInTheDocument();
  expect(screen.queryByDisplayValue("Private figure")).toBeNull();
});

it("shows and edits what was paid inside the mobile sheet", ({ onTestFinished }) => {
  stubPhone(onTestFinished);
  renderPhoto(pricesDraft([10000, 5000]));
  press("20%");
  expect(screen.getByRole("button", { name: /Product 0/ })).toHaveTextContent(/20\.00 PEN paid \(20%\)/);
  press(/Product 0/);
  const sheet = within(screen.getByRole("dialog"));
  const paid = sheet.getByLabelText(/^Paid/);
  expect(paid).toHaveValue("20.00");
  fireEvent.change(paid, { target: { value: "35" } });
  fireEvent.click(sheet.getByText(orders.create.addProduct.save));
  expect(screen.getByRole("button", { name: /Product 0/ })).toHaveTextContent(/35\.00 PEN paid/);
  expect(screen.getByText("Custom")).toBeInTheDocument();
});

it("offers no photos and no paid column while editing", () => {
  panel.props = null;
  renderEdit();
  expect(panel.props).toBeNull();
  expect(screen.queryByText(orders.products.form.paidQuestion)).toBeNull();
});
