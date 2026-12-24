import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next-intl", () => {
  const translate = (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key;
  // `t.rich` is what the attribution line uses; the stub renders the chunks so the link's text is
  // assertable without pulling the real message catalog into a unit test.
  translate.rich = (key: string, tags: Record<string, (chunks: string) => unknown>) =>
    tags.link ? tags.link(key) : key;
  // The group cards resolve category names through `useStoreProductTypeName`, which asks the
  // namespace whether it holds a key before reading it.
  translate.has = () => true;
  return {
    useTranslations: () => translate,
    useLocale: () => "es",
  };
});

vi.mock("posthog-js", () => ({ default: { capture: vi.fn() } }));

const fetchTodayRateMock = vi.fn();
vi.mock("@/lib/fx/exchangeRates", () => ({
  fetchTodayRate: (from: string, to: string) => fetchTodayRateMock(from, to),
}));

import type { ImageIntakeDraft } from "@/lib/imageIntake/draftSchema";
import IntakeReviewScreen from "../IntakeReviewScreen";

function field<T>(value: T | null, source: "read" | "assumed" | null) {
  return { value, source };
}

function buildDraft(overrides: Partial<ImageIntakeDraft> = {}): ImageIntakeDraft {
  return {
    store: {
      matchedStoreId: "clh1234567890abcdefghijkl",
      name: field("Pop Dealer", "read"),
      phone: field(null, null),
      candidates: [],
    },
    currency: field("PEN", "read"),
    orderDate: field("2026-07-20", "read"),
    totalCost: field(48000, "read"),
    groups: [
      {
        sourcePhrase: "el pack chase de Gojo",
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

const STORE_OPTIONS = [{ id: "clh1234567890abcdefghijkl", name: "Pop Dealer" }];

/** Stands in for the live catalog the page reads and hands to the group cards. */
const PRODUCT_TYPE_KEYS = ["figures", "manga"];

/** The draft fixture is priced in PEN, so this base makes every default render a same-currency one. */
const BASE_CURRENCY = "PEN";

function renderScreen(draft: ImageIntakeDraft, baseCurrencyCode = BASE_CURRENCY) {
  return render(
    <IntakeReviewScreen
      initialDraft={draft}
      baseCurrencyCode={baseCurrencyCode}
      storeOptions={STORE_OPTIONS}
      productTypeKeys={PRODUCT_TYPE_KEYS}
      isSaving={false}
      onSave={vi.fn()}
      onManualClick={vi.fn()}
      spentPhotoCount={2}
      remainingPhotos={null}
      onAddProductSheet={vi.fn()}
    />,
  );
}

/**
 * The screen renders its actions twice, as the repository's long forms do: an inline footer that
 * only shows from `md` up, and a fixed bar that only shows below it. jsdom loads no stylesheet, so
 * both are reachable here and every query has to say which one it means. Document order is footer
 * first, bar second.
 */
function submitButtons() {
  return screen.getAllByRole("button", { name: "create.submit" });
}

function desktopSubmit(): HTMLElement {
  return submitButtons()[0];
}

function mobileSubmit(): HTMLElement {
  return submitButtons()[1];
}

/**
 * Presses save and confirms the totals warning when it appears.
 *
 * Rows that are all priced and do not add up to the stated total now raise the same confirmation
 * the manual create and edit forms raise, so a draft in that state takes two clicks to save rather
 * than one. Most fixtures here are in exactly that state (the default draft's total is deliberately
 * unrelated to its rows), and none of them is about the totals gate, so they say "save it" once and
 * let this helper answer the question the gate asks. The gate's own behaviour, including the answer
 * that must NOT save, is asserted in the totals-reconciliation block instead.
 */
function submitAndConfirm(button: HTMLElement = desktopSubmit()) {
  // `fireEvent` rather than a raw `element.click()`: the confirmation renders through a portal, and
  // only an act-wrapped dispatch flushes the render that puts it in the document.
  fireEvent.click(button);
  const confirm = screen.queryByRole("button", { name: "saveAnyway" });
  if (confirm !== null) fireEvent.click(confirm);
}

function pickOrderDate() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 7, 2, 12));
  fireEvent.click(screen.getByLabelText(/fields.orderDate/));
  fireEvent.click(screen.getByRole("button", { name: /, 1 de agosto de 2026/ }));
}

function manualButtons() {
  return screen.getAllByRole("button", { name: "manual" });
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  fetchTodayRateMock.mockReset();
  fetchTodayRateMock.mockResolvedValue({ ok: true, rate: 3.75, date: "2026-07-29" });
});

