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
