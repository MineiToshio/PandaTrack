import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type {
  PayableProductsResult,
  PayableStore,
  PayProductsInput,
  PayProductsResult,
} from "@/lib/orders/payProducts.types";
import { setDraftAmount, setDraftDate, toggleDraftProduct } from "@/lib/orders/payProductsDraft";
import {
  createPayProductsController,
  SLOW_ANSWER_MS,
  SLOW_READ_MS,
  type OpenPaymentRequest,
  type PayProductsApi,
} from "../payProductsController";
import { createBalanceWrites, WRITE_WAIT_MS } from "@/lib/orders/balanceWrites";
import {
  clearPendingAttempt,
  createAttemptKey,
  readPendingAttempt,
  writePendingAttempt,
} from "@/lib/orders/paymentAttempt";
import { buildReceipt, buildSeed, buildStore, PRODUCTS } from "./payProductsFixtures";

const USER_ID = "u1";
const REQUEST = {
  storeId: "s1",
  storeName: "Pop Dealer",
  source: "orders" as const,
  products: [{ id: "a", name: "A" }],
};

type MockedApi = { [Name in keyof PayProductsApi]: Mock<PayProductsApi[Name]> };

function setup(overrides: Partial<MockedApi> = {}, store: PayableStore = buildStore(), userId = USER_ID) {
  const api: MockedApi = {
    read: vi.fn<PayProductsApi["read"]>(async () => ({ ok: true, store })),
    pay: vi.fn<PayProductsApi["pay"]>(async (input) => ({
      ok: true,
      receipt: buildReceipt(input),
      replayed: false,
      progression: null,
    })),
    resolve: vi.fn<PayProductsApi["resolve"]>(async () => ({ status: "closed" })),
    undo: vi.fn<PayProductsApi["undo"]>(async () => ({ ok: true })),
    ...overrides,
  };
  const effects = {
    onRecorded: vi.fn(),
    onNotSaved: vi.fn(),
    onUndone: vi.fn(),
    onUndoFailed: vi.fn(),
    onConflict: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    report: vi.fn(),
  };
  const writes = createBalanceWrites();
  const controller = createPayProductsController(api, userId, writes, effects);
  controller.resume();
  return { api, effects, controller, writes, screen: () => controller.getState().screen! };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const never = () => new Promise<never>(() => {});
const EMPTY_INPUT = { currencyCode: "PEN", paymentDate: "2026-12-23", lines: [] } as unknown as PayProductsInput;
const OTHER_REQUEST = { storeId: "s2", storeName: "Kenshin", source: "orders" as const };

/** Sends a payment nobody answers and leaves it behind, as after a dropped signal. */
async function leaveSlowPayment(context: ReturnType<typeof setup>, ids = ["a"]) {
  let answer = (_result: PayProductsResult) => {};
  context.api.pay.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
  context.api.resolve.mockImplementation(never);
  context.controller.open({ ...REQUEST, products: ids.map((id) => ({ id, name: id })) });
  await settle();
  context.controller.save();
  await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
  context.controller.requestClose();
  const input = context.api.pay.mock.calls[0][0];
  return {
    input,
    answer: async (result: PayProductsResult) => {
      answer(result);
      await settle();
    },
    recorded: { ok: true, receipt: buildReceipt(input), replayed: false, progression: null } as const,
  };
}

async function openReady(context: ReturnType<typeof setup>) {
  context.controller.open(REQUEST);
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("opening", () => {
  it("loads the store and ticks what was chosen", async () => {
    const context = setup();
    context.controller.open(REQUEST);
    expect(context.screen().phase).toBe("loading");
    await settle();
    expect(context.screen().phase).toBe("editing");
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["a"]);
  });

  it("offers another try when the list cannot be read", async () => {
    const context = setup();
    context.api.read.mockRejectedValueOnce(new Error("network"));
    await openReady(context);
    expect(context.screen()).toMatchObject({ phase: "loadError", loadError: { kind: "read" } });
    context.controller.retryLoad();
    await settle();
    expect(context.screen().phase).toBe("editing");
  });

  it("does not mistake an ended session for a store with nothing to pay", async () => {
    const context = setup({ read: vi.fn(async () => ({ ok: false as const, error: "unauthorized" as const })) });
    await openReady(context);
    expect(context.screen()).toMatchObject({ phase: "loadError", loadError: { kind: "signedOut" } });
  });

  it("says so when nothing is left to pay", async () => {
    const context = setup({ read: vi.fn(async () => ({ ok: true as const, store: null })) });
    await openReady(context);
    expect(context.screen().loadError).toEqual({ kind: "nothingToPay" });
  });

  it("ignores a list that arrives after the screen was closed", async () => {
    const context = setup();
    context.controller.open(REQUEST);
    context.controller.requestClose();
    await settle();
    expect(context.controller.getState().isOpen).toBe(false);
    expect(context.screen().store).toBeNull();
  });
});

describe("opening from the list", () => {
  /** Opens with what the list knows; each `arrive` answers the read that is still on its way. */
  function openSeeded(request: Partial<OpenPaymentRequest> = {}, context = setup()) {
    let answer = (_result: PayableProductsResult) => {};
    context.api.read.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    context.controller.open({ ...REQUEST, products: [], seed: buildSeed(), ...request });
    const arrive = async (store: PayableStore | null = buildStore()) => {
      answer({ ok: true, store });
      await settle();
    };
    const fail = async (error: "unauthorized" | "server_error" = "server_error") => {
      answer({ ok: false, error });
      await settle();
    };
    return { ...context, arrive, fail };
  }
  const tick = (context: ReturnType<typeof setup>, id: string) =>
    context.controller.editDraft((draft, { products }) => toggleDraftProduct(draft, products, id));
  const linesOf = (context: ReturnType<typeof setup>) =>
    context.screen().draft?.lines.map(({ productId, raw }) => [productId, raw]);
  const without = (...ids: string[]) => PRODUCTS.filter((product) => !ids.includes(product.id));
  const withBalance = (id: string, balanceMinor: number) =>
    buildStore(PRODUCTS.map((product) => (product.id === id ? { ...product, balanceMinor } : product)));

  it("can be used before the server has answered", () => {
    const context = openSeeded({ products: REQUEST.products });
    expect(context.screen()).toMatchObject({ phase: "editing", store: { isUnread: true } });
    expect(linesOf(context)).toEqual([["a", "150.00"]]);
    tick(context, "b");
    context.controller.editDraft((draft) => setDraftAmount(draft, "b", "35"));
    expect(linesOf(context)).toEqual([
      ["a", "150.00"],
      ["b", "35"],
    ]);
    expect(context.api.read).toHaveBeenCalledTimes(1);
  });

  it("keeps what was written, the day chosen and the order of the rows when the read lands", async () => {
    const context = openSeeded({ seed: buildSeed([PRODUCTS[1], PRODUCTS[0]]) });
    tick(context, "b");
    context.controller.editDraft((draft) => setDraftDate(setDraftAmount(draft, "b", "35"), "2026-12-20"));
    await context.arrive({ ...buildStore(), today: "2026-12-24" });
    expect(linesOf(context)).toEqual([["b", "35"]]);
    expect(context.screen()).toMatchObject({
      phase: "editing",
      notice: null,
      refresh: "idle",
      draft: { paymentDate: "2026-12-20" },
      store: { isUnread: false, areFiguresKnown: true, today: "2026-12-24" },
    });
    expect(context.screen().store?.products.map(({ id }) => id)).toEqual(["b", "a", "n", "u", "r"]);
  });

  it("moves a day nobody touched to the collector's current one", async () => {
    const context = openSeeded();
    tick(context, "a");
    await context.arrive({ ...buildStore(), today: "2026-12-24" });
    expect(context.screen().draft?.paymentDate).toBe("2026-12-24");
  });

  it("unticks and names a product whose balance changed, even one ticked for all it owed", async () => {
    const context = openSeeded({ products: REQUEST.products });
    tick(context, "b");
    context.controller.editDraft((draft) => setDraftAmount(draft, "b", "35"));
    await context.arrive(withBalance("a", 9000));
    expect(linesOf(context)).toEqual([["b", "35"]]);
    expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped: [] });
    expect(context.screen().draft?.changedIds).toEqual(["a"]);
  });

  it("leaves a product that can no longer be paid in its place", async () => {
    const context = openSeeded({ products: REQUEST.products });
    await context.arrive(buildStore(without("a")));
    expect(context.screen().store?.products[0]).toMatchObject({ id: "a", balanceMinor: 0 });
    expect(context.screen().notice).toMatchObject({ kind: "changed", names: ["Chopper"] });
    tick(context, "a");
    expect(linesOf(context)).toEqual([]);
  });

  describe("with something chosen that the list did not have", () => {
    const request = {
      products: [REQUEST.products[0], { id: "b", name: "Going Merry" }],
      seed: buildSeed(without("b")),
    };

    it("says nothing until the read, and ticks it then", async () => {
      const context = openSeeded(request);
      expect(context.screen().notice).toBeNull();
      await context.arrive();
      expect(linesOf(context)?.map(([id]) => id)).toEqual(["a", "b"]);
      expect(context.screen().notice).toBeNull();
    });

    it("explains it when the read does not bring it either, next to what changed", async () => {
      const context = openSeeded(request);
      await context.arrive(buildStore(without("a", "b")));
      const skipped = [{ id: "b", name: "Going Merry", reason: "settled" }];
      expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped });
    });

    it("does not tick it back after the selection was cleared by hand", async () => {
      const context = openSeeded(request);
      tick(context, "a");
      await context.arrive();
      expect(linesOf(context)).toEqual([]);
      expect(context.screen().notice).toEqual({ kind: "notMarked", skipped: [available] });
    });

    const available = { id: "b", name: "Going Merry", reason: "available" };
    it.each<[string, (context: ReturnType<typeof openSeeded>) => void]>([
      ["wrote an amount", ({ controller }) => controller.editDraft((draft) => setDraftAmount(draft, "a", "35"))],
      ["ticked another", (context) => tick(context, "r")],
      ["unticked one and ticked it again", (context) => [1, 2].forEach(() => tick(context, "a"))],
    ])("names it instead of ticking it once the collector %s", async (_name, act) => {
      const context = openSeeded(request);
      act(context);
      const before = linesOf(context);
      await context.arrive();
      expect(linesOf(context)).toEqual(before);
      expect(context.screen().notice).toEqual({ kind: "notMarked", skipped: [available] });
    });

    it("still ticks it when only the day was chosen", async () => {
      const context = openSeeded(request);
      context.controller.editDraft((draft) => setDraftDate(draft, "2026-12-20"));
      await context.arrive();
      expect(linesOf(context)?.map(([id]) => id)).toEqual(["a", "b"]);
    });

    it("names it instead of ticking it when the read unticked something", async () => {
      const context = openSeeded(request);
      await context.arrive(withBalance("a", 9000));
      expect(linesOf(context)).toEqual([]);
      expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped: [available] });
    });

    it("never trades the payment being written for one in another currency", async () => {
      const products = [REQUEST.products[0], { id: "u", name: "Vinland Saga" }];
      const context = openSeeded({ products, seed: buildSeed(without("u")) });
      context.controller.editDraft((draft) => setDraftAmount(draft, "a", "15"));
      await context.arrive(withBalance("a", 9000));
      expect(linesOf(context)).toEqual([]);
      const skipped = [{ id: "u", name: "Vinland Saga", reason: "available" }];
      expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped });
    });

    it("names it next to a payment that was not saved", async () => {
      const context = openSeeded(request);
      context.api.pay.mockResolvedValueOnce({ ok: false, error: "validation" });
      context.controller.save();
      await settle();
      await context.arrive();
      expect(linesOf(context)?.map(([id]) => id)).toEqual(["a"]);
      expect(context.screen().notice).toEqual({ kind: "notSaved", skipped: [available] });
    });

    it("does not mix it with another currency ticked meanwhile", async () => {
      const context = openSeeded({ ...request, products: [request.products[1]] });
      tick(context, "u");
      await context.arrive();
      expect(linesOf(context)?.map(([id]) => id)).toEqual(["u"]);
      const skipped = [{ id: "b", name: "Going Merry", reason: "otherCurrency" }];
      expect(context.screen().notice).toEqual({ kind: "notMarked", skipped });
    });
  });

  it("mentions the read only once it is slow", async () => {
    const context = openSeeded();
    await vi.advanceTimersByTimeAsync(SLOW_READ_MS - 1);
    expect(context.screen().refresh).toBe("idle");
    await vi.advanceTimersByTimeAsync(1);
    expect(context.screen().refresh).toBe("slow");
    await context.arrive();
    expect(context.screen().refresh).toBe("idle");
  });

  it("offers another try when the read fails, without touching what was written", async () => {
    const context = openSeeded();
    tick(context, "a");
    await context.fail();
    expect(context.screen()).toMatchObject({ phase: "editing", refresh: "failed", store: { isUnread: true } });
    tick(context, "b");
    context.controller.retryRefresh();
    expect(context.screen().refresh).toBe("slow");
    await context.arrive();
    expect(context.screen()).toMatchObject({ refresh: "idle", store: { isUnread: false } });
    expect(linesOf(context)?.map(([id]) => id)).toEqual(["a", "b"]);
  });

  it("tells an ended session apart from a failed read", async () => {
    const context = openSeeded();
    await context.fail("unauthorized");
    expect(context.screen()).toMatchObject({ phase: "editing", refresh: "signedOut" });
  });

  it("closes the list when the store has nothing left to pay", async () => {
    const context = openSeeded({ products: REQUEST.products });
    await context.arrive(null);
    expect(context.screen()).toMatchObject({
      phase: "loadError",
      loadError: { kind: "nothingToPay" },
      notice: { kind: "changed", names: ["Chopper"] },
    });
  });

  it("saves before the read with the balances on screen, and ignores the read that comes later", async () => {
    const context = openSeeded({ products: REQUEST.products }, setup({ pay: vi.fn(never) }));
    expect(context.controller.save()).toBe("sent");
    const lines = [{ productId: "a", amountMinor: 15000, balanceMinor: 15000 }];
    expect(context.api.pay.mock.calls[0][0]).toMatchObject({ lines, paymentDate: "2026-12-23" });
    const { draft, store } = context.screen();
    await context.arrive(withBalance("a", 9000));
    await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
    expect(context.screen()).toMatchObject({ phase: "saving", refresh: "idle", notice: null });
    expect(context.screen().draft).toBe(draft);
    expect(context.screen().store).toBe(store);
  });

  it("goes through the usual review when the server finds a balance out of date", async () => {
    const context = openSeeded({ products: REQUEST.products });
    context.api.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "a", reason: "BALANCE_CHANGED" }],
    });
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "conflict", conflicts: [{ name: "Chopper" }] });
    await context.arrive(withBalance("a", 9000));
    context.controller.review();
    expect(context.screen()).toMatchObject({ phase: "editing", store: { isUnread: false } });
    expect(linesOf(context)).toEqual([]);
  });

  it("completes the list after a payment that was not saved cancelled its read", async () => {
    const context = openSeeded({ products: REQUEST.products, seed: buildSeed(without("b")) });
    context.api.pay.mockResolvedValueOnce({ ok: false, error: "DATE_IN_FUTURE" });
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "dateRefused" } });
    await context.arrive();
    expect(context.screen()).toMatchObject({ notice: { kind: "dateRefused" }, store: { isUnread: false } });
    expect(context.screen().store?.products.map(({ id }) => id)).toContain("b");
  });

  it("ignores a read that lands after moving on to another store", async () => {
    const context = openSeeded();
    const arriveLate = context.arrive;
    const [firstRead] = [context.api.read.mock.results[0].value as Promise<unknown>];
    context.controller.requestClose();
    const other = buildSeed([PRODUCTS[0]]);
    context.api.read.mockImplementation(never);
    context.controller.open({ ...OTHER_REQUEST, seed: { ...other, store: { id: "s2", name: "Kenshin" } } });
    await arriveLate();
    await firstRead;
    expect(context.screen().store).toMatchObject({ store: { id: "s2" }, isUnread: true });
    expect(context.screen().store?.products).toHaveLength(1);
  });

  it("still belongs to a payment nobody has an answer for", async () => {
    const context = setup();
    await leaveSlowPayment(context);
    context.controller.open({ ...OTHER_REQUEST, seed: buildSeed() });
    expect(context.screen()).toMatchObject({ phase: "checking", isEarlierPayment: true, request: { storeId: "s1" } });
  });
});