describe("IntakeReviewScreen", () => {
  it("composes all source groups under one product header and one category hint", () => {
    const base = buildDraft();
    const group = base.groups[0];
    renderScreen(
      buildDraft({
        groups: [
          { ...group, sourcePhrase: "first", products: [{ ...group.products[0], suggestedProductTypeKey: "figures" }] },
          {
            ...group,
            sourcePhrase: "second",
            products: [{ ...group.products[1], suggestedProductTypeKey: "figures" }],
          },
        ],
      }),
    );
    const section = screen.getByRole("region", { name: "groupsTitle" });
    expect(within(section).getAllByRole("grid")).toHaveLength(1);
    expect(within(section).getAllByRole("columnheader", { name: "itemNameLabel" })).toHaveLength(1);
    expect(within(section).getAllByText("group.categorySuggestedHint")).toHaveLength(1);
    expect(within(section).getAllByLabelText("itemNameLabel")).toHaveLength(2);
    expect(within(section).queryByText(/bundleLabel/)).toBeNull();
    expect(within(section).queryByRole("button", { name: "itemDragLabel" })).toBeNull();
    expect(within(section).getAllByRole("button", { name: /^splitProduct:/ })).toHaveLength(2);
  });

  it("uses neutral provenance for an optional missing delivery estimate", () => {
    renderScreen(buildDraft());
    const control = screen.getByLabelText(/fields.deliveryRange/);
    const label = document.querySelector(`label[for="${control.id}"]`)!;
    expect(within(label as HTMLElement).getByText("provenance.missing").className).not.toContain("warning");
  });

  it("renders every attribute as a control, with nothing behind a mode to discover", () => {
    renderScreen(buildDraft());

    // The screen was a document that only opened guesses for editing, which hid the fact that
    // anything was correctable at all. It is the order form now: the fields are fields.
    expect(screen.getByLabelText(/fields.orderDate/)).toBeTruthy();
    expect(screen.getByLabelText(/fields.currency/)).toBeTruthy();
    expect(screen.getByLabelText(/fields.total/)).toBeTruthy();
  });

  it("marks only the guessed values, so the header's count still matches what needs a look", () => {
    renderScreen(buildDraft({ currency: field("PEN", "assumed") }));

    // Provenance survives the move to a form: it is no longer about what is editable, it is about
    // what was guessed. Exactly one marker for exactly one assumed value.
    expect(screen.getAllByText("provenance.assumed")).toHaveLength(1);
  });

  it("uses the clean header when nothing needs a second look", () => {
    renderScreen(buildDraft());
    expect(screen.getByText("headerClean")).toBeTruthy();
  });

  it("turns an assumed currency into a marked, editable control", () => {
    renderScreen(buildDraft({ currency: field("PEN", "assumed") }));

    expect(screen.getByLabelText(/fields.currency/)).toBeTruthy();
    expect(screen.getByText("provenance.assumed")).toBeTruthy();
  });

  it("turns a missing total into a marked, editable control", () => {
    renderScreen(buildDraft({ totalCost: field(null, null) }));

    // Scoped to the total's own label: the delivery window is always a control when the chat did
    // not carry one, so more than one "missing" marker on screen is the expected state.
    const totalLabel = screen.getByLabelText(/fields.total/);
    expect(totalLabel).toBeTruthy();
    expect(screen.getAllByText("provenance.missing").length).toBeGreaterThan(0);
  });

  it("always offers the delivery window as a control, since a chat rarely carries one", () => {
    renderScreen(buildDraft());

    expect(screen.getByLabelText(/fields.deliveryRange/)).toBeTruthy();
  });

  it("does not count the absent delivery window as a doubt to resolve", () => {
    // The header promises "review N things"; an optional field the chat almost never carries would
    // inflate that number on nearly every draft and make the promise dishonest.
    renderScreen(buildDraft());

    expect(screen.getByText("headerClean")).toBeTruthy();
  });

  it("counts the outstanding work in the header when something was assumed", () => {
    renderScreen(buildDraft({ currency: field("PEN", "assumed") }));

    const header = screen.getByText(/headerWithDoubts/);
    expect(header.textContent).toContain('"doubtCount":1');
    expect(header.textContent).toContain('"productCount":2');
  });

  it("prices every amount in the draft's own currency, never in a built-in default", () => {
    const { container } = renderScreen(
      buildDraft({
        currency: field("PEN", "read"),
        payments: [{ amount: field(12000, "read"), paidAt: field("2026-07-21", "read") }],
      }),
    );

    // The total and the payments are fields now, so the currency shows as the input's suffix and
    // its value rather than as rendered text.
    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("480.00");
    expect((screen.getByLabelText(/payments.amountLabel/) as HTMLInputElement).value).toBe("120.00");
    expect(screen.getAllByText("PEN").length).toBeGreaterThan(0);
    // `Select` renders an invisible, aria-hidden sizer holding every option label so the control
    // takes the width of its longest option. The currency picker's options legitimately include
    // "USD"; what must not appear is a USD-priced amount, so the sizers are excluded here.
    const visible = container.cloneNode(true) as HTMLElement;
    visible.querySelectorAll('[data-testid="select-width-sizer"]').forEach((node) => node.remove());
    expect(visible.innerHTML).not.toContain("USD");
  });

  it("prices amounts in an assumed currency too, with the assumed marker beside it", () => {
    renderScreen(buildDraft({ currency: field("PEN", "assumed") }));

    expect(screen.getByText("provenance.assumed")).toBeTruthy();
    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("480.00");
    expect(screen.getAllByText("PEN").length).toBeGreaterThan(0);
  });

  it("shows a shipping cost read from the chat and says it is not saved with the order", () => {
    renderScreen(
      buildDraft({
        delivery: {
          expectedFrom: field("2026-08-01", "read"),
          expectedTo: field("2026-08-15", "read"),
          cost: field(2500, "read"),
        },
      }),
    );

    expect(screen.getByText("delivery.cost")).toBeTruthy();
    expect(screen.getByText("S/ 25.00")).toBeTruthy();
    expect(screen.getByText("delivery.costNotSaved")).toBeTruthy();
  });

  it("shows no shipping cost row when the chat carried none", () => {
    renderScreen(buildDraft());

    expect(screen.queryByText("delivery.cost")).toBeNull();
  });

  it("ends on the same literal CTA as the manual form, plus the way out to it", () => {
    renderScreen(buildDraft());

    // One CTA per bar, and one way out per bar: the two are the same pair rendered at two widths.
    expect(submitButtons()).toHaveLength(2);
    expect(manualButtons()).toHaveLength(2);
  });

  it("hands the confirmed draft, not the extracted one, to the save handler", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    submitAndConfirm();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].store.matchedStoreId).toBe("clh1234567890abcdefghijkl");
  });

  it("hands the confirmed draft, not the extracted one, to the manual-form exit too", () => {
    const onManualClick = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ orderDate: field(null, null) })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={vi.fn()}
        onManualClick={onManualClick}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    // Edit a field the review screen exposes as a control before leaving, so the assertion below
    // can only pass if the manual-click handler received the current (edited) draft, not the one
    // the screen was first rendered with.
    pickOrderDate();

    manualButtons()[0].click();

    expect(onManualClick).toHaveBeenCalledTimes(1);
    expect(onManualClick.mock.calls[0][0].orderDate.value).toBe("2026-08-01");
  });
});

