import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/contexts/ToastContext";
import { useIsMobile } from "@/hooks/useIsMobile";
import common from "@/i18n/locales/en/common.json";
import components from "@/i18n/locales/en/components.json";
import orderListing from "@/i18n/locales/en/orderListing.json";
import payProducts from "@/i18n/locales/en/payProducts.json";
import type { PayableProductsResult } from "@/lib/orders/payProducts.types";
import type { ShownStore } from "@/lib/orders/payProductsShownStore";
import { writePendingAttempt } from "@/lib/orders/paymentAttempt";
import { pressOutside } from "@/test/pressOutside";
import { PayProductsProvider, usePayProducts } from "..";
import { SLOW_READ_MS } from "../payProductsController";
import { buildReceipt, buildSeed, buildStore, PRODUCTS } from "./payProductsFixtures";

const { actions, router, capture } = vi.hoisted(() => ({
  actions: { read: vi.fn(), pay: vi.fn(), resolve: vi.fn(), undo: vi.fn() },
  router: { push: vi.fn(), refresh: vi.fn() },
  capture: vi.fn(),
}));

vi.mock("@/app/[locale]/(app)/_actions/productPaymentActions", () => ({
  payProductsAction: actions.pay,
  resolvePaymentAttemptAction: actions.resolve,
  undoPaymentAction: actions.undo,
}));
vi.mock("@/lib/orders/payableProductsRequest", () => ({ readPayableProducts: actions.read }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => router,
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("posthog-js", () => ({ default: { capture } }));
vi.mock("@/hooks/useIsMobile", () => ({ useIsMobile: vi.fn(() => false) }));

function Opener({ ids, seed }: { ids: string[]; seed?: ShownStore }) {
  const { openPayment, isPaymentOpen } = usePayProducts();
  return (
    <button
      data-open={isPaymentOpen}
      onClick={() =>
        openPayment({
          storeId: "s1",
          storeName: "Pop Dealer",
          source: "orders",
          products: ids.map((id) => ({ id, name: id })),
          seed,
        })
      }
    >
      Open
    </button>
  );
}

function renderOpener(ids: string[], seed?: ShownStore) {
  render(
    <NextIntlClientProvider
      locale="en"
      timeZone="America/Lima"
      messages={{ common, components, orderListing, payProducts }}
    >
      <ToastProvider>
        <PayProductsProvider userId="u1">
          <Opener ids={ids} seed={seed} />
        </PayProductsProvider>
      </ToastProvider>
    </NextIntlClientProvider>,
  );
  const opener = screen.getByRole("button", { name: "Open" });
  opener.focus();
  fireEvent.click(opener);
  return opener;
}

async function openPayment(ids: string[] = []) {
  const opener = renderOpener(ids);
  await waitFor(() => expect(screen.getAllByRole("checkbox").length).toBeGreaterThan(0));
  return opener;
}

const checkbox = (name: string) => screen.getByRole<HTMLInputElement>("checkbox", { name });
const amount = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name: `This payment: ${name}` });
const total = () => screen.getByTestId("payment-total").textContent?.replaceAll("\u00a0", " ");
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save payment" }));

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  vi.mocked(useIsMobile).mockReturnValue(false);
  actions.read.mockImplementation(async () => ({ ok: true, store: buildStore() }));
  actions.pay.mockImplementation(async (input) => ({
    ok: true,
    receipt: buildReceipt(input),
    replayed: false,
    progression: null,
  }));
  actions.resolve.mockResolvedValue({ status: "closed" });
  actions.undo.mockResolvedValue({ ok: true });
});

describe("opening", () => {
  // First in the file on purpose: a part fetched on demand would not be there yet.
  it("opens on the tap itself and needs nothing but the products to show the list", async () => {
    renderOpener([]);
    expect(screen.getByRole("dialog", { name: payProducts.title })).toHaveTextContent(payProducts.loading);
    await act(async () => {});
    expect(checkbox("Chopper")).toHaveFocus();
    expect(screen.getByRole("button", { name: payProducts.save })).toBeInTheDocument();
  });
});