describe("what the collector already touched", () => {
  const [a, b, n, u, r] = PRODUCTS;
  const c = { ...u, id: "c", name: "Kingdom", balanceMinor: 1000, lineTotalMinor: 1000, paidMinor: 0 };
  const LIST = [a, b, n, u, c, r];
  const products = [
    { id: "a", name: "Chopper" },
    { id: "u", name: "Vinland Saga" },
  ];
  const toggle = (context: ReturnType<typeof setup>, id: string) =>
    context.controller.editDraft((draft, { products: list }) => toggleDraftProduct(draft, list, id));
  const linesOf = (context: ReturnType<typeof setup>) =>
    context.screen().draft?.lines.map(({ productId, raw }) => [productId, raw]);
  const changed = buildStore(
    LIST.map((product) => (product.id === "u" ? { ...product, balanceMinor: 4200 } : product)),
  );

  /** Two currencies chosen on the list: only the first fits. The collector swaps it for the other. */
  function swapCurrency() {
    let answer = (_result: PayableProductsResult) => {};
    const context = setup({ read: vi.fn(() => new Promise<PayableProductsResult>((resolve) => (answer = resolve))) });
    context.controller.open({ ...REQUEST, products, seed: buildSeed(LIST) });
    toggle(context, "a");
    toggle(context, "u");
    const arrive = async (store: PayableStore) => {
      answer({ ok: true, store });
      await settle();
    };
    return { ...context, arrive };
  }

  it("says at once which chosen product on screen does not fit", () => {
    const context = setup({ read: vi.fn(never) });
    context.controller.open({ ...REQUEST, products, seed: buildSeed(LIST) });
    const skipped = [{ id: "u", name: "Vinland Saga", reason: "otherCurrency" }];
    expect(context.screen().notice).toEqual({ kind: "notMarked", skipped });
  });

  it("does not trade a deposit for the whole new balance", async () => {
    const context = swapCurrency();
    context.controller.editDraft((draft) => setDraftAmount(draft, "u", "3.25"));
    await context.arrive(changed);
    expect(linesOf(context)).toEqual([]);
    expect(context.screen().notice).toEqual({ kind: "changed", names: ["Vinland Saga"], skipped: [] });
  });

  it("does not tick another product on screen when the read unticks the only one", async () => {
    let answer = (_result: PayableProductsResult) => {};
    const context = setup({ read: vi.fn(() => new Promise<PayableProductsResult>((resolve) => (answer = resolve))) });
    context.controller.open({ ...REQUEST, products, seed: buildSeed(LIST) });
    const store = buildStore(LIST.map((product) => (product.id === "a" ? { ...product, balanceMinor: 900 } : product)));
    answer({ ok: true, store });
    await settle();
    expect(linesOf(context)).toEqual([]);
    // With nothing ticked, its currency is no longer what keeps it out.
    const skipped = [{ id: "u", name: "Vinland Saga", reason: "available" }];
    expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped });
  });

  it("does not bring back a product unticked by hand", async () => {
    const context = swapCurrency();
    toggle(context, "c");
    toggle(context, "u");
    await context.arrive(buildStore(LIST));
    expect(linesOf(context)).toEqual([["c", "10.00"]]);
  });

  it("does not bring back what a conflict took out", async () => {
    const context = swapCurrency();
    context.controller.editDraft((draft) => setDraftAmount(draft, "u", "3.25"));
    toggle(context, "c");
    context.api.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "u", reason: "BALANCE_CHANGED" }],
    });
    context.controller.save();
    await settle();
    await context.arrive(changed);
    context.controller.review();
    expect(context.screen().phase).toBe("editing");
    expect(linesOf(context)).toEqual([["c", "10.00"]]);
  });

  it("does not add to a payment already sent something that was not on screen", async () => {
    const context = setup({ read: vi.fn(never) });
    context.controller.open({ ...REQUEST, products: [products[0], { id: "b", name: "Merry" }], seed: buildSeed([a]) });
    context.api.pay.mockResolvedValueOnce({ ok: false, error: "validation" });
    context.api.read.mockResolvedValue({ ok: true, store: buildStore(LIST) });
    context.controller.save();
    await settle();
    await settle();
    expect(context.screen()).toMatchObject({
      phase: "editing",
      notice: { kind: "notSaved" },
      store: { isUnread: false },
    });
    expect(linesOf(context)?.map(([id]) => id)).toEqual(["a"]);
  });

  it("keeps a day chosen on purpose, also when it is the one the screen opened with", async () => {
    const context = swapCurrency();
    context.controller.editDraft((draft) => setDraftDate(setDraftDate(draft, "2026-12-20"), "2026-12-23"));
    await context.arrive({ ...buildStore(LIST), today: "2026-12-24" });
    expect(context.screen().draft?.paymentDate).toBe("2026-12-23");
  });

  it("asks for the store of the account the screen was opened with", async () => {
    const context = setup();
    await openReady(context);
    expect(context.api.read).toHaveBeenCalledExactlyOnceWith(
      { storeId: "s1", userId: USER_ID },
      expect.any(AbortSignal),
    );
  });
});