describe("IntakeReviewScreen exchange rate", () => {
  it("shows no exchange-rate row when the order is already in the base currency", () => {
    renderScreen(buildDraft());

    expect(screen.queryByLabelText(/fx.label/)).toBeNull();
    expect(fetchTodayRateMock).not.toHaveBeenCalled();
  });

  it("shows the row prefilled with today's rate when the order is in a foreign currency", async () => {
    renderScreen(buildDraft({ currency: field("USD", "read") }), "PEN");

    const input = await screen.findByLabelText(/fx.label/);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe("3.75"));
    expect(fetchTodayRateMock).toHaveBeenCalledWith("USD", "PEN");
    // The rate's own date is on screen, so the collector can tell how current the figure is.
    expect(screen.getByText(/fx.rateDate/)).toBeTruthy();
  });

  it("credits the rate provider wherever a fetched rate is shown", async () => {
    renderScreen(buildDraft({ currency: field("USD", "read") }), "PEN");

    expect(await screen.findByRole("link", { name: "attribution" })).toBeTruthy();
  });

  it("leaves the field empty and explains itself when the provider cannot serve the pair", async () => {
    fetchTodayRateMock.mockResolvedValue({ ok: false, reason: "missing-pair" });
    renderScreen(buildDraft({ currency: field("USD", "read") }), "PEN");

    const input = await screen.findByLabelText(/fx.label/);
    await waitFor(() => expect(screen.getByText(/fx.unavailable/)).toBeTruthy());
    // Never a number the screen made up: an unverifiable rate would be exactly the invention this
    // review step exists to prevent.
    expect((input as HTMLInputElement).value).toBe("");
  });

  it("still saves, without a rate, when the lookup failed and the collector left the field empty", async () => {
    fetchTodayRateMock.mockResolvedValue({ ok: false, reason: "network" });
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ currency: field("USD", "read") })}
        baseCurrencyCode="PEN"
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    await screen.findByText(/fx.unavailable/);
    submitAndConfirm();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][1]).toBeNull();
  });

  it("hands the collector's edited rate to the save handler, not the fetched one", async () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ currency: field("USD", "read") })}
        baseCurrencyCode="PEN"
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    const input = await screen.findByLabelText(/fx.label/);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe("3.75"));
    fireEvent.change(input, { target: { value: "3.812345" } });

    submitAndConfirm();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][1]).toBe(3.812345);
  });

  it("refuses to save a rate the order schema would reject, instead of dropping it in silence", async () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ currency: field("USD", "read") })}
        baseCurrencyCode="PEN"
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    const input = await screen.findByLabelText(/fx.label/);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe("3.75"));
    fireEvent.change(input, { target: { value: "no es un número" } });

    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/fx.invalid/)).toBeTruthy();
  });

  it("passes a null rate for a same-currency order so nothing spurious is stored", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    submitAndConfirm();

    expect(onSave.mock.calls[0][1]).toBeNull();
  });
});

/**
 * The offer to attach a product-page screenshot. It must name the row it is about, state what a
 * second read costs, and never stand between the collector and the save button.
 */
