import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import orders from "@/i18n/locales/en/orders.json";
import common from "@/i18n/locales/en/common.json";
import { writeManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import ProductForm from "../share/ProductForm";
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
vi.mock("@/components/core/DatePickerInput", () => ({ default: () => null }));
vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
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

it("keeps a recognized PEN 180 total for PEN 200 in manual lines", () => {
  writeManualPrefillStash("u", buildDraft(), VALID_CUID);
  const action = vi.fn().mockReturnValue(new Promise(() => {}));
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common }}>
      <ProductForm
        action={action}
        userId="u"
        today={new Date("2026-08-01")}
        returnTo="/en/orders"
        stores={[{ id: VALID_CUID, name: "Pop Dealer" }]}
        productTypes={[]}
        baseCurrencyCode="PEN"
      />
    </NextIntlClientProvider>,
  );
  fireEvent.submit(screen.getByDisplayValue("Gojo").closest("form")!);
  expect(Number(action.mock.calls[0][1].get("totalCost"))).toBe(180);
  expect(
    JSON.parse(action.mock.calls[0][1].get("items")).map((line: { unitPrice: string }) => Number(line.unitPrice)),
  ).toEqual([100, 100]);
});

function renderManualForm(action = vi.fn().mockReturnValue(new Promise(() => {}))) {
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders, common }}>
      <ProductForm
        action={action}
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

it("saves the typed products and the deposit paid at purchase in one submit", () => {
  const action = renderManualForm();
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.change(screen.getByLabelText("Unit price"), { target: { value: "40.50" } });
  fireEvent.click(screen.getByRole("button", { name: "Deposit" }));
  fireEvent.change(screen.getByLabelText(/Amount/), { target: { value: "10" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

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

it("previews the automatic split of a deposit and leaves it to the server when untouched", () => {
  const action = fillTwoProductsWithDeposit("60");
  const split = document.querySelector("[data-initial-payment-split]")!;
  expect(split.getAttribute("data-initial-payment-split")).toBe("automatic");
  const amounts = [...split.querySelectorAll("[data-split-line]")].map((line) => line.textContent);
  expect(amounts[0]).toMatch(/40\.00/);
  expect(amounts[1]).toMatch(/20\.00/);

  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);
  const data = action.mock.calls[0][1] as FormData;
  expect(Number(data.get("initialPaymentAmount"))).toBe(60);
  expect(data.get("initialPaymentLines")).toBeNull();
});

it("sends the collector's manual split of the deposit, product by product", () => {
  const action = fillTwoProductsWithDeposit("60");
  fireEvent.click(screen.getByRole("switch", { name: "Split manually" }));
  // Manual mode starts from the automatic proposal.
  expect(screen.getByLabelText("Deposit amount for Kingdom 23")).toHaveValue("40.00");
  fireEvent.change(screen.getByLabelText("Deposit amount for Kingdom 23"), { target: { value: "10" } });
  fireEvent.change(screen.getByLabelText("Deposit amount for Gojo figure"), { target: { value: "50" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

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
  const action = renderManualForm(vi.fn().mockResolvedValue({ success: true }));
  fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Kingdom 23" } });
  fireEvent.change(screen.getByLabelText("Unit price"), { target: { value: "40" } });
  fireEvent.click(screen.getAllByRole("button", { name: "Save" })[0]);

  await waitFor(() => expect(replaceMock).toHaveBeenCalledWith("/en/orders?view=pending"));
  expect(action).toHaveBeenCalledTimes(1);
  expect(addToastMock).toHaveBeenCalledWith("Product added.", { variant: "success" });
});