describe("a read nobody waits for any more", () => {
  /** Reads that only end when they are aborted, as a slow `fetch` does. */
  function setupSlowReads() {
    const signals: AbortSignal[] = [];
    const read = vi.fn<PayProductsApi["read"]>((_request, signal) => {
      signals.push(signal);
      return new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    });
    const context = setup({ read });
    return { ...context, isAborted: () => signals.map((signal) => signal.aborted) };
  }

  it("ends when the payment is sent, which goes out at once", async () => {
    const context = setupSlowReads();
    context.api.pay.mockImplementation(() => {
      expect(context.isAborted()).toEqual([true]);
      return never();
    });
    context.controller.open({ ...REQUEST, seed: buildSeed() });
    expect(context.isAborted()).toEqual([false]);
    context.controller.save();
    expect(context.api.pay).toHaveBeenCalledOnce();
    await settle();
    expect(context.screen().phase).toBe("saving");
    expect(context.effects.report).not.toHaveBeenCalled();
  });

  it("ends on closing, and leaves the next store alone", async () => {
    const context = setupSlowReads();
    context.controller.open(REQUEST);
    context.controller.requestClose();
    expect(context.isAborted()).toEqual([true]);
    context.controller.open(OTHER_REQUEST);
    await settle();
    expect(context.isAborted()).toEqual([true, false]);
    expect(context.screen()).toMatchObject({ phase: "loading", request: { storeId: "s2" }, loadError: null });
    expect(context.effects.report).not.toHaveBeenCalled();
  });

  it("ends with the screen's owner", async () => {
    const context = setupSlowReads();
    context.controller.open({ ...REQUEST, seed: buildSeed() });
    context.controller.dispose();
    await settle();
    expect(context.isAborted()).toEqual([true]);
    expect(context.screen().refresh).toBe("idle");
    expect(context.effects.report).not.toHaveBeenCalled();
  });

  it("still reports a read that failed by itself", async () => {
    const context = setup({ read: vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))) });
    context.controller.open({ ...REQUEST, seed: buildSeed() });
    await settle();
    expect(context.effects.report).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError), "read");
    expect(context.screen().refresh).toBe("failed");
  });
});

