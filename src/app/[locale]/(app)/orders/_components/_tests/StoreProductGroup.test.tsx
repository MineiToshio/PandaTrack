import posthog from "posthog-js";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import common from "@/i18n/locales/en/common.json";
import messages from "@/i18n/locales/en/orders.json";
import StoreProductGroup, { type ProductGroup } from "../StoreProductGroup";

const { paymentAction, toast } = vi.hoisted(() => ({ paymentAction: vi.fn(), toast: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/contexts/ToastContext", () => ({ useToast: () => ({ addToast: toast }) }));
vi.mock("@/contexts/ProgressionFeedbackContext", () => ({
  useProgressionFeedback: () => ({ announceProgression: vi.fn() }),
}));
vi.mock("@/app/[locale]/(app)/_actions/storePaymentActions", () => ({ createStorePaymentAction: paymentAction }));
vi.mock("@/app/[locale]/(app)/_actions/storeArrivalAction", () => ({ storeArrivalAction: vi.fn() }));
vi.mock("../../_actions/productLifecycleActions", () => ({
  cancelOrderAction: vi.fn(),
  reactivateOrderAction: vi.fn(),
}));
vi.mock("../../_actions/orderItemActions", () => ({ setOrderItemArrivedAction: vi.fn() }));
vi.mock("../../../deliveries/[id]/_actions/deliveryLifecycleActions", () => ({
  markDeliveredAction: vi.fn(),
  reopenDeliveryAction: vi.fn(),
}));
vi.mock("@/components/modules/QuickArrival", () => ({ QuickArrivalModal: () => null }));

const today = new Date("2026-12-12T00:00:00Z");
const group: ProductGroup = {
  store: { id: "acorn", name: "Acorn", slug: "acorn", logoUrl: null, sellerType: "RETAILER" },
  products: [
    {
      id: "pin",
      name: "Enamel pin",
      quantity: 1,
      purchaseDate: today,
      expectedDeliveryFrom: null,
      expectedDeliveryTo: null,
      currencyCode: "USD",
      paid: 300,
      balance: 700,
      isEstimated: true,
      readyAtStore: false,
      deliveryState: "open",
      cancellationDisposition: null,
    },
  ],
  debts: [],
};

function renderGroup(view: "pending" | "received" | "cancelled" = "pending") {
  return render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders: messages }}>
      <StoreProductGroup
        group={group}
        initialOpen
        view={view}
        returnTo="/en/orders?q=pin"
        today={today}
        locale="en"
        baseCurrencyCode="USD"
      />
    </NextIntlClientProvider>,
  );
}

beforeEach(() => vi.clearAllMocks());

describe("Products by store", () => {
  it("links by product name and labels each monetary figure and estimate", () => {
    renderGroup();
    const row = screen.getByRole("listitem");
    expect(within(row).getByRole("link", { name: "Enamel pin" })).toHaveAttribute(
      "href",
      "/en/orders/product/pin?returnTo=%2Fen%2Forders%3Fq%3Dpin",
    );
    for (const label of ["Purchase date", "Expected arrival", "Paid", "Balance", "Estimated amounts"]) {
      expect(within(row).getByText(label)).toBeVisible();
    }
  });

  it("gives each selectable product a checkbox named after it", () => {
    renderGroup();
    expect(screen.getByRole("checkbox", { name: "Select Enamel pin" })).toBeInTheDocument();
  });

  it("hides arrival and payment actions in the cancelled view", () => {
    renderGroup("cancelled");
    const row = screen.getByRole("listitem");
    expect(within(row).getByRole("button", { name: "Reopen" })).toBeVisible();
    expect(within(row).queryByRole("button", { name: "It arrived" })).toBeNull();
    expect(within(row).queryByRole("button", { name: "I paid the balance" })).toBeNull();
  });

  it("dismisses confirmation, patches the balance, and restores it on refusal", async () => {
    let refuse: (result: { ok: false; error: string }) => void = () => undefined;
    paymentAction.mockReturnValue(
      new Promise((resolve) => {
        refuse = resolve;
      }),
    );
    renderGroup();
    fireEvent.click(screen.getByRole("button", { name: "I paid the balance" }));
    const dialog = screen.getByRole("dialog", { name: "I paid the balance" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Record payment" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: "I paid the balance" })).toBeNull();
    expect(paymentAction).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 700,
        allocations: [{ orderId: "pin", amountMinor: 700 }],
        paymentDate: today,
      }),
    );

    await act(async () => refuse({ ok: false, error: "EXCEEDS_BALANCE" }));
    expect(screen.getByRole("button", { name: "I paid the balance" })).toBeVisible();
    expect(toast).toHaveBeenCalledWith(expect.any(String), { variant: "error" });
  });
});

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));
it("emits selection started on the first checked product", () => {
  renderGroup();
  const check = screen.getByRole("checkbox");
  fireEvent.click(check);
  fireEvent.click(check);
  expect(posthog.capture).toHaveBeenCalledTimes(1);
  expect(posthog.capture).toHaveBeenCalledWith(
    POSTHOG_EVENTS.DELIVERY.STORE_SELECTION_STARTED,
    expect.objectContaining({ store_id: "acorn" }),
  );
});
it("offers only the net PEN 60 after PEN 40 in eligible credit", () => {
  const data = {
    ...group,
    products: [{ ...group.products[0], currencyCode: "PEN", paid: 0, balance: 10000 }],
    credits: [{ currencyCode: "PEN", paymentDate: today, remainderMinor: 4000 }],
  };
  paymentAction.mockReturnValue(new Promise(() => {}));
  render(
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={{ orders: messages, common }}>
      <StoreProductGroup
        group={data}
        initialOpen
        view="pending"
        returnTo="/en/orders"
        today={today}
        locale="en"
        baseCurrencyCode="PEN"
      />
    </NextIntlClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "I paid the balance" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Record payment" }));
  expect(paymentAction).toHaveBeenCalledWith(expect.objectContaining({ amount: 6000, applyCreditMinor: 4000 }));
});
