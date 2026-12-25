import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import QuickArrivalModal from "../QuickArrivalModal";

const { getSettlementContextActionMock } = vi.hoisted(() => ({
  getSettlementContextActionMock: vi.fn(),
}));

vi.mock("@/app/[locale]/(app)/_actions/settlementActions", () => ({
  getSettlementContextAction: getSettlementContextActionMock,
}));

// The values are serialized into the returned string on purpose: several of this modal's strings
// exist only to state a quantity or an order code, and a mock that dropped the interpolations
// would let the component pass the wrong ones (or none) without any test noticing.
vi.mock("next-intl", () => ({
  useLocale: () => "es",
  useTranslations: () => {
    const t = (key: string, values?: Record<string, unknown>) =>
      values && Object.keys(values).length > 0 ? `${key}|${JSON.stringify(values)}` : key;
    t.rich = (key: string, { strong: _strong, ...values }: Record<string, unknown>) => t(key, values);
    t.has = () => true;
    return t;
  },
}));

// A native date field in place of the calendar popup: these tests only need to change the day.
vi.mock("@/components/core/DatePickerInput", () => ({
  default: ({ id, value, onChange }: { id: string; value: Date | null; onChange: (date: Date | null) => void }) => (
    <input
      id={id}
      data-testid={id}
      type="date"
      value={value ? value.toLocaleDateString("en-CA") : ""}
      onChange={(event) => onChange(event.target.value ? new Date(`${event.target.value}T00:00:00`) : null)}
    />
  ),
}));

type MockModalAction = { label: string; onClick: () => void; disabled?: boolean };

// Same shell stub the other modal tests use: exercise this component's own markup and actions
// without the adaptive dialog/sheet machinery.
vi.mock("@/components/modules/Modal/Modal", () => ({
  default: ({
    isOpen,
    subtitle,
    children,
    primaryAction,
    secondaryAction,
  }: {
    isOpen: boolean;
    subtitle?: string;
    children: ReactNode;
    primaryAction: MockModalAction;
    secondaryAction: MockModalAction;
  }) =>
    isOpen ? (
      <div>
        <p data-testid="modal-subtitle">{subtitle}</p>
        {children}
        <button type="button" onClick={primaryAction.onClick} disabled={primaryAction.disabled}>
          {primaryAction.label}
        </button>
        <button type="button" onClick={secondaryAction.onClick}>
          {secondaryAction.label}
        </button>
      </div>
    ) : null,
}));

const ITEMS = [
  { id: "product-1", name: "Nendoroid Miku", quantity: 1 },
  { id: "product-2", name: "Kingdom 23", quantity: 3 },
];

type Plan = { kind: "nothingToSettle" } | { kind: "computedFull"; amountMinor: number; appliedUnassignedMinor: number };

function context(orderId: string, amountMinor: number, currencyCode = "PEN", version = "a") {
  const plan: Plan = amountMinor
    ? { kind: "computedFull", amountMinor, appliedUnassignedMinor: 0 }
    : { kind: "nothingToSettle" };
  return {
    orderId,
    currencyCode,
    previewVersion: version.repeat(64),
    closesOrder: true,
    unassignedMinor: 0,
    plan,
    defaultChecked: amountMinor > 0,
  };
}
const preview = (...contexts: ReturnType<typeof context>[]) => ({ ok: true, contexts });

function renderModal(overrides: Partial<React.ComponentProps<typeof QuickArrivalModal>> = {}) {
  const onSubmit = vi.fn();
  const onClose = vi.fn();
  const props = { isOpen: true, onClose, subtitle: "AmiAmi", items: ITEMS, locale: "es", onSubmit, ...overrides };
  const view = render(<QuickArrivalModal {...props} />);
  return { onSubmit, onClose, rerender: (next: object) => view.rerender(<QuickArrivalModal {...props} {...next} />) };
}

const paidCheckbox = () => screen.findByRole("checkbox", { name: "settlement.checkboxLabel" });
const confirmArrival = async () => {
  const button = screen.getByRole("button", { name: /^confirm/ });
  await waitFor(() => expect(button).toBeEnabled());
  await userEvent.click(button);
};
async function changeArrivalDate(day: string) {
  const calls = getSettlementContextActionMock.mock.calls.length;
  fireEvent.change(screen.getByTestId("quick-arrival-received"), { target: { value: day } });
  await waitFor(() => expect(getSettlementContextActionMock).toHaveBeenCalledTimes(calls + 1));
  await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
}