describe.each([
  ["computer", false],
  ["phone", true],
])("paying products on a %s", (_name, isMobile) => {
  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
  });

  it("fills in everything left when ticked, adds it up and records it", async () => {
    const opener = await openPayment();
    fireEvent.click(checkbox("Chopper"));
    fireEvent.click(checkbox("Going Merry"));
    expect(amount("Chopper").value).toBe("150.00");
    expect(screen.getAllByText("Will be fully paid")).toHaveLength(2);
    fireEvent.change(amount("Chopper"), { target: { value: "50" } });
    expect(total()).toBe("S/ 150.00 PEN");
    save();
    await screen.findByRole("button", { name: "Undo" });
    expect(opener.dataset.open).toBe("false");
    expect(actions.pay.mock.calls[0][0]).toMatchObject({
      storeId: "s1",
      currencyCode: "PEN",
      paymentDate: "2026-12-23",
      lines: [
        { productId: "a", amountMinor: 5000, balanceMinor: 15000 },
        { productId: "b", amountMinor: 10000, balanceMinor: 10000 },
      ],
    });
    expect(screen.getByText(/You paid Pop Dealer/)).toHaveTextContent(
      "You paid Pop Dealer S/ 150.00 PEN for 2 products.",
    );
    expect(router.refresh).toHaveBeenCalled();
  });

  it("ignores a press outside: no question, and what was typed stays", async () => {
    const opener = await openPayment(["a", "b"]);
    fireEvent.change(amount("Chopper"), { target: { value: "50" } });
    await pressOutside(isMobile ? "touch" : "mouse");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(opener.dataset.open).toBe("true");
    expect(amount("Chopper").value).toBe("50");
    expect(checkbox("Going Merry").checked).toBe(true);
  });

  it("asks before losing work and gives the focus back to the opener", async () => {
    const opener = await openPayment(["a", "b"]);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    const question = screen.getByRole("alertdialog", { name: "Leave without saving?" });
    expect(document.activeElement).toBe(within(question).getByRole("button", { name: "Stay" }));
    fireEvent.click(within(question).getByRole("button", { name: "Stay" }));
    expect(amount("Going Merry").value).toBe("100.00");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
    expect(opener.dataset.open).toBe("false");
  });
});

describe("the currency", () => {
  const remaining = (name: string) =>
    checkbox(name).closest("li")!.querySelector(".text-right:not(:first-child) + .text-right")!;

  it("goes with what is left when the store has several", async () => {
    await openPayment();
    expect(remaining("Chopper")).toHaveTextContent(/^S\/ 150\.00 PEN$/);
  });

  it("is only a symbol on the total and the notice when the store has one", async () => {
    const store = buildStore(PRODUCTS.filter(({ currencyCode }) => currencyCode === "PEN"));
    actions.read.mockResolvedValue({ ok: true, store });
    await openPayment(["a"]);
    expect(remaining("Chopper")).toHaveTextContent(/^150\.00$/);
    expect(total()).toBe("S/ 150.00");
    save();
    expect(await screen.findByText(/You paid Pop Dealer/)).toHaveTextContent(
      "You paid Pop Dealer S/ 150.00 for 1 product.",
    );
  });
});