describe("saving", () => {
  it("does not send an invalid payment", async () => {
    const context = setup();
    await openReady(context);
    context.controller.editDraft((draft) => setDraftAmount(draft, "a", ""));
    expect(context.controller.save()).toBe("invalid");
    expect(context.api.pay).not.toHaveBeenCalled();
    expect(context.screen().hasTriedSaving).toBe(true);
  });

  it("freezes what was sent: no second send, no edit, no way to close it by accident", async () => {
    const context = setup({ pay: vi.fn(never) });
    await openReady(context);
    expect(context.controller.save()).toBe("sent");
    expect(context.controller.save()).toBe("ignored");
    const sent = context.screen().draft;
    context.controller.editDraft((draft) => setDraftAmount(draft, "a", "1"));
    context.controller.requestClose();
    expect(context.screen().draft).toBe(sent);
    expect(context.controller.getState().isOpen).toBe(true);
    expect(context.api.pay).toHaveBeenCalledTimes(1);
  });

  it("closes and announces the server's receipt", async () => {
    const context = setup();
    await openReady(context);
    context.controller.save();
    await settle();
    expect(context.controller.getState().isOpen).toBe(false);
    const [payment, details] = context.effects.onRecorded.mock.calls[0];
    expect(payment.receipt.totalMinor).toBe(15000);
    expect(details).toEqual({ fromScreen: true });
    expect(readPendingAttempt(USER_ID)).toBeNull();
  });

  it.each([
    ["KEY_CLOSED", "notSaved"],
    ["validation", "notSaved"],
    ["unauthorized", "signedOut"],
    ["DATE_IN_FUTURE", "dateRefused"],
  ] as const)("keeps the draft after %s and uses a new key next time", async (error, notice) => {
    const context = setup();
    context.api.pay.mockResolvedValueOnce({ ok: false, error });
    await openReady(context);
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: notice } });
    expect(context.screen().draft?.lines).toHaveLength(1);
    context.controller.save();
    const keys = context.api.pay.mock.calls.map(([input]) => (input as PayProductsInput).key);
    expect(new Set(keys).size).toBe(2);
  });
});

describe("a conflict", () => {
  it("unticks what changed, names it, and never saves it without a new tick", async () => {
    const context = setup();
    context.api.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "a", reason: "BALANCE_CHANGED" }],
    });
    await openReady(context);
    context.controller.editDraft((draft, { products }) => toggleDraftProduct(draft, products, "b"));
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({
      phase: "conflict",
      conflicts: [{ productId: "a", name: "Chopper", reason: "BALANCE_CHANGED" }],
    });
    expect(context.api.read).toHaveBeenCalledTimes(2);
    context.controller.review();
    expect(context.screen().phase).toBe("editing");
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["b"]);
    expect(context.effects.onConflict).toHaveBeenCalledWith("s1", 1);
  });

  it("also names a product that vanished meanwhile, before the rest can be paid", async () => {
    const context = setup();
    context.api.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "a", reason: "BALANCE_CHANGED" }],
    });
    context.controller.open({ ...REQUEST, products: ["a", "b", "r"].map((id) => ({ id, name: id })) });
    await settle();
    const withoutMerry = buildStore(PRODUCTS.filter((product) => product.id !== "b"));
    context.api.read.mockResolvedValue({ ok: true, store: withoutMerry });
    context.controller.save();
    await settle();
    context.controller.review();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "changed", names: ["Going Merry"] } });
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["r"]);
  });

  it("waits for the new data when it is reviewed before it arrives", async () => {
    const context = setup();
    context.api.pay.mockResolvedValueOnce({
      ok: false,
      error: "CONFLICT",
      conflicts: [{ productId: "a", reason: "ALREADY_PAID" }],
    });
    await openReady(context);
    let arrive = (_result: PayableProductsResult) => {};
    context.api.read.mockImplementationOnce(() => new Promise((resolve) => (arrive = resolve)));
    context.controller.save();
    await settle();
    context.controller.review();
    expect(context.screen().phase).toBe("loading");
    arrive({ ok: true, store: buildStore() });
    await settle();
    expect(context.screen().phase).toBe("editing");
    expect(context.api.read).toHaveBeenCalledTimes(2);
  });
});

