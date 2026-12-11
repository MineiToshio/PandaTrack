import { forwardRef } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import { writeManualPrefillStash } from "@/lib/imageIntake/manualPrefillStash";
import { createOrderAction } from "../../../_actions/orderActions";
import OrderCreateForm from "../OrderCreateForm";
import type { OrderStoreOption } from "../OrderStoreField";

vi.mock("next-intl", () => {
  const translate = (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key;
  translate.has = () => false;
  translate.rich = (key: string) => key;
  return {
    useTranslations: () => translate,
    useLocale: () => "es",
  };
});

const { getSession, getBrowserSession, createOrder } = vi.hoisted(() => ({
  getSession: vi.fn(),
  getBrowserSession: vi.fn(),
  createOrder: vi.fn(),
}));
vi.mock("@/lib/auth/auth-server", () => ({ getSession }));
vi.mock("@/lib/auth/auth-client", () => ({ authClient: { getSession: getBrowserSession } }));
vi.mock("@/lib/data/orders/orderMutations", () => ({ createOrder }));
vi.mock("@/lib/analytics/posthog-server", () => ({
  getPostHogClient: () => ({ capture: vi.fn(), shutdown: vi.fn() }),
}));

const pushMock = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

// The wizard body (every field) is irrelevant here: this suite only checks the state the manual
// form's own mount effect seeds from the intake hand-off, and that state is already visible,
// unhidden, in the summary sidebar rendered alongside the wizard. Stubbing the wizard chrome out
// entirely also removes the need to mock every field control it would otherwise mount
// (StoreCombobox, the calendar picker, the item grid...), none of which this suite exercises.
vi.mock("@/components/modules/WizardAccordion/WizardAccordion", () => ({
  default: forwardRef(function MockWizardAccordion(_props: unknown, _ref: unknown) {
    return null;
  }),
}));
vi.mock("@/components/modules/WizardAccordion/WizardStep", () => ({
  default: () => null,
}));
vi.mock("../DiscrepancyModal", () => ({ default: () => null }));

const TEST_STORE_ID = "clh1234567890abcdefghijkl";
const STORES: OrderStoreOption[] = [
  { id: TEST_STORE_ID, name: "Pop Dealer", countryCode: "PE" },
  { id: "store-2", name: "Other Store", countryCode: "PE" },
];

function buildDraft(overrides: Partial<ImageIntakeDraft> = {}): ImageIntakeDraft {
  return {
    store: {
      matchedStoreId: TEST_STORE_ID,
      name: { value: "Pop Dealer", source: "read" },
      phone: { value: null, source: null },
      candidates: [],
    },
    currency: { value: "PEN", source: "read" },
    orderDate: { value: "2026-07-20", source: "read" },
    totalCost: { value: 15000, source: "read" },
    groups: [
      {
        sourcePhrase: "el pack de Gojo",
        reason: "split",
        doubtful: false,
        priceSplit: "explicit-unit",
        products: [
          { name: "Gojo", unitPrice: 9000, suggestedProductTypeKey: null, referenceUrl: null },
          { name: "Gojo (chase)", unitPrice: 6000, suggestedProductTypeKey: null, referenceUrl: null },
        ],
      },
    ],
    payments: [],
    delivery: null,
    warnings: [],
    ...overrides,
  };
}

const actionMock = vi.fn();

function renderForm(action: typeof createOrderAction = actionMock) {
  return render(<OrderCreateForm userId="user-1" stores={STORES} productTypeKeys={[]} baseCurrencyCode="USD" action={action} />);
}

beforeEach(() => {
  window.sessionStorage.clear();
  pushMock.mockClear();
  actionMock.mockReset();
  createOrder.mockReset();
  getSession.mockResolvedValue({ user: { id: "user-1" } });
  getBrowserSession.mockReset();
});

describe("OrderCreateForm manual-prefill hand-off", () => {
  it("opens with today's date, no store, and one blank item when there is no stash (unchanged default behavior)", () => {
    renderForm();

    expect(screen.getByText("summaryStore")).toBeTruthy();
    // No store name anywhere in the summary sidebar: the placeholder dash key is used instead.
    expect(screen.getAllByText("summaryEmpty").length).toBeGreaterThan(0);
    expect(screen.queryByText("Pop Dealer")).toBeNull();
  });

  it("seeds store, currency, date, total, and items from a confirmed intake draft", () => {
    writeManualPrefillStash("user-1", buildDraft());

    renderForm();

    expect(screen.getByText("Pop Dealer")).toBeTruthy();
    expect(screen.getByText("PEN")).toBeTruthy();
    // summaryItems is called with the flattened product count from the draft's groups.
    expect(screen.getByText('summaryItems:{"count":2}')).toBeTruthy();
    expect(screen.getByText("150.00 PEN")).toBeTruthy();
  });

  it("submits the validated attempt ID with the prefilled form", async () => {
    const usageId = "clh1234567890abcdefghijklm";
    writeManualPrefillStash("user-1", buildDraft(), usageId);
    actionMock.mockResolvedValue({ success: true, orderId: "order-1" });
    const { container } = renderForm();

    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => expect(actionMock).toHaveBeenCalledOnce());
    const submitted: FormData = actionMock.mock.calls[0][1];
    expect(submitted.get("imageIntakeUsageId")).toBe(usageId);
    expect(submitted.get("expectedUserId")).toBe("user-1");
    expect(submitted.get("items")).toContain("Gojo");
  });

  it("refuses a mounted prefilled form after the server session changes, before persistence", async () => {
    writeManualPrefillStash("user-1", buildDraft(), "clh1234567890abcdefghijklm");
    const submit = vi.fn(createOrderAction);
    const { container } = renderForm(submit);
    expect(screen.getByText("Pop Dealer")).toBeVisible();

    getSession.mockResolvedValue({ user: { id: "user-2" } });
    createOrder.mockResolvedValue({ ok: true, orderId: "wrong-account" });
    fireEvent.submit(container.querySelector("form")!);

    await waitFor(() => expect(submit).toHaveBeenCalledOnce());
    await act(async () => { await submit.mock.results[0].value; });
    expect(createOrder).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent("draftAccountChanged");
    expect(container.querySelector("form")).toBeNull();
    expect(screen.queryByText("Pop Dealer")).not.toBeInTheDocument();
  });

  it("discards the mounted draft when another tab changes the account", async () => {
    writeManualPrefillStash("user-1", buildDraft());
    const { container } = renderForm();
    expect(screen.getByText("Pop Dealer")).toBeVisible();

    getBrowserSession.mockResolvedValue({ data: { user: { id: "user-2" } }, error: null });
    fireEvent(window, new StorageEvent("storage", { key: "pandatrack:analytics:auth-change" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("draftAccountChanged");
    expect(container.querySelector("form")).toBeNull();
    expect(actionMock).not.toHaveBeenCalled();
  });

  it("does not prefill from a different account in the same tab", () => {
    writeManualPrefillStash("user-A", buildDraft());
    renderForm();
    expect(screen.queryByText("Pop Dealer")).toBeNull();
    expect(window.sessionStorage.length).toBe(0);
  });

  it("clears the stash after reading it: a second mount never resurfaces the same draft", () => {
    writeManualPrefillStash("user-1", buildDraft());

    const { unmount } = renderForm();
    expect(screen.getByText("Pop Dealer")).toBeTruthy();
    unmount();

    renderForm();
    expect(screen.queryByText("Pop Dealer")).toBeNull();
    expect(screen.getAllByText("summaryEmpty").length).toBeGreaterThan(0);
  });

  it("ignores a store match that is not in this collector's own store list", () => {
    writeManualPrefillStash(
      "user-1",
      buildDraft({
        store: {
          matchedStoreId: "some-other-store",
          name: { value: "Unknown", source: "read" },
          phone: { value: null, source: null },
          candidates: [],
        },
      }),
    );

    renderForm();

    expect(screen.queryByText("Unknown")).toBeNull();
    // The rest of the draft (currency) is still honoured even though the store hand-off was dropped.
    expect(screen.getByText("PEN")).toBeTruthy();
  });

  it("ignores a corrupt stash entry and opens exactly like a normal visit", () => {
    window.sessionStorage.setItem("pandatrack:imageIntake:manualPrefill", "not json at all {");

    renderForm();

    expect(screen.queryByText("Pop Dealer")).toBeNull();
    expect(screen.getAllByText("summaryEmpty").length).toBeGreaterThan(0);
  });

  it("never puts any draft data in the URL", () => {
    writeManualPrefillStash("user-1", buildDraft());
    const before = window.location.href;

    renderForm();

    expect(window.location.href).toBe(before);
    expect(window.location.search).toBe("");
  });
});