describe("the rows", () => {
  it("shows which products cannot be ticked, and why", async () => {
    await openPayment(["a", "u"]);
    expect(screen.queryByRole("checkbox", { name: "Vinland Saga" })).toBeNull();
    expect(screen.getByText("Different currency: needs its own payment")).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Kingdom 24" })).toBeNull();
    expect(screen.getByText("Not selected: u (different currency).")).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Already received, no payment recorded/ })).toBeTruthy();
  });

  it("leaves for the product's page to set a price", async () => {
    await openPayment();
    fireEvent.click(screen.getByRole("link", { name: "Add a price to Kingdom 24 to pay for it" }));
    expect(router.push.mock.calls[0][0]).toContain("/en/orders?");
    expect(screen.queryByTestId("payment-total")).toBeNull();
  });

  it("ties the reason to the field and takes the collector to it", async () => {
    await openPayment(["a", "b"]);
    fireEvent.change(amount("Going Merry"), { target: { value: "100.01" } });
    save();
    const field = amount("Going Merry");
    expect(document.activeElement).toBe(field);
    expect(document.getElementById(field.getAttribute("aria-describedby")!)?.textContent).toMatch(
      /Only .*100\.00.* left\./,
    );
    expect(screen.getByText("Check “Going Merry”.")).toBeTruthy();
    expect(actions.pay).not.toHaveBeenCalled();
  });

  it("accepts a decimal comma and blocks saving a malformed amount", async () => {
    await openPayment(["a", "b"]);
    const field = amount("Chopper");
    fireEvent.change(field, { target: { value: "50,50x" } });
    save();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription();
    expect(actions.pay).not.toHaveBeenCalled();

    fireEvent.change(field, { target: { value: "50,50" } });
    save();
    await waitFor(() => expect(actions.pay).toHaveBeenCalledOnce());
    expect(actions.pay.mock.calls[0][0].lines).toContainEqual({
      productId: "a",
      amountMinor: 5050,
      balanceMinor: 15000,
    });
  });

  it("goes from the amount to the save button with Enter, without saving", async () => {
    await openPayment(["a"]);
    fireEvent.keyDown(amount("Chopper"), { key: "Enter" });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Save payment" }));
    expect(actions.pay).not.toHaveBeenCalled();
    fireEvent.keyDown(amount("Chopper"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(actions.pay).toHaveBeenCalledTimes(1));
  });
});

describe("a payment recovered after a reload", () => {
  const KEY = "7b0f0c1e-3a52-4a53-9a57-0d8f8f0b7a11";
  beforeEach(() => writePendingAttempt("u1", { key: KEY, storeId: "s1" }));

  it("is announced without the store name nobody kept, and can be undone", async () => {
    const receipt = buildReceipt({
      key: KEY,
      storeId: "s1",
      currencyCode: "PEN",
      paymentDate: "2026-12-23",
      lines: [{ productId: "a", amountMinor: 15000, balanceMinor: 15000 }],
    });
    actions.resolve.mockResolvedValue({ status: "recorded", receipt });
    renderOpener([]);
    expect(await screen.findByText(/^Your earlier payment of .*150\.00.* was saved: 1 product\.$/)).toBeTruthy();
    // A press right after the screen closes is taken for one meant for it.
    await waitFor(() => {
      fireEvent.click(screen.getByRole("button", { name: "Undo" }));
      expect(actions.undo).toHaveBeenCalledWith({ key: KEY, userId: "u1" });
    });
  });

  it("says over the list when it was not saved", async () => {
    renderOpener([]);
    expect(await screen.findByText(payProducts.earlierNotSaved)).toBeTruthy();
  });
});