describe("an answer that is lost", () => {
  it.each([
    ["a dropped connection", () => Promise.reject(new Error("network"))],
    ["a server error", async () => ({ ok: false as const, error: "server_error" as const })],
    ["a reused key", async () => ({ ok: false as const, error: "KEY_REUSED" as const })],
  ])("asks what happened after %s and announces the payment that was saved", async (_name, pay) => {
    const context = setup({ pay: vi.fn(pay) });
    await openReady(context);
    let answer = (_receipt: ReturnType<typeof buildReceipt>) => {};
    context.api.resolve.mockImplementationOnce(
      () => new Promise((resolve) => (answer = (receipt) => resolve({ status: "recorded", receipt }))),
    );
    context.controller.save();
    await settle();
    expect(context.screen().phase).toBe("checking");
    const input = context.api.pay.mock.calls[0][0];
    expect(context.api.resolve).toHaveBeenCalledWith({ key: input.key, userId: USER_ID });
    answer(buildReceipt(input));
    await settle();
    expect(context.effects.onRecorded).toHaveBeenCalledTimes(1);
    expect(context.controller.getState().isOpen).toBe(false);
  });

  it("passes on the progress earned when it was the question that found the payment", async () => {
    const context = setup({ pay: vi.fn(() => Promise.reject(new Error("network"))) });
    const progression = { pointsDelta: 5, rankUp: { from: 1, to: 2 }, medalsUnlocked: [] };
    await openReady(context);
    context.api.resolve.mockImplementationOnce(async () => ({
      status: "recorded",
      receipt: buildReceipt(context.api.pay.mock.calls[0][0]),
      progression,
    }));
    context.controller.save();
    await settle();
    expect(context.effects.onRecorded.mock.calls[0][0].progression).toEqual(progression);
  });

  it("gives the draft back when it was not saved", async () => {
    const context = setup({ pay: vi.fn(() => Promise.reject(new Error("network"))) });
    await openReady(context);
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "notSaved" } });
    expect(context.screen().draft?.lines).toHaveLength(1);
  });

  it("keeps asking while the question itself fails", async () => {
    const context = setup({ pay: vi.fn(() => Promise.reject(new Error("network"))) });
    context.api.resolve.mockRejectedValueOnce(new Error("network")).mockRejectedValueOnce(new Error("network"));
    await openReady(context);
    context.controller.save();
    await settle();
    expect(context.screen().phase).toBe("checking");
    await vi.advanceTimersByTimeAsync(3000);
    expect(context.api.resolve).toHaveBeenCalledTimes(3);
    expect(context.screen().phase).toBe("editing");
  });

  it("lets the collector leave a slow one, and any store then shows that payment and nothing else", async () => {
    const context = setup();
    await leaveSlowPayment(context);
    expect(context.controller.getState().isOpen).toBe(false);

    context.controller.open(OTHER_REQUEST);
    await settle();
    expect(context.screen()).toMatchObject({
      phase: "checking",
      isEarlierPayment: true,
      request: { storeId: "s1", storeName: "Pop Dealer" },
    });
    expect(context.controller.save()).toBe("ignored");
    expect(context.api.read).toHaveBeenCalledTimes(1);
    expect(context.api.pay).toHaveBeenCalledTimes(1);
  });

  it("announces it with a way to undo it, also when it paid the last product", async () => {
    const context = setup();
    const { answer, recorded, input } = await leaveSlowPayment(context);
    context.api.read.mockResolvedValue({ ok: true, store: null });
    context.controller.open(REQUEST);
    await answer(recorded);
    expect(context.effects.onRecorded.mock.calls[0][0]).toMatchObject({ key: input.key, receipt: recorded.receipt });
    expect(context.controller.getState().isOpen).toBe(false);
  });

  it("gives the selection back when it was not saved, although another store was tapped", async () => {
    const context = setup();
    const { answer } = await leaveSlowPayment(context);
    context.controller.open(OTHER_REQUEST);
    await answer({ ok: false, error: "KEY_CLOSED" });
    expect(context.screen()).toMatchObject({
      phase: "editing",
      notice: { kind: "notSaved" },
      request: { storeId: "s1" },
      store: { store: { id: "s1" } },
    });
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["a"]);
  });

  it.each([
    ["on the screen opened again", true],
    ["from its notice", false],
  ])("explains a conflict that arrives after leaving, %s", async (_name, isReopened) => {
    const context = setup();
    const { answer } = await leaveSlowPayment(context, ["a", "b"]);
    if (isReopened) context.controller.open(REQUEST);
    await answer({ ok: false, error: "CONFLICT", conflicts: [{ productId: "a", reason: "DATE_BEFORE_PURCHASE" }] });
    if (!isReopened) {
      context.controller.reopen(context.effects.onNotSaved.mock.calls[0][0]);
      await settle();
    }
    expect(context.screen()).toMatchObject({ phase: "conflict", conflicts: [{ productId: "a", name: "Chopper" }] });
    context.controller.review();
    expect(context.screen().phase).toBe("editing");
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["b"]);
  });

  it("says after a reload that the earlier payment was not saved", async () => {
    writePendingAttempt(USER_ID, { key: createAttemptKey(), storeId: "s1" });
    const context = setup();
    let answer = () => {};
    context.api.resolve.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve({ status: "closed" }))),
    );
    context.controller.resume();
    context.controller.open(OTHER_REQUEST);
    answer();
    await settle();
    expect(context.screen()).toMatchObject({
      phase: "editing",
      notice: { kind: "earlierNotSaved" },
    });
  });

  it("keeps the payment pending when the session is no longer theirs, and asks again on request", async () => {
    const context = setup({ pay: vi.fn(() => Promise.reject(new Error("network"))) });
    context.api.resolve.mockResolvedValueOnce({ status: "unverified" });
    await openReady(context);
    context.controller.save();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "loadError", loadError: { kind: "unverified" } });
    expect(readPendingAttempt(USER_ID)?.key).toBe(context.api.pay.mock.calls[0][0].key);
    context.controller.requestClose();
    expect(context.effects.onNotSaved).not.toHaveBeenCalled();

    context.api.resolve.mockResolvedValueOnce({ status: "unverified" });
    context.controller.open(OTHER_REQUEST);
    await settle();
    context.controller.retryLoad();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "notSaved" } });
  });

  it("announces from outside an answer that arrives after leaving", async () => {
    let answer = (_value: unknown) => {};
    const context = setup({ pay: vi.fn(() => new Promise<never>((resolve) => (answer = resolve as typeof answer))) });
    await openReady(context);
    context.controller.save();
    await vi.advanceTimersByTimeAsync(SLOW_ANSWER_MS);
    context.controller.requestClose();
    answer({ ok: false, error: "KEY_CLOSED" });
    await settle();
    const [attempt] = context.effects.onNotSaved.mock.calls[0];
    context.controller.reopen(attempt);
    await settle();
    expect(context.screen().draft?.lines.map((line) => line.productId)).toEqual(["a"]);
  });

  it("picks up after a reload with the same key", async () => {
    const first = setup({ pay: vi.fn(never) });
    await openReady(first);
    first.controller.save();
    const input = first.api.pay.mock.calls[0][0];

    const reloaded = setup({
      resolve: vi.fn(async () => ({ status: "recorded" as const, receipt: buildReceipt(input) })),
    });
    reloaded.controller.resume();
    await settle();
    expect(reloaded.api.resolve).toHaveBeenCalledWith({ key: input.key, userId: USER_ID });
    expect(reloaded.effects.onRecorded.mock.calls[0][0]).toMatchObject({ key: input.key, storeId: "s1" });
    expect(readPendingAttempt(USER_ID)).toBeNull();
  });
});