describe("IntakeReviewScreen: product page screenshot offer", () => {
  const LINKED_URL = "https://www.mercadolibre.com.pe/p/MPE123";

  function buildHostNamedDraft(): ImageIntakeDraft {
    return buildDraft({
      groups: [
        {
          sourcePhrase: "quiero este",
          reason: "sealed",
          doubtful: false,
          priceSplit: "explicit-unit",
          products: [
            { name: "mercadolibre.com.pe", unitPrice: 48000, suggestedProductTypeKey: null, referenceUrl: LINKED_URL },
          ],
        },
      ],
    });
  }

  function renderOffer(
    draft: ImageIntakeDraft,
    props: { spentPhotoCount?: number; remainingPhotos?: number | null; onAddProductSheet?: () => void } = {},
  ) {
    render(
      <IntakeReviewScreen
        initialDraft={draft}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={vi.fn()}
        onManualClick={vi.fn()}
        spentPhotoCount={props.spentPhotoCount ?? 2}
        remainingPhotos={props.remainingPhotos ?? null}
        onAddProductSheet={props.onAddProductSheet ?? vi.fn()}
      />,
    );
  }

  it("says nothing when every product was named from the conversation", () => {
    renderOffer(buildDraft());

    expect(screen.queryByText(/productSheet\.title/)).toBeNull();
    expect(screen.queryByRole("button", { name: /productSheet\.cta/ })).toBeNull();
  });

  it("names the product whose name is only the link's host", () => {
    renderOffer(buildHostNamedDraft());

    expect(screen.getByText(/productSheet\.title/)).toBeTruthy();
    expect(screen.getByText(/productSheet\.reasonHostOnly.*mercadolibre\.com\.pe/)).toBeTruthy();
  });

  it("uses the doubtful wording, with the host, for a linked product in a doubtful group", () => {
    const draft = buildDraft({
      groups: [
        {
          sourcePhrase: "quiero este",
          reason: "split",
          doubtful: true,
          priceSplit: "explicit-unit",
          products: [
            { name: "Figura Gojo?", unitPrice: 48000, suggestedProductTypeKey: null, referenceUrl: LINKED_URL },
          ],
        },
      ],
    });
    renderOffer(draft);

    const reason = screen.getByText(/productSheet\.reasonDoubtful/);
    expect(reason.textContent).toContain("Figura Gojo?");
    // Labelled by the bare host, matching how the row's own link is labelled.
    expect(reason.textContent).toContain("mercadolibre.com.pe");
  });

  it("states the photo cost of reading again, including the balance when a cap applies", () => {
    renderOffer(buildHostNamedDraft(), { spentPhotoCount: 3, remainingPhotos: 10 });

    const cost = screen.getByText(/productSheet\.costWithBalance/);
    // The three photos already spent, and the seven left after that read.
    expect(cost.textContent).toContain('"count":3');
    expect(cost.textContent).toContain('"remaining":7');
  });

  it("omits every photo figure for an uncapped collector", () => {
    renderOffer(buildHostNamedDraft(), { spentPhotoCount: 3, remainingPhotos: null });

    expect(screen.getByText(/productSheet\.cost:/)).toBeTruthy();
    expect(screen.queryByText(/productSheet\.costWithBalance/)).toBeNull();
  });

  it("returns to the attach surface when the offer is accepted", () => {
    const onAddProductSheet = vi.fn();
    renderOffer(buildHostNamedDraft(), { onAddProductSheet });

    screen.getByRole("button", { name: /productSheet\.cta/ }).click();

    expect(onAddProductSheet).toHaveBeenCalledTimes(1);
  });

  it("drops the button, not the notice, when the balance cannot pay for another read", () => {
    renderOffer(buildHostNamedDraft(), { spentPhotoCount: 3, remainingPhotos: 5 });

    expect(screen.queryByRole("button", { name: /productSheet\.cta/ })).toBeNull();
    const cost = screen.getByText(/productSheet\.costUnaffordable/);
    expect(cost.textContent).toContain('"needed":4');
    expect(cost.textContent).toContain('"remaining":2');
  });

  it("never blocks the save: the primary CTA is still there and still enabled", () => {
    renderOffer(buildHostNamedDraft());

    const submit = desktopSubmit();
    expect(submit.hasAttribute("disabled")).toBe(false);
    expect(screen.getByText(/productSheet\.optional/)).toBeTruthy();
  });
});

/**
 * The actions at the two widths. The screen is a long form, so it follows the repository's form
 * footer pattern rather than the detail-screen rail: inline at the end of the document from `md`
 * up, fixed to the viewport bottom below it.
 */
describe("IntakeReviewScreen action bars", () => {
  it("puts the desktop actions inline at the end of the document, hidden below md", () => {
    renderScreen(buildDraft());

    const footer = desktopSubmit().parentElement;
    expect(footer?.className).toContain("hidden");
    expect(footer?.className).toContain("md:flex");
    // Right-aligned, so the primary sits on the trailing edge with the way out before it.
    expect(footer?.className).toContain("md:justify-end");
    expect(footer?.className).not.toContain("fixed");
  });

  it("keeps the fixed bar for mobile only, hidden from md up", () => {
    renderScreen(buildDraft());

    const bar = mobileSubmit().parentElement;
    expect(bar?.className).toContain("fixed");
    expect(bar?.className).toContain("md:hidden");
  });

  /**
   * `hidden` and `md:hidden` are `display: none`, which drops the subtree from the accessibility
   * tree as well as from view. Hiding a bar with opacity or off-screen positioning would leave a
   * second "Crear pedido" announced to a screen reader at every width.
   */
  it("hides each bar with display, so only one primary is ever in the accessibility tree", () => {
    renderScreen(buildDraft());

    const [footer, bar] = [desktopSubmit().parentElement, mobileSubmit().parentElement];
    expect(footer?.className.split(/\s+/)).toContain("hidden");
    expect(bar?.className.split(/\s+/)).toContain("md:hidden");
    expect(footer?.className).not.toContain("sr-only");
    expect(bar?.className).not.toContain("sr-only");
  });

  it("reserves the strip under the content for the fixed bar only while that bar exists", () => {
    const { container } = renderScreen(buildDraft());

    const root = container.firstElementChild;
    expect(root?.className).toContain("pb-[calc(148px+env(safe-area-inset-bottom))]");
    expect(root?.className).toContain("md:pb-0");
  });

  it("runs the same save from either bar, with the same draft", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    submitAndConfirm();
    submitAndConfirm(mobileSubmit());

    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[0]).toEqual(onSave.mock.calls[1]);
  });

  it("runs the same way out from either bar, with the draft as edited", () => {
    const onManualClick = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ orderDate: field(null, null) })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={vi.fn()}
        onManualClick={onManualClick}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    pickOrderDate();
    const [inlineManual, stickyManual] = manualButtons();
    inlineManual.click();
    stickyManual.click();

    expect(onManualClick).toHaveBeenCalledTimes(2);
    expect(onManualClick.mock.calls[0][0].orderDate.value).toBe("2026-08-01");
    expect(onManualClick.mock.calls[1][0].orderDate.value).toBe("2026-08-01");
  });

  it("puts both bars in the saving state together, so neither can be pressed twice", () => {
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving
        onSave={vi.fn()}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    const saving = screen.getAllByRole("button", { name: "saving" });
    expect(saving).toHaveLength(2);
    for (const button of saving) {
      expect(button.getAttribute("aria-busy")).toBe("true");
    }
  });

  /**
   * The rate is one piece of state shared by both bars, so a refusal raised from one has to be the
   * refusal the other raises too: a rate the schema would reject must never slip through because
   * the collector happened to press the button on the other side of the breakpoint.
   */
  it("refuses an invalid rate from the mobile bar exactly as from the inline footer", async () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ currency: field("USD", "read") })}
        baseCurrencyCode="PEN"
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    const input = await screen.findByLabelText(/fx.label/);
    await waitFor(() => expect((input as HTMLInputElement).value).toBe("3.75"));
    fireEvent.change(input, { target: { value: "no es un número" } });

    fireEvent.click(mobileSubmit());

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText(/fx.invalid/)).toBeTruthy();
  });
});