describe("the list", () => {
  it("leaves what was already received out of the debt and names it apart", async () => {
    await openPayment();
    const dialog = screen.getByRole("dialog", { name: payProducts.title });
    const text = () => dialog.textContent?.replaceAll("\u00a0", " ");
    // PEN owes 304.00 as the server sends it, of which 54.00 were received with no payment recorded.
    expect(text()).toContain("S/ 250.00 PEN and $24.00 USD left to pay");
    expect(text()).toContain("S/ 54.00 PEN with no payment recorded");
    expect(text()).not.toContain("304.00");
    // The unassigned money notice counts debt the same way: 250.00 owed less 30.00 unassigned.
    expect(screen.getByText(/unassigned/).textContent?.replaceAll("\u00a0", " ")).toContain("220.00");
  });

  it("mentions unassigned money only in the currency being paid", async () => {
    const store = buildStore();
    store.currencies[1].unassignedMinor = 700;
    actions.read.mockResolvedValue({ ok: true, store });
    await openPayment();
    const notices = () => screen.queryAllByText(/unassigned/).map((notice) => notice.textContent);
    expect(notices()).toHaveLength(2);
    fireEvent.click(checkbox("Chopper"));
    expect(notices()).toHaveLength(1);
    expect(notices()[0]).toContain("PEN");
  });

  it("does not keep filtering once the search field is gone", async () => {
    const extra = Array.from({ length: 10 }, (_, index) => ({
      ...PRODUCTS[1],
      id: `x${index}`,
      name: `Extra ${index}`,
    }));
    const long = [...PRODUCTS, ...extra];
    actions.read.mockResolvedValueOnce({ ok: true, store: buildStore(long) });
    actions.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "x0", reason: "ALREADY_PAID" }],
    });
    await openPayment(["x0"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "extra 0" } });
    expect(screen.queryByRole("checkbox", { name: "Chopper" })).toBeNull();
    actions.read.mockResolvedValue({
      ok: true,
      store: buildStore(long.filter(({ id }) => id !== "x0" && id !== "x1")),
    });
    save();
    fireEvent.click(await screen.findByRole("button", { name: "Review" }));
    await waitFor(() => expect(checkbox("Chopper")).toBeTruthy());
    expect(screen.queryByRole("searchbox")).toBeNull();
  });
});

