import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { NextIntlClientProvider } from "next-intl";
import orders from "@/i18n/locales/en/orders.json";
import common from "@/i18n/locales/en/common.json";
import { writeManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import ProductForm from "../share/ProductForm";
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
vi.mock("../../_actions/imageIntakeStoreActions", () => ({ createStoreFromIntakeAction: vi.fn() }));
vi.mock("@/components/modules/StoreCombobox", () => ({ StoreCombobox: () => null }));
vi.mock("@/components/core/DatePickerInput", () => ({ default: () => null }));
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