beforeEach(() => {
  vi.clearAllMocks();
  getSettlementContextActionMock.mockResolvedValue(preview(context("product-1", 5000), context("product-2", 3000)));
});

describe("QuickArrivalModal products", () => {
  it("lists what arrived with its quantity and nothing to pick again", async () => {
    renderModal();

    expect(screen.getByTestId("modal-subtitle")).toHaveTextContent("AmiAmi");
    const [first, second] = screen.getAllByRole("listitem");
    expect(first).toHaveTextContent(/^Nendoroid Miku$/);
    expect(second).toHaveTextContent("Kingdom 23×3");
    await paidCheckbox();
    // The payment is the only question left.
    expect(screen.getAllByRole("checkbox")).toHaveLength(1);
  });

  it("sends every listed product and nothing about shipping", async () => {
    const { onSubmit, onClose } = renderModal();
    await paidCheckbox();
    await confirmArrival();

    expect(onSubmit).toHaveBeenCalledTimes(1);
    const payload = onSubmit.mock.calls[0][0];
    expect(payload.productIds).toEqual(["product-1", "product-2"]);
    expect(Object.keys(payload).sort()).toEqual([
      "productIds",
      "receivedDate",
      "settleRemainder",
      "settlementDate",
      "settlementIntents",
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("declares how many products it logs, except when it was opened from one product", () => {
    const { rerender } = renderModal();
    expect(screen.getByRole("button", { name: 'confirmCount|{"count":2}' })).toBeInTheDocument();

    rerender({ items: [ITEMS[0]] });
    expect(screen.getByRole("button", { name: 'confirmCount|{"count":1}' })).toBeInTheDocument();

    rerender({ items: [ITEMS[0]], orderId: ITEMS[0].id });
    expect(screen.getByRole("button", { name: "confirm" })).toBeInTheDocument();
  });

  it("does not log an arrival without its date", async () => {
    const { onSubmit } = renderModal();
    await paidCheckbox();
    fireEvent.change(screen.getByTestId("quick-arrival-received"), { target: { value: "" } });
    await userEvent.click(screen.getByRole("button", { name: /^confirm/ }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText("validation.receivedRequired")).toBeInTheDocument();
  });
});

describe("QuickArrivalModal payment", () => {
  it("asks for the preview of each product once, whatever array the launcher hands over", async () => {
    const { rerender } = renderModal();
    await paidCheckbox();
    rerender({ items: ITEMS.map((item) => ({ ...item })) });
    await new Promise((resolve) => setTimeout(resolve, 400));

    expect(getSettlementContextActionMock).toHaveBeenCalledExactlyOnceWith({
      receivedDate: expect.any(Date),
      orders: [
        { orderId: "product-1", deliveredItemIds: ["product-1"] },
        { orderId: "product-2", deliveredItemIds: ["product-2"] },
      ],
    });
  });

  it("states one total for all the products", async () => {
    renderModal();

    expect(await paidCheckbox()).toBeChecked();
    expect(screen.getByText(/settlement\.totalDated.*S\/\s80\.00/)).toBeInTheDocument();
  });

  it("states one total per currency and never adds them up", async () => {
    getSettlementContextActionMock.mockResolvedValue(
      preview(context("product-1", 5000), context("product-2", 3000, "USD")),
    );
    renderModal();
    await paidCheckbox();

    expect(screen.getByText(/50\.00\sPEN y .*30\.00\sUSD/)).toBeInTheDocument();
    expect(screen.queryByText(/80\.00/)).not.toBeInTheDocument();
  });

  it("offers no payment when nothing is owed", async () => {
    getSettlementContextActionMock.mockResolvedValue(preview(context("product-1", 0), context("product-2", 0)));
    const { onSubmit } = renderModal();
    await waitFor(() => expect(getSettlementContextActionMock).toHaveBeenCalled());
    await confirmArrival();

    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(onSubmit.mock.calls[0][0].settleRemainder).toBe(false);
  });

  it("sends the reviewed amounts and proposes the arrival date for the payment", async () => {
    getSettlementContextActionMock.mockResolvedValue(preview(context("product-1", 5000), context("product-2", 0)));
    const { onSubmit } = renderModal();
    await paidCheckbox();
    await changeArrivalDate("2026-05-02");
    await confirmArrival();

    expect(onSubmit.mock.calls[0][0]).toEqual({
      productIds: ["product-1", "product-2"],
      receivedDate: new Date("2026-05-02T00:00:00.000Z"),
      settleRemainder: true,
      settlementDate: new Date("2026-05-02T00:00:00.000Z"),
      settlementIntents: [
        { orderId: "product-1", previewVersion: "a".repeat(64), branchHint: "full" },
        { orderId: "product-2", previewVersion: "a".repeat(64), branchHint: "not_settled" },
      ],
    });
  });

  it("changes the payment date only when asked, and then keeps it apart from the arrival", async () => {
    const { onSubmit } = renderModal();
    await paidCheckbox();
    expect(screen.queryByTestId("quick-arrival-settlement-date")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "settlement.changeDate" }));
    const field = screen.getByTestId("quick-arrival-settlement-date");
    expect(field).toHaveFocus();
    expect(screen.getByText(/settlement\.total\|/)).toBeInTheDocument();
    fireEvent.change(field, { target: { value: "2026-05-10" } });
    await changeArrivalDate("2026-05-02");
    await confirmArrival();

    const payload = onSubmit.mock.calls[0][0];
    expect(payload.receivedDate).toEqual(new Date("2026-05-02T00:00:00.000Z"));
    expect(payload.settlementDate).toEqual(new Date("2026-05-10T00:00:00.000Z"));
  });

  it("keeps the payment unchecked when the arrival date changes afterwards", async () => {
    const { onSubmit } = renderModal();
    const checkbox = await paidCheckbox();
    await userEvent.click(checkbox);
    expect(screen.getByText("settlement.unpaidNotice")).toBeInTheDocument();

    for (const day of ["2026-05-02", "2026-05-01"]) {
      await changeArrivalDate(day);
      expect(checkbox).not.toBeChecked();
    }
    await confirmArrival();

    const payload = onSubmit.mock.calls[0][0];
    expect(payload.settleRemainder).toBe(false);
    expect(payload.settlementDate).toBeUndefined();
    expect(payload.receivedDate).toEqual(new Date("2026-05-01T00:00:00.000Z"));
    expect(payload.settlementIntents.every((i: { branchHint: string }) => i.branchHint === "not_settled")).toBe(true);
  });

  it("forgets the choice once the dialog is closed", async () => {
    renderModal();
    await userEvent.click(await paidCheckbox());
    await userEvent.click(screen.getByRole("button", { name: "cancel" }));

    expect(await paidCheckbox()).toBeChecked();
  });

  it("reloads a changed amount, waits for a fresh confirmation and respects the choice", async () => {
    getSettlementContextActionMock
      .mockResolvedValueOnce(preview(context("product-1", 5000)))
      .mockResolvedValue(preview(context("product-1", 6500, "PEN", "b")));
    const submit = vi.fn().mockResolvedValueOnce("STALE_PREVIEW").mockResolvedValue(undefined);
    const { onClose } = renderModal({ items: [ITEMS[0]], onSubmit: submit });

    await userEvent.click(await paidCheckbox());
    await confirmArrival();
    expect(await paidCheckbox()).not.toBeChecked();
    expect(screen.getByRole("alert")).toHaveTextContent("error.STALE_PREVIEW");
    expect(onClose).not.toHaveBeenCalled();
    expect(submit).toHaveBeenCalledTimes(1);

    await userEvent.click(await paidCheckbox());
    expect(screen.getByText(/65\.00/)).toBeInTheDocument();
    await confirmArrival();
    expect(submit.mock.calls[1][0].settlementIntents[0].previewVersion).toBe("b".repeat(64));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("clears the loading state when the preview fails", async () => {
    getSettlementContextActionMock.mockRejectedValue(new Error("boom"));
    renderModal();

    expect(screen.getByRole("status")).toHaveTextContent("settlement.loading");
    expect(screen.getByRole("button", { name: /^confirm/ })).toBeDisabled();
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });
});