describe.each([
  ["computer", false],
  ["phone", true],
])("opening from the list on a %s", (_name, isMobile) => {
  let answer = (_result: PayableProductsResult) => {};
  const arrive = (products = PRODUCTS) => act(async () => answer({ ok: true, store: buildStore(products) }));
  const without = (...ids: string[]) => PRODUCTS.filter(({ id }) => !ids.includes(id));
  const rowNames = () =>
    [...document.querySelectorAll<HTMLElement>("[data-product-id]")].map((row) => row.dataset.productId);

  beforeEach(() => {
    vi.mocked(useIsMobile).mockReturnValue(isMobile);
    actions.read.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
  });

  it("shows the products on the tap itself, ready to use, with nothing loading", async () => {
    renderOpener(["b"], buildSeed());
    expect(amount("Going Merry").value).toBe("100.00");
    expect(screen.queryByText(payProducts.loading)).toBeNull();
    fireEvent.click(checkbox("Chopper"));
    expect(total()).toBe("S/ 250.00 PEN");
    await act(async () => {});
    expect(checkbox("Chopper")).toBeChecked();
  });

  it("gives the focus to a product, not to the close button", async () => {
    renderOpener([], buildSeed());
    await act(async () => {});
    if (!isMobile) expect(checkbox("Chopper")).toHaveFocus();
    expect(screen.getByRole("button", { name: "Close" })).not.toHaveFocus();
  });

  it("keeps the field being written, its text and its place when the read lands", async () => {
    renderOpener(["b"], buildSeed(without("a", "r")));
    const field = amount("Going Merry");
    field.focus();
    fireEvent.change(field, { target: { value: "35" } });
    await arrive();
    expect(amount("Going Merry")).toBe(field);
    expect(field).toHaveFocus();
    expect(field.value).toBe("35");
    expect(rowNames()).toEqual(["b", "n", "u", "a", "r"]);
  });

  it("keeps the focus in the row when the product can no longer be paid", async () => {
    renderOpener(["b"], buildSeed());
    amount("Going Merry").focus();
    await arrive(without("b"));
    expect(screen.queryByRole("textbox", { name: "This payment: Going Merry" })).toBeNull();
    // Its own row, which says what happened to it. Never another product's field.
    expect(document.activeElement).toBe(document.querySelector('[data-product-id="b"]'));
    expect(document.activeElement).toHaveTextContent(payProducts.settled);
    expect(screen.getByText(payProducts.settled)).toBeInTheDocument();
    expect(rowNames()).toEqual(["a", "b", "n", "u", "r"]);
  });

  it("keeps the focus in the row when its balance changes and nothing else can be ticked", async () => {
    renderOpener(["b"], buildSeed(without("a", "u", "r")));
    amount("Going Merry").focus();
    await arrive([{ ...PRODUCTS[1], balanceMinor: 9000 }, PRODUCTS[2]]);
    expect(document.activeElement).toBe(document.querySelector('[data-product-id="b"]'));
    expect(document.activeElement?.tagName).toBe("LI");
  });

  it("keeps the day pressed in the calendar, even if it was already the selected one", async () => {
    renderOpener(["b"], buildSeed());
    fireEvent.click(document.querySelector<HTMLElement>('button[aria-haspopup="dialog"]')!);
    fireEvent.click(await screen.findByRole("button", { name: /December 23.*selected/ }));
    await act(async () => answer({ ok: true, store: { ...buildStore(PRODUCTS), today: "2026-12-24" } }));
    save();
    expect(actions.pay.mock.calls[0][0].paymentDate).toBe("2026-12-23");
  });

  it("does not move the rows a search left on screen when the read lands", async () => {
    renderOpener(["a"], buildSeed(PRODUCTS, { hasSearch: true }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "merry" } });
    expect(rowNames()).toEqual(["a", "b"]);
    await arrive(
      PRODUCTS.map((product) =>
        product.id === "a"
          ? { ...product, balanceMinor: 9000 }
          : product.id === "u"
            ? { ...product, name: "Merry Christmas" }
            : product,
      ),
    );
    expect(checkbox("Chopper")).not.toBeChecked();
    expect(rowNames()).toEqual(["a", "b"]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "merr" } });
    expect(rowNames()).toEqual(["b", "u"]);
  });

  it("titles what a search leaves, not what it hides", async () => {
    renderOpener([], buildSeed(PRODUCTS, { hasSearch: true }));
    await arrive(receive("a"));
    expect(headings()[0]).toBe(`${payProducts.mixedHeading} · 4`);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "merry" } });
    expect(rowNames()).toEqual(["b"]);
    expect(headings()).toEqual([]);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "chopper" } });
    expect(headings()).toEqual([`${payProducts.receivedHeading} · 1`]);
  });

  it("says that nothing matches below the rows, so its going away moves none", async () => {
    renderOpener(["b"], buildSeed(without("a"), { hasSearch: true }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    const row = document.querySelector('[data-product-id="b"]')!;
    const position = row.compareDocumentPosition(screen.getByText(payProducts.loading));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("stops saying that it loads once the read has failed", async () => {
    renderOpener([], buildSeed(without("a"), { hasSearch: true }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "chopper" } });
    await act(async () => answer({ ok: false, error: "server_error" }));
    expect(screen.queryByText(payProducts.loading)).toBeNull();
    expect(screen.getByText(payProducts.noMatches)).toBeInTheDocument();
  });

  it("does not file an undone receipt under what was received", async () => {
    renderOpener([], buildSeed());
    await arrive(
      PRODUCTS.map((product) =>
        product.id === "r" ? { ...product, isReceived: false, deliveryState: "open" as const } : product,
      ),
    );
    expect(rowNames()).toEqual(["a", "b", "n", "u", "r"]);
    // Its own heading stays, so nothing moves, and says what is true now.
    expect(headings()).toEqual([`${payProducts.pendingHeading} · 1`]);
  });

  const headings = () => screen.queryAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
  const receive = (...ids: string[]) =>
    PRODUCTS.map((product) =>
      ids.includes(product.id) ? { ...product, isReceived: true, deliveryState: "delivered" as const } : product,
    );

  it("titles the first products once one of them is received, and keeps what was being written", async () => {
    renderOpener(["b"], buildSeed());
    expect(headings()).toEqual([`${payProducts.receivedHeading} · 1`]);
    const field = amount("Going Merry");
    field.focus();
    fireEvent.change(field, { target: { value: "35" } });
    await arrive(receive("a"));
    expect(headings()).toEqual([`${payProducts.mixedHeading} · 4`, `${payProducts.receivedHeading} · 1`]);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe("35");
  });

  it("titles them as received when all of them are", async () => {
    renderOpener([], buildSeed(without("r", "n", "u")));
    await arrive(receive("a", "b").filter(({ id }) => id === "a" || id === "b"));
    expect(headings()).toEqual([`${payProducts.receivedHeading} · 2`]);
  });

  it("does not say that it loads when the session ended and nothing is being read", async () => {
    renderOpener(["b"], buildSeed(PRODUCTS, { hasSearch: true }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    actions.pay.mockResolvedValueOnce({ ok: false, error: "unauthorized" });
    save();
    await act(async () => {});
    expect(screen.getByText(payProducts.loading)).toBeInTheDocument();
    await act(async () => answer({ ok: false, error: "unauthorized" }));
    expect(screen.queryByText(payProducts.loading)).toBeNull();
    expect(screen.getByText(payProducts.noMatches)).toBeInTheDocument();
  });

  it("does not count as unrecorded what was paid meanwhile", async () => {
    renderOpener([], buildSeed());
    await arrive(without("r"));
    expect(screen.getByRole("heading", { name: `${payProducts.receivedHeading} · 0` })).toBeInTheDocument();
  });

  it("does not show a figure that would change, but keeps its room", async () => {
    renderOpener([], buildSeed(without("a"), { areFiguresKnown: false }));
    // The phone's sheet also names itself with the subtitle, in a copy only screen readers get.
    const figure = () => screen.getAllByText(/left to pay/).at(-1);
    expect(figure()).toHaveClass("invisible");
    expect(screen.getByText(/unassigned/).closest("p")).toHaveClass("invisible");
    await arrive();
    expect(figure()).not.toHaveClass("invisible");
    expect(screen.getByText(/unassigned/).closest("p")).not.toHaveClass("invisible");
  });

  it("puts a notice nobody expected below the rows, so none of them moves", async () => {
    const seed = buildSeed();
    const settled = seed.figures.map((figure) => ({ ...figure, unassignedMinor: 0 }));
    renderOpener([], { ...seed, figures: settled, reservedFigures: settled });
    expect(screen.queryByText(/unassigned/)).toBeNull();
    await arrive();
    const rows = [...document.querySelectorAll("[data-product-id]")];
    const position = rows.at(-1)!.compareDocumentPosition(screen.getByText(/unassigned/));
    expect(position & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("announces the read only when it is slow", async () => {
    vi.useFakeTimers();
    try {
      renderOpener([], buildSeed());
      await act(async () => vi.advanceTimersByTime(SLOW_READ_MS - 1));
      expect(screen.queryByText(payProducts.loading)).toBeNull();
      await act(async () => vi.advanceTimersByTime(1));
      expect(screen.getByText(payProducts.loading)).toHaveAttribute("role", "status");
      await arrive();
      expect(screen.queryByText(payProducts.loading)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("says when the list could not be completed and offers another try, over what was written", async () => {
    renderOpener(["b"], buildSeed(without("a")));
    fireEvent.change(amount("Going Merry"), { target: { value: "35" } });
    await act(async () => answer({ ok: false, error: "server_error" }));
    expect(screen.getAllByText(payProducts.refreshFailed)).toHaveLength(2);
    expect(amount("Going Merry").value).toBe("35");
    fireEvent.click(screen.getByRole("button", { name: payProducts.retry }));
    expect(screen.queryByText(payProducts.refreshFailed)).toBeNull();
    await arrive();
    expect(checkbox("Chopper")).toBeInTheDocument();
    expect(amount("Going Merry").value).toBe("35");
  });

  it("says both that it was not saved and what changed, as one problem", async () => {
    actions.pay.mockResolvedValueOnce({ ok: false, error: "validation" });
    renderOpener(["a"], buildSeed());
    save();
    await act(async () => {});
    await arrive(PRODUCTS.map((product) => (product.id === "a" ? { ...product, balanceMinor: 9000 } : product)));
    const both = `${payProducts.notSaved} ${payProducts.changed.replace("{names}", "Chopper")}`;
    expect(screen.getAllByText(both).length).toBeGreaterThan(0);
  });

  it("does not claim that nothing matches while products may still arrive", async () => {
    renderOpener([], buildSeed(without("a"), { hasSearch: true }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "chopper" } });
    expect(screen.queryByText(payProducts.noMatches)).toBeNull();
    await arrive();
    expect(checkbox("Chopper")).toBeInTheDocument();
  });
});

describe("the other phases", () => {
  it("tells an ended session apart from a store with nothing to pay", async () => {
    actions.read.mockResolvedValue({ ok: false, error: "unauthorized" });
    renderOpener([]);
    expect(await screen.findByText("Your session ended. Sign in again to continue.")).toBeTruthy();
  });

  it("does not claim a payment was not saved when it could not check", async () => {
    actions.pay.mockRejectedValueOnce(new Error("network"));
    actions.resolve.mockResolvedValueOnce({ status: "unverified" });
    await openPayment(["a"]);
    save();
    expect(await screen.findByText(/^We don't know if your payment was saved/)).toBeTruthy();
    expect(screen.queryByText(/wasn't saved/)).toBeNull();
  });

  it("freezes the list while saving", async () => {
    actions.pay.mockImplementation(() => new Promise(() => {}));
    await openPayment(["a"]);
    save();
    const button = await screen.findByRole("button", { name: "Saving…" });
    expect(document.activeElement).toBe(button);
    expect(amount("Chopper").closest("[inert]")).not.toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    fireEvent.click(button);
    expect(screen.getByRole("button", { name: "Saving…" })).toBeTruthy();
    expect(actions.pay).toHaveBeenCalledTimes(1);
  });

  it("names what changed and makes the collector tick it again", async () => {
    actions.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "a", reason: "BALANCE_CHANGED" }],
    });
    await openPayment(["a", "b"]);
    save();
    const question = await screen.findByRole("alertdialog", { name: "Something changed. Nothing was saved." });
    expect(within(question).getByText("Chopper")).toBeTruthy();
    expect(within(question).getByText("has a different amount left")).toBeTruthy();
    fireEvent.click(within(question).getByRole("button", { name: "Review" }));
    await waitFor(() => expect(checkbox("Chopper").checked).toBe(false));
    expect(checkbox("Going Merry").checked).toBe(true);
    expect(capture).toHaveBeenCalledWith("store_payment_conflict_shown", { store_id: "s1", conflicts_count: 1 });
  });

  it("says it does not know while it checks, and keeps the selection if it was not saved", async () => {
    let answer = (_value: unknown) => {};
    actions.pay.mockRejectedValueOnce(new Error("network"));
    actions.resolve.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    await openPayment(["a"]);
    save();
    await screen.findByText("We don't know if it was saved. We're checking.");
    await act(async () => answer({ status: "closed" }));
    expect(screen.getByText("It wasn't saved. Your selection is still here.")).toBeTruthy();
    expect(amount("Chopper").value).toBe("150.00");
  });

  it("takes the payment back from the notice, and still knows where it was opened from", async () => {
    // The phone sheet, which does not give the focus back by itself.
    vi.mocked(useIsMobile).mockReturnValue(true);
    const opener = await openPayment(["a"]);
    save();
    const undo = await screen.findByRole("button", { name: "Undo" });
    await act(() => new Promise((resolve) => setTimeout(resolve, 650)));
    fireEvent.click(undo);
    await screen.findByText("Payment undone.");
    expect(actions.undo).toHaveBeenCalledWith({ key: actions.pay.mock.calls[0][0].key, userId: "u1" });
    expect(amount("Chopper").value).toBe("150.00");
    amount("Chopper").focus();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(opener));
  });
});