describe("IntakeReviewScreen totals reconciliation", () => {
  it("says so when the rows do not add up to the stated total", () => {
    renderScreen(buildDraft({ totalCost: field(11000, "read") }));
    expect(screen.getByText(/totals.mismatchTitle/)).toBeTruthy();
  });

  it("stays quiet when the rows add up exactly", () => {
    renderScreen(buildDraft({ totalCost: field(15000, "read") }));
    expect(screen.queryByText(/totals.mismatchTitle/)).toBeNull();
  });

  it("counts a stated shipping cost toward the total before calling it a mismatch", () => {
    renderScreen(
      buildDraft({
        totalCost: field(17000, "read"),
        delivery: { expectedFrom: field(null, null), expectedTo: field(null, null), cost: field(2000, "read") },
      }),
    );
    expect(screen.queryByText(/totals.mismatchTitle/)).toBeNull();
  });

  it("stays quiet when a product carries no price, since the rows have no sum to compare", () => {
    renderScreen(
      buildDraft({
        totalCost: field(48000, "read"),
        groups: [
          {
            sourcePhrase: "el pack chase de Gojo",
            reason: "split",
            doubtful: false,
            priceSplit: "none",
            products: [
              { name: "Gojo", unitPrice: null, suggestedProductTypeKey: null, referenceUrl: null },
              { name: "Gojo (chase)", unitPrice: 6000, suggestedProductTypeKey: null, referenceUrl: null },
            ],
          },
        ],
      }),
    );
    expect(screen.queryByText(/totals.mismatchTitle/)).toBeNull();
  });

  it("replaces a mismatched total with the products' sum when asked to", () => {
    renderScreen(buildDraft({ totalCost: field(11000, "read") }));

    fireEvent.click(screen.getByRole("button", { name: "totals.useCalculated" }));

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("150.00");
    expect(screen.queryByText(/totals.mismatchTitle/)).toBeNull();
  });

  it("offers the sum of the prices as corrected, not as they arrived", () => {
    renderScreen(buildDraft({ totalCost: field(11000, "read") }));

    fireEvent.change(screen.getAllByLabelText("itemUnitPriceLabel")[0], { target: { value: "115" } });
    fireEvent.click(screen.getByRole("button", { name: "totals.useCalculated" }));

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("175.00");
  });

  it("offers a partial sum while naming how many products have no price", () => {
    renderScreen(
      buildDraft({
        totalCost: field(null, null),
        groups: [
          {
            sourcePhrase: "el pack chase de Gojo",
            reason: "split",
            doubtful: false,
            priceSplit: "none",
            products: [
              { name: "Gojo", unitPrice: null, suggestedProductTypeKey: null, referenceUrl: null },
              { name: "Gojo (chase)", unitPrice: 6000, suggestedProductTypeKey: null, referenceUrl: null },
            ],
          },
        ],
      }),
    );

    expect(screen.getByText(/totals.calculatedPartial.*"count":1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "totals.useCalculated" }));
    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("60.00");
  });

  it("keeps the sum action disabled while no product has a price", () => {
    renderScreen(
      buildDraft({
        totalCost: field(null, null),
        groups: [
          {
            sourcePhrase: "el pack chase de Gojo",
            reason: "split",
            doubtful: false,
            priceSplit: "none",
            products: [{ name: "Gojo", unitPrice: null, suggestedProductTypeKey: null, referenceUrl: null }],
          },
        ],
      }),
    );

    expect(screen.getByText("totals.calculatedNone")).toBeTruthy();
    expect((screen.getByRole("button", { name: "totals.useCalculated" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("asks before saving a mismatch, then saves the stated total as is once confirmed", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(11000, "read") })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());
    // The write waits on the answer. The inline banner above has said the two figures disagree
    // since the screen loaded, but a banner is passive and this is the last moment anyone can
    // catch a total the model misread.
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "saveAnyway" }));
    expect(onSave).toHaveBeenCalledTimes(1);
    // Confirming keeps the stated total untouched: a mismatch is occasionally right (an
    // unitemised discount), so the answer is the collector's, never a figure the screen rewrites.
    expect((onSave.mock.calls[0][0] as ImageIntakeDraft).totalCost.value).toBe(11000);
  });

  it("saves nothing when the collector goes back from the totals confirmation", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(11000, "read") })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());
    fireEvent.click(screen.getByRole("button", { name: "goBack" }));
    expect(onSave).not.toHaveBeenCalled();
    // Back on the screen, with the draft intact and the button still live, so the correction the
    // question asked for can actually be made.
    expect(screen.queryByRole("button", { name: "saveAnyway" })).toBeNull();
    expect(submitButtons().length).toBeGreaterThan(0);
  });

  it("does not ask when the rows add up, so an accurate draft still saves in one click", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(15000, "read") })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());
    expect(screen.queryByRole("button", { name: "saveAnyway" })).toBeNull();
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});

