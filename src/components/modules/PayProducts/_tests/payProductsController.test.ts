import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type {
  PayableProductsResult,
  PayableStore,
  PayProductsInput,
  PayProductsResult,
} from "@/lib/orders/payProducts.types";
import { setDraftAmount, toggleDraftProduct } from "@/lib/orders/payProductsDraft";
import { createPayProductsController, SLOW_ANSWER_MS, type PayProductsApi } from "../payProductsController";
import {
  clearPendingAttempt,
  createAttemptKey,
  readPendingAttempt,
  writePendingAttempt,
} from "@/lib/orders/paymentAttempt";
import { buildReceipt, buildStore, PRODUCTS } from "./payProductsFixtures";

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
  const controller = createPayProductsController(api, userId, effects);
  return { api, effects, controller, screen: () => controller.getState().screen! };
}

const settle = () => vi.advanceTimersByTimeAsync(0);
const never = () => new Promise<never>(() => {});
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