describe("leaving", () => {
  it("asks first when there is work to lose, and goes where it was heading", async () => {
    const context = setup();
    await openReady(context);
    context.controller.editDraft((draft) => setDraftAmount(draft, "a", "20"));
    context.controller.requestClose("/es/orders");
    expect(context.screen().phase).toBe("confirmExit");
    context.controller.stay();
    expect(context.screen().draft?.lines[0].raw).toBe("20");
    context.controller.requestClose("/es/orders");
    context.controller.leave();
    expect(context.controller.getState().isOpen).toBe(false);
    expect(context.effects.navigate).toHaveBeenCalledWith("/es/orders");
  });

  it("closes at once when there is nothing to lose", async () => {
    const context = setup();
    await openReady(context);
    context.controller.requestClose();
    expect(context.controller.getState().isOpen).toBe(false);
    expect(context.effects.navigate).not.toHaveBeenCalled();
  });
});

describe("undoing", () => {
  async function pay(context: ReturnType<typeof setup>) {
    await openReady(context);
    context.controller.editDraft((draft) => setDraftAmount(draft, "a", "20"));
    context.controller.save();
    await settle();
    return context.effects.onRecorded.mock.calls[0][0];
  }

  it("comes back to the same draft", async () => {
    const context = setup();
    const payment = await pay(context);
    void context.controller.undo(payment);
    expect(context.screen().phase).toBe("loading");
    await settle();
    expect(context.api.undo).toHaveBeenCalledWith({ key: payment.key, userId: USER_ID });
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "undone" } });
    expect(context.screen().draft?.lines[0].raw).toBe("20.00");
  });

  it("explains a payment that can no longer be undone", async () => {
    const context = setup({ undo: vi.fn(async () => ({ ok: false as const, error: "CHANGED" as const })) });
    await context.controller.undo(await pay(context));
    expect(context.screen().loadError).toEqual({ kind: "undoChanged", name: "Chopper" });
  });

  it("can be tried again after a dropped connection", async () => {
    const context = setup();
    context.api.undo.mockRejectedValueOnce(new Error("network"));
    await context.controller.undo(await pay(context));
    expect(context.screen().loadError?.kind).toBe("undo");
    context.controller.retryLoad();
    await settle();
    expect(context.api.undo).toHaveBeenCalledTimes(2);
    expect(context.screen().phase).toBe("editing");
  });

  it("does not disturb another payment already on screen", async () => {
    const context = setup();
    const payment = await pay(context);
    await openReady(context);
    await context.controller.undo(payment);
    expect(context.screen()).toMatchObject({ phase: "editing", notice: null });
    expect(context.effects.onUndone).toHaveBeenCalledTimes(1);
  });

  it("reads the store again under another payment being edited, and keeps the amounts written", async () => {
    const context = setup();
    const payment = await pay(context);
    const afterPaying = buildStore(
      PRODUCTS.map((product) => (product.id === "a" ? { ...product, balanceMinor: 13000 } : product)),
    );
    context.api.read.mockResolvedValueOnce({ ok: true, store: afterPaying });
    await openReady(context);
    context.controller.editDraft((draft, { products }) => toggleDraftProduct(draft, products, "b"));
    let arrive = () => {};
    context.api.read.mockImplementationOnce(
      () => new Promise((resolve) => (arrive = () => resolve({ ok: true, store: buildStore() }))),
    );
    void context.controller.undo(payment);
    await settle();
    context.controller.editDraft((draft) => setDraftAmount(draft, "b", "35"));
    arrive();
    await settle();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: { kind: "changed", names: ["Chopper"] } });
    expect(context.screen().draft?.lines).toMatchObject([{ productId: "b", raw: "35" }]);
    expect(context.screen().store?.products[0].balanceMinor).toBe(15000);
  });

  it("stays behind a payment that has no answer yet", async () => {
    const context = setup();
    const payment = await pay(context);
    context.api.pay.mockClear();
    await leaveSlowPayment(context);
    await context.controller.undo(payment);
    expect(context.controller.getState().isOpen).toBe(false);
    expect(context.effects.onUndone).toHaveBeenCalledTimes(1);
  });

  it("does not call a payment missing when the session ended", async () => {
    const context = setup({ undo: vi.fn(async () => ({ ok: false as const, error: "unauthorized" as const })) });
    await context.controller.undo(await pay(context));
    expect(context.screen().loadError).toEqual({ kind: "signedOut" });
  });
});

describe("a controller that is gone", () => {
  it.each([
    ["the payment", "pay"],
    ["the question about it", "resolve"],
  ] as const)("ignores a late answer to %s, and leaves the next account's attempt alone", async (_name, late) => {
    const context = setup();
    const { answer, recorded } = await leaveSlowPayment(context);
    let resolve = () => {};
    context.api.resolve.mockImplementation(
      () => new Promise((done) => (resolve = () => done({ status: "recorded", receipt: recorded.receipt }))),
    );
    context.controller.open(REQUEST);
    context.controller.dispose();
    const next = { key: createAttemptKey(), storeId: "s9" };
    writePendingAttempt("u2", next);
    if (late === "pay") await answer(recorded);
    else resolve();
    await settle();
    expect(context.effects.onRecorded).not.toHaveBeenCalled();
    expect(readPendingAttempt("u2")).toEqual(next);
  });

  it("leaves its own attempt stored for the next one to settle", async () => {
    const context = setup();
    const { answer, recorded, input } = await leaveSlowPayment(context);
    context.controller.dispose();
    await answer(recorded);
    expect(readPendingAttempt(USER_ID)?.key).toBe(input.key);
  });
});