describe("IntakeReviewScreen payments", () => {
  const assumedPaymentDraft = () =>
    buildDraft({
      payments: [{ amount: field(20000, "assumed"), paidAt: field("2026-07-20", "read") }],
    });

  it("makes an assumed payment amount a control, like every other assumed value", () => {
    renderScreen(assumedPaymentDraft());
    expect(screen.getByLabelText(/payments.amountLabel/)).toBeTruthy();
  });

  it("leaves a payment that was genuinely read unmarked, though still editable", () => {
    renderScreen(buildDraft({ payments: [{ amount: field(20000, "read"), paidAt: field("2026-07-20", "read") }] }));
    expect(screen.getByLabelText(/payments.amountLabel/)).toBeTruthy();
    expect(screen.queryByText("provenance.assumed")).toBeNull();
  });

  it("hands a corrected payment amount to the save handler in minor units", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={assumedPaymentDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/payments.amountLabel/), { target: { value: "150" } });
    submitAndConfirm();

    const [saved] = onSave.mock.calls[0] as [ImageIntakeDraft];
    expect(saved.payments[0].amount).toEqual({ value: 15000, source: "read" });
  });

  it("lets the collector add a payment row when the extraction found none", () => {
    renderScreen(buildDraft({ payments: [] }));
    expect(screen.getByText("payments.empty")).toBeTruthy();
    expect(screen.queryByLabelText(/payments.amountLabel/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "payments.add" }));

    expect(screen.queryByText("payments.empty")).toBeNull();
    expect((screen.getByLabelText(/payments.amountLabel/) as HTMLInputElement).value).toBe("");
  });

  it("adds another row alongside an already-extracted payment, and includes both on save", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-29T12:00:00Z"));
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ payments: [{ amount: field(20000, "read"), paidAt: field("2026-07-20", "read") }] })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "payments.add" }));
    const amountInputs = screen.getAllByLabelText(/payments.amountLabel/);
    const dateInputs = screen.getAllByLabelText(/payments.dateLabel/);
    expect(amountInputs).toHaveLength(2);

    fireEvent.change(amountInputs[1], { target: { value: "50" } });
    fireEvent.click(dateInputs[1]);
    fireEvent.click(screen.getByRole("button", { name: /25 de julio de 2026/ }));
    submitAndConfirm();

    const [saved] = onSave.mock.calls[0] as [ImageIntakeDraft];
    expect(saved.payments).toHaveLength(2);
    expect(saved.payments[0].amount).toEqual({ value: 20000, source: "read" });
    expect(saved.payments[1]).toEqual({
      amount: { value: 5000, source: "read" },
      paidAt: { value: "2026-07-25", source: "read" },
    });
  });

  it("removes a payment row, falling back to the empty state when it was the only one", () => {
    renderScreen(buildDraft({ payments: [{ amount: field(20000, "read"), paidAt: field("2026-07-20", "read") }] }));

    fireEvent.click(screen.getByRole("button", { name: /payments.removeLabel/ }));

    expect(screen.queryByLabelText(/payments.amountLabel/)).toBeNull();
    expect(screen.getByText("payments.empty")).toBeTruthy();
  });
});