describe("the attempt key", () => {
  it("is a UUID also where randomUUID does not exist", () => {
    const { randomUUID } = crypto;
    Object.defineProperty(crypto, "randomUUID", { value: undefined, configurable: true });
    try {
      expect(createAttemptKey()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    } finally {
      Object.defineProperty(crypto, "randomUUID", { value: randomUUID, configurable: true });
    }
  });

  it("ignores a stored attempt that is not one", () => {
    sessionStorage.setItem(`pandatrack:payment-attempt:${USER_ID}`, '{"key":"nope","storeId":"s1"}');
    expect(readPendingAttempt(USER_ID)).toBeNull();
  });

  it("only forgets the exact payment that was settled", () => {
    const stored = { key: createAttemptKey(), storeId: "s1" };
    writePendingAttempt(USER_ID, stored);
    clearPendingAttempt(USER_ID, createAttemptKey());
    clearPendingAttempt("u2", stored.key);
    expect(readPendingAttempt(USER_ID)).toEqual(stored);
    clearPendingAttempt(USER_ID, stored.key);
    expect(sessionStorage).toHaveLength(0);
  });

  it("stores nothing that tells the next person who paid what, or where", async () => {
    const context = setup();
    const { input } = await leaveSlowPayment(context);
    expect(Object.values({ ...sessionStorage })).toEqual([JSON.stringify({ key: input.key, storeId: "s1" })]);
  });

  it("still blocks a second payment after another account paid in the same tab", async () => {
    const before = setup();
    const { input } = await leaveSlowPayment(before);
    before.controller.dispose();

    const other = setup({}, buildStore(), "u2");
    other.controller.resume();
    await openReady(other);
    other.controller.save();
    await settle();
    expect(other.effects.onRecorded).toHaveBeenCalledTimes(1);
    expect(other.api.resolve).not.toHaveBeenCalled();

    const back = setup({ resolve: vi.fn(never) });
    back.controller.resume();
    back.controller.open(REQUEST);
    expect(back.screen()).toMatchObject({ phase: "checking", isEarlierPayment: true });
    expect(back.controller.save()).toBe("ignored");
    expect(back.api.resolve).toHaveBeenCalledWith({ key: input.key, userId: USER_ID });
  });

  it("still blocks a second payment when storage refuses to keep the first", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      const before = setup();
      const { input } = await leaveSlowPayment(before);
      before.controller.dispose();
      expect(readPendingAttempt("u2")).toBeNull();

      const back = setup();
      back.controller.resume();
      expect(back.api.resolve).toHaveBeenCalledWith({ key: input.key, userId: USER_ID });
      back.controller.open(REQUEST);
      expect(back.screen().phase).toBe("checking");
      clearPendingAttempt(USER_ID, createAttemptKey());
      expect(readPendingAttempt(USER_ID)?.key).toBe(input.key);
      await settle();
      expect(readPendingAttempt(USER_ID)).toBeNull();
    } finally {
      setItem.mockRestore();
    }
  });

  it("never asks about, shows or erases an attempt left by another account", async () => {
    const theirs = { key: createAttemptKey(), storeId: "s9" };
    writePendingAttempt("someone-else", theirs);
    const context = setup();
    context.controller.resume();
    await openReady(context);
    expect(context.api.resolve).not.toHaveBeenCalled();
    expect(context.effects.onNotSaved).not.toHaveBeenCalled();
    expect(context.screen()).toMatchObject({ phase: "editing", notice: null });
    expect(readPendingAttempt("someone-else")).toEqual(theirs);
  });
});

describe("next to other writes that move the balances", () => {
  /** The store before and after the write, read as it is at the moment of asking. */
  const BEFORE = buildStore();
  const AFTER = buildStore(PRODUCTS.map((row) => (row.id === "a" ? { ...row, balanceMinor: 6000 } : row)));

  function openDuringWrite() {
    let server = BEFORE;
    const context = setup();
    const reads: Array<{ signal: AbortSignal; answer: () => Promise<void> }> = [];
    context.api.read.mockImplementation((_request, signal) => {
      const result = { ok: true as const, store: server };
      return new Promise((resolve) =>
        reads.push({
          signal,
          answer: async () => {
            resolve(result);
            await settle();
          },
        }),
      );
    });
    const startWrite = () => {
      let end = (_isConfirmed: boolean) => {};
      const write = new Promise<{ ok: boolean }>((resolve) => (end = (ok) => resolve({ ok })));
      void context.writes.track(write);
      return async (isConfirmed: boolean) => {
        if (isConfirmed) server = AFTER;
        end(isConfirmed);
        await settle();
      };
    };
    const open = (seed: ReturnType<typeof buildSeed> | null = buildSeed(AFTER.products)) =>
      context.controller.open({ ...REQUEST, seed });
    const writeAmount = () => context.controller.editDraft((draft) => setDraftAmount(draft, "a", "15"));
    const seen = () => ({
      lines: context.screen().draft?.lines.map(({ productId, raw }) => [productId, raw]),
      balance: context.screen().store?.products.find(({ id }) => id === "a")?.balanceMinor,
    });
    return { ...context, reads, startWrite, open, writeAmount, seen };
  }

  it("does not read until the write before it has ended, and stays usable meanwhile", async () => {
    const context = openDuringWrite();
    const endWrite = context.startWrite();
    context.open();
    context.writeAmount();
    await settle();
    expect(context.reads).toHaveLength(0);
    expect(context.screen()).toMatchObject({ phase: "editing", isReading: true });
    await endWrite(true);
    await context.reads[0].answer();
    expect(context.seen()).toEqual({ lines: [["a", "15"]], balance: 6000 });
    expect(context.screen()).toMatchObject({ notice: null, refresh: "idle", isReading: false });
  });

  it("waits for all of them", async () => {
    const context = openDuringWrite();
    const [endFirst, endSecond] = [context.startWrite(), context.startWrite()];
    context.open();
    await endFirst(true);
    expect(context.reads).toHaveLength(0);
    await endSecond(true);
    expect(context.reads).toHaveLength(1);
  });

  it("drops a read that a write crossed, and asks again when it ends", async () => {
    const context = openDuringWrite();
    context.open();
    context.writeAmount();
    const endWrite = context.startWrite();
    expect(context.reads[0].signal.aborted).toBe(true);
    await context.reads[0].answer();
    expect(context.seen()).toEqual({ lines: [["a", "15"]], balance: 6000 });
    expect(context.reads).toHaveLength(1);
    await endWrite(true);
    await context.reads[1].answer();
    expect(context.seen()).toEqual({ lines: [["a", "15"]], balance: 6000 });
  });

  it("reads again when a write ends after the list was confirmed", async () => {
    const context = openDuringWrite();
    context.open(buildSeed());
    await context.reads[0].answer();
    expect(context.seen().balance).toBe(15000);
    await context.startWrite()(true);
    await context.reads[1].answer();
    expect(context.seen()).toEqual({ lines: [], balance: 6000 });
    expect(context.screen().notice).toMatchObject({ kind: "changed", names: ["Chopper"] });
  });

  it("shows the balance as it was when the write is refused, and says what was unticked", async () => {
    const context = openDuringWrite();
    const endWrite = context.startWrite();
    context.open();
    await endWrite(false);
    await context.reads[0].answer();
    expect(context.seen()).toEqual({ lines: [], balance: 15000 });
    expect(context.screen().notice).toMatchObject({ kind: "changed", names: ["Chopper"] });
  });

  it("sends a payment at once, whatever is still unanswered", async () => {
    const context = openDuringWrite();
    context.startWrite();
    context.open();
    expect(context.controller.save()).toBe("sent");
    expect(context.api.pay).toHaveBeenCalledOnce();
    await settle();
    expect(context.effects.onRecorded).toHaveBeenCalledOnce();
  });

  it("leaves a payment being sent alone when a write ends, and reads if it was not saved", async () => {
    const context = openDuringWrite();
    context.open(buildSeed());
    await context.reads[0].answer();
    let answer = (_result: PayProductsResult) => {};
    context.api.pay.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    context.controller.save();
    await context.startWrite()(true);
    expect(context.screen().phase).toBe("saving");
    expect(context.reads).toHaveLength(1);
    answer({ ok: false, error: "validation" });
    await settle();
    expect(context.reads).toHaveLength(2);
  });

  it("reads by itself once a write without an answer is given up", async () => {
    const context = openDuringWrite();
    const endWrite = context.startWrite();
    context.open();
    context.writeAmount();
    await vi.advanceTimersByTimeAsync(SLOW_READ_MS);
    expect(context.screen().refresh).toBe("slow");
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS - SLOW_READ_MS - 1);
    expect(context.reads).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(context.reads).toHaveLength(1);
    // The write did reach the server, so the balance is the one on screen and nothing is unticked.
    await endWrite(true);
    expect(context.reads[0].signal.aborted).toBe(true);
    await context.reads[1].answer();
    expect(context.seen()).toEqual({ lines: [["a", "15"]], balance: 6000 });
    expect(context.screen()).toMatchObject({ notice: null, refresh: "idle", isReading: false });
  });

  it("unticks only what the server has with another balance when it reads without waiting any more", async () => {
    const context = openDuringWrite();
    const endWrite = context.startWrite();
    context.open();
    context.controller.editDraft((draft, { products }) => toggleDraftProduct(draft, products, "b"));
    context.controller.editDraft((draft) => setDraftAmount(draft, "b", "35"));
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    await context.reads[0].answer();
    expect(context.seen()).toEqual({ lines: [["b", "35"]], balance: 15000 });
    expect(context.screen().notice).toEqual({ kind: "changed", names: ["Chopper"], skipped: [] });
    // It ended after all: what was read is from before it.
    await endWrite(true);
    await context.reads[1].answer();
    expect(context.seen()).toEqual({ lines: [["b", "35"]], balance: 6000 });
  });

  it("does not hold back another store, nor another try, once it is given up", async () => {
    const context = openDuringWrite();
    context.startWrite();
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    context.controller.open(OTHER_REQUEST);
    expect(context.reads).toHaveLength(1);
    context.controller.requestClose();
    context.api.read.mockResolvedValueOnce({ ok: false, error: "server_error" });
    context.open(null);
    await settle();
    expect(context.screen()).toMatchObject({ phase: "loadError", loadError: { kind: "read" } });
    context.controller.retryLoad();
    expect(context.reads).toHaveLength(2);
  });

  /** One write after another, so that there is always a recent one without an answer. */
  async function keepWriting(context: ReturnType<typeof openDuringWrite>, times: number) {
    for (let count = 0; count < times; count += 1) {
      context.startWrite();
      await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS / 4);
    }
  }

  it("says so after the same time however many writes follow, and goes on by itself when they stop", async () => {
    const context = openDuringWrite();
    context.open(buildSeed());
    await context.reads[0].answer();
    await keepWriting(context, 3);
    expect(context.screen()).toMatchObject({ refresh: "slow", isReading: true });
    await keepWriting(context, 1);
    expect(context.screen()).toMatchObject({ phase: "editing", refresh: "failed", isReading: false });
    await keepWriting(context, 5);
    expect(context.screen()).toMatchObject({ refresh: "failed", isReading: false });
    expect(context.effects.report).not.toHaveBeenCalled();
    expect(context.reads).toHaveLength(1);
    context.controller.retryRefresh();
    expect(context.screen()).toMatchObject({ refresh: "slow", isReading: true });
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    await context.reads[1].answer();
    expect(context.screen()).toMatchObject({ refresh: "idle", isReading: false });
  });

  it("gives the whole time to a write that comes long after the list was read", async () => {
    const context = openDuringWrite();
    context.open(buildSeed());
    await context.reads[0].answer();
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS * 2);
    context.startWrite();
    expect(context.screen()).toMatchObject({ refresh: "idle", isReading: true });
  });

  it("offers another try when there is no list yet, and shows it once nothing holds it back", async () => {
    const context = openDuringWrite();
    context.startWrite();
    context.open(null);
    await keepWriting(context, 4);
    expect(context.screen()).toMatchObject({ phase: "loadError", loadError: { kind: "read" } });
    await vi.advanceTimersByTimeAsync(WRITE_WAIT_MS);
    await context.reads[0].answer();
    expect(context.screen().phase).toBe("editing");
  });

  it("treats taking a payment back as one more of those writes", async () => {
    const context = openDuringWrite();
    context.open(buildSeed());
    let answer = () => {};
    context.api.undo.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve({ ok: true }))));
    const receipt = buildReceipt({ ...EMPTY_INPUT, storeId: "s1" });
    void context.controller.undo({ key: createAttemptKey(), storeId: "s1", receipt });
    expect(context.reads[0].signal.aborted).toBe(true);
    expect(context.reads).toHaveLength(1);
    answer();
    await settle();
    expect(context.reads).toHaveLength(2);
  });

  it("asks for nothing once closed", async () => {
    const context = openDuringWrite();
    const endWrite = context.startWrite();
    context.open();
    context.controller.leave();
    await endWrite(true);
    expect(context.reads).toHaveLength(0);
  });

  it("stops listening when it is disposed of", async () => {
    const context = openDuringWrite();
    context.open();
    context.controller.dispose();
    await context.startWrite()(true);
    expect(context.reads).toHaveLength(1);
  });
});

describe("a payment that was not saved over a list that changed", () => {
  it.each([
    ["validation", "notSaved"],
    ["unauthorized", "signedOut"],
    ["DATE_IN_FUTURE", "dateRefused"],
  ] as const)("keeps saying what became of it (%s) next to what changed", async (error, kind) => {
    const context = setup({ pay: vi.fn(async () => ({ ok: false as const, error })) });
    context.controller.open({ ...REQUEST, seed: buildSeed() });
    context.api.read.mockResolvedValue({
      ok: true,
      store: buildStore(PRODUCTS.map((row) => (row.id === "a" ? { ...row, balanceMinor: 9000 } : row))),
    });
    context.controller.save();
    await settle();
    expect(context.screen().notice).toEqual({ kind, names: ["Chopper"], skipped: [] });
  });
});