describe("IntakeReviewScreen: correcting the draft", () => {
  function renderWithSave(draft: ImageIntakeDraft, onSave = vi.fn()) {
    render(
      <IntakeReviewScreen
        initialDraft={draft}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );
    return onSave;
  }

  it("renames a sealed product from the table, with no split and re-merge", () => {
    const onSave = renderWithSave(
      buildDraft({
        totalCost: field(48000, "read"),
        groups: [
          {
            sourcePhrase: "el box sellado de Chainsaw Man",
            reason: "sealed",
            doubtful: true,
            priceSplit: "divided-lot",
            products: [
              { name: "Chainsw Man box", unitPrice: 48000, suggestedProductTypeKey: null, referenceUrl: null },
            ],
          },
        ],
      }),
    );

    fireEvent.change(screen.getByLabelText("itemNameLabel"), { target: { value: "Chainsaw Man box" } });
    submitAndConfirm();

    const [saved] = onSave.mock.calls[0] as [ImageIntakeDraft];
    expect(saved.groups[0].products[0].name).toBe("Chainsaw Man box");
    expect(saved.groups[0].doubtful).toBe(true);
    expect(saved.groups[0].priceSplit).toBe("divided-lot");
  });

  it("hands a corrected price to the save handler in the draft's own minor units", () => {
    const onSave = renderWithSave(buildDraft());

    fireEvent.change(screen.getAllByLabelText("itemUnitPriceLabel")[0], { target: { value: "115" } });
    submitAndConfirm();

    const [saved] = onSave.mock.calls[0] as [ImageIntakeDraft];
    expect(saved.groups[0].products[0].unitPrice).toBe(11500);
  });

  it("refuses to save a product left without a name, naming the row instead of failing server-side", () => {
    const onSave = renderWithSave(buildDraft());

    fireEvent.change(screen.getAllByLabelText("itemNameLabel")[0], { target: { value: "  " } });
    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain('"position":1');
  });

  it("opens a collapsed group when the blank name it is about lives inside it", () => {
    const onSave = renderWithSave(
      buildDraft({
        totalCost: field(7200, "read"),
        groups: [
          {
            sourcePhrase: "One Piece del 1 al 6",
            reason: "open-range",
            doubtful: false,
            priceSplit: "divided-lot",
            products: Array.from({ length: 6 }, (_, index) => ({
              name: `One Piece ${index + 1}`,
              unitPrice: 1200,
              suggestedProductTypeKey: null,
              referenceUrl: null,
            })),
          },
        ],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /^expand:/ }));
    fireEvent.change(screen.getAllByLabelText("itemNameLabel")[2], { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: /^collapse:/ }));
    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    // Reporting a missing name while the row is hidden is the failure this guard exists to remove.
    expect(screen.getAllByLabelText("itemNameLabel").length).toBeGreaterThan(0);
  });

  it("keeps an assumed payment field open across every keystroke, not just the first", () => {
    renderWithSave(
      buildDraft({ payments: [{ amount: field(20000, "assumed"), paidAt: field("2026-07-20", "read") }] }),
    );

    fireEvent.change(screen.getByLabelText(/payments.amountLabel/), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText(/payments.amountLabel/), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText(/payments.amountLabel/), { target: { value: "150" } });

    expect((screen.getByLabelText(/payments.amountLabel/) as HTMLInputElement).value).toBe("150");
  });
});

/**
 * The chat can leave a total unstated while still pricing every product it lists ("100 el primero,
 * 50 el segundo", no closing figure). This screen owes the collector that sum instead of an empty
 * field, but only when it is a fact: every row priced, nothing estimated (`BR-11-02`, `BR-11-23`).
 * The fixture's default draft (`buildDraft()`) prices its two products at 90.00 and 60.00, so a
 * derived total is 150.00 minor-unit-scaled to 15000.
 */
describe("IntakeReviewScreen: total derived from priced products", () => {
  it("prefills the total with the sum of the priced products when the chat gave none", () => {
    renderScreen(buildDraft({ totalCost: field(null, null) }));

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("150.00");
  });

  it("marks the derived total with its own word, not the generic assumed or missing one", () => {
    renderScreen(buildDraft({ totalCost: field(null, null) }));

    expect(screen.getByText("provenance.derived")).toBeTruthy();
    expect(screen.queryByText("provenance.assumed")).toBeNull();
  });

  it("never treats a derived total as one the chat stated", () => {
    renderScreen(buildDraft({ totalCost: field(null, null) }));

    // A "read" value carries no marker at all (see `ProvenanceValue`'s own tests): a derived total
    // must still carry one, so the collector is never told this figure came straight from the chat.
    expect(screen.getByText("provenance.derived")).toBeTruthy();
  });

  it("does not derive a total when any priced row is missing its price", () => {
    renderScreen(
      buildDraft({
        totalCost: field(null, null),
        groups: [
          {
            sourcePhrase: "el pack chase de Gojo",
            reason: "split",
            doubtful: false,
            priceSplit: "none",
            products: [
              { name: "Gojo", unitPrice: null, suggestedProductTypeKey: null, referenceUrl: null },
              { name: "Gojo (chase)", unitPrice: 6000, suggestedProductTypeKey: null, referenceUrl: null },
            ],
          },
        ],
      }),
    );

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("");
    expect(screen.getAllByText("provenance.missing").length).toBeGreaterThan(0);
  });

  it("does not derive a total from a draft with no products at all", () => {
    renderScreen(buildDraft({ totalCost: field(null, null), groups: [] }));

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("");
  });

  it("leaves a total the chat actually stated exactly as read, never recomputing it", () => {
    renderScreen(buildDraft());

    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).value).toBe("480.00");
    expect(screen.queryByText("provenance.derived")).toBeNull();
  });

  it("saves the derived total as the draft's own value, over the collector's confirmation", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(null, null) })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    submitAndConfirm();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls[0][0] as ImageIntakeDraft).totalCost).toEqual({ value: 15000, source: "assumed" });
  });

  it("lets the collector overwrite the derived total, and saves their own figure instead", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(null, null) })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/fields.total/), { target: { value: "999" } });
    submitAndConfirm();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect((onSave.mock.calls[0][0] as ImageIntakeDraft).totalCost).toEqual({ value: 99900, source: "read" });
  });

  it("does not recompute the derived total in place when a product price changes afterward, and instead flags the mismatch", () => {
    // The screen's whole provenance model is frozen at arrival, on purpose (see the `provenance`
    // `useMemo` above): recomputing the figure live would fight the same freeze every other marked
    // field already relies on. The existing totals-mismatch banner is what catches the collector's
    // attention instead, once a later price edit no longer matches the total still on screen.
    renderScreen(buildDraft({ totalCost: field(null, null) }));

    expect(screen.queryByText(/totals.mismatchTitle/)).toBeNull();

    fireEvent.change(screen.getAllByLabelText("itemUnitPriceLabel")[0], { target: { value: "999" } });

    expect(screen.getByText(/totals.mismatchTitle/)).toBeTruthy();
  });
});

/**
 * `saveOrderFromDraftAction` refuses a draft with no store, no order date, or no total. Before this,
 * the review screen only found that out from the server, which read as a generic top-level banner
 * ("No pudimos continuar / Escribe el total del pedido antes de guardar.") with nothing on the field
 * itself. These fields are now caught before `onSave` is ever called, which is also what keeps that
 * banner (owned by `ImageIntakeScreen`, driven only by extraction failures and real save failures)
 * out of this path entirely: it is never reached, because the round trip that used to trigger it is
 * never made.
 */
describe("IntakeReviewScreen: required-field validation before save", () => {
  it("marks the total field invalid and blocks the save when it is missing", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(null, null), groups: [] })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    const totalInput = screen.getByLabelText(/fields.total/) as HTMLInputElement;
    expect(totalInput.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText("saveTotalRequired")).toBeTruthy();
  });

  it("clears the total's error the instant the collector types a value, before it is even valid", () => {
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(null, null), groups: [] })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={vi.fn()}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());
    expect(screen.getByText("saveTotalRequired")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/fields.total/), { target: { value: "1" } });

    expect(screen.queryByText("saveTotalRequired")).toBeNull();
    expect((screen.getByLabelText(/fields.total/) as HTMLInputElement).getAttribute("aria-invalid")).toBeNull();
  });

  it("marks the order date field invalid and blocks the save when it is missing", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ orderDate: field(null, null) })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    const dateInput = screen.getByLabelText(/fields.orderDate/) as HTMLInputElement;
    expect(dateInput.tagName).toBe("BUTTON");
    expect(dateInput.className).toContain("[border-color:var(--destructive)]");
    expect(dateInput.getAttribute("aria-describedby")).toBe("intake-order-date-error");
    expect(document.getElementById("intake-order-date-error")?.getAttribute("role")).toBe("alert");
    expect(screen.getByText("saveOrderDateRequired")).toBeTruthy();
  });

  it("marks the store field invalid and blocks the save when no store is matched", () => {
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({
          store: { matchedStoreId: null, name: field(null, null), phone: field(null, null), candidates: [] },
        })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());

    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("saveStoreRequired")).toBeTruthy();
  });

  it("never reaches the save handler, so no server round trip and no top-level banner is triggered", () => {
    // The top-level failure banner (`ImageIntakeScreen`) is only ever populated from an extraction
    // failure or a real `saveOrderFromDraftAction` failure. Proving `onSave` is never called for a
    // draft missing a required field is the same thing as proving that banner path is unreachable
    // through this screen now, since nothing else in `ImageIntakeScreen` can set it.
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({ totalCost: field(null, null), groups: [] })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());
    fireEvent.click(mobileSubmit());

    expect(onSave).not.toHaveBeenCalled();
  });

  it("focuses the first invalid field in the screen's own visual order when several are missing", () => {
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft({
          store: { matchedStoreId: null, name: field(null, null), phone: field(null, null), candidates: [] },
          totalCost: field(null, null),
          groups: [],
        })}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={vi.fn()}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.click(desktopSubmit());

    // Store is first in the screen's own layout (section 1, row 1), ahead of order date and total,
    // so it is the field that ends up focused even though `findMissingRequiredIntakeFields` also
    // flags the total. Queried by id, not role, because the currency `<Select>` trigger is a
    // `combobox` too.
    expect(document.activeElement).toBe(document.getElementById("intake-store-change"));
  });

  it("still blocks the save on a plain field the parser cannot read a valid total from", () => {
    // Not a required-field gap: the collector typed something, but it is not a number the money
    // parser accepts, which already held the save before this change (`groupsWithInvalidPrice`'s
    // own sibling check). Kept here to show the new required-field gate does not paper over it.
    const onSave = vi.fn();
    render(
      <IntakeReviewScreen
        initialDraft={buildDraft()}
        baseCurrencyCode={BASE_CURRENCY}
        storeOptions={STORE_OPTIONS}
        productTypeKeys={PRODUCT_TYPE_KEYS}
        isSaving={false}
        onSave={onSave}
        onManualClick={vi.fn()}
        spentPhotoCount={2}
        remainingPhotos={null}
        onAddProductSheet={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByLabelText(/fields.total/), { target: { value: "no es un número" } });
    fireEvent.click(desktopSubmit());

    // `handleTotalChange` records an unparseable total as `{ value: null, source: null }`, which the
    // new required-field gate now catches (it did not reach the server as a distinct case before
    // either: the draft would have failed `orderCreateSchema` and come back as `saveInvalidDraft`).
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText("saveTotalRequired")).toBeTruthy();
  });
});
