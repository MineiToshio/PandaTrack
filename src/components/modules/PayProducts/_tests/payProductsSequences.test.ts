import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  PayableProduct,
  PayableProductsResult,
  PayableStore,
  PayProductsRequest,
  PayProductsResult,
} from "@/lib/orders/payProducts.types";
import { createBalanceWrites, WRITE_WAIT_MS } from "@/lib/orders/balanceWrites";
import {
  buildPaymentInput,
  evaluateDraft,
  filterProducts,
  groupSections,
  isSettled,
  parseLineAmount,
  setDraftAmount,
  setDraftDate,
  toggleDraftProduct,
} from "@/lib/orders/payProductsDraft";
import { showReadStore } from "@/lib/orders/payProductsShownStore";
import { createPayProductsController, type PayProductsApi } from "../payProductsController";

/**
 * Whatever the collector does while the server answers in its own time, the payment only holds what
 * they asked for, with the amounts they wrote, and the bar, the rows and what is sent say the same.
 * Other writes of the same tab start, end, fail or never answer meanwhile: no balance from before one
 * that ended shows up, and none keeps the list waiting for long without a word.
 */

const TODAY = "2026-12-23";
const IDS = ["a", "b", "c", "d", "e", "f"];
const CURRENCIES = ["PEN", "PEN", "USD", "USD", "JPY", "PEN"];
const NAMES = ["Chopper", "Going Merry", "Chopper 2", "Kingdom", "Vinland", "Merry Go"];

type Server = Map<string, PayableProduct>;

function createServer(): Server {
  return new Map(
    IDS.map((id, index) => [
      id,
      {
        id,
        name: NAMES[index],
        quantity: 1,
        currencyCode: CURRENCIES[index],
        lineTotalMinor: CURRENCIES[index] === "JPY" ? 90000 : 12345 + index,
        paidMinor: 0,
        balanceMinor: CURRENCIES[index] === "JPY" ? 90000 : 12345 + index,
        isEstimated: false,
        canEditPrice: true,
        isReceived: index === 5,
        deliveryState: index === 5 ? "delivered" : "open",
        purchaseDate: new Date("2026-08-01T00:00:00.000Z"),
        expectedDeliveryFrom: null,
        expectedDeliveryTo: null,
      },
    ]),
  );
}

function readStore(server: Server, today = TODAY): PayableStore {
  const products = [...server.values()];
  const currencies = [...new Set(products.map(({ currencyCode }) => currencyCode))].map((currencyCode) => ({
    currencyCode,
    owedMinor: products
      .filter((product) => product.currencyCode === currencyCode)
      .reduce((total, { balanceMinor }) => total + balanceMinor, 0),
    unassignedMinor: 0,
  }));
  return { store: { id: "s1", name: "Pop Dealer" }, today, currencies, products };
}

const id = fc.constantFrom(...IDS);
const step = fc.oneof(
  { weight: 5, arbitrary: fc.record({ do: fc.constant("toggle" as const), id }) },
  {
    weight: 4,
    arbitrary: fc.record({
      do: fc.constant("write" as const),
      id,
      raw: fc.constantFrom("3", "3.25", "0.01", "", "7,5"),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({ do: fc.constant("search" as const), query: fc.constantFrom("", "chop", "merry", "zzz") }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant("date" as const), date: fc.constantFrom(TODAY, "2026-12-20") }) },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("change" as const),
      id,
      to: fc.constantFrom("balance", "gone", "renamed", "received", "pending"),
    }),
  },
  { weight: 3, arbitrary: fc.constant({ do: "readArrives" as const }) },
  { weight: 1, arbitrary: fc.constant({ do: "readFails" as const }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("writeStarts" as const), id }) },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant("writeEnds" as const),
      isConfirmed: fc.boolean(),
      which: fc.nat({ max: 3 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({ do: fc.constant("waits" as const), ms: fc.constantFrom(500, 3_000, WRITE_WAIT_MS) }),
  },
  { weight: 2, arbitrary: fc.constant({ do: "save" as const }) },
  { weight: 2, arbitrary: fc.constant({ do: "review" as const }) },
);

const scenario = fc.record({
  seeded: fc.subarray(IDS, { minLength: 1 }),
  requested: fc.subarray(IDS),
  /** Written from the surface behind just before opening, and already on it. */
  unanswered: fc.subarray(IDS, { maxLength: 2 }),
  /** The writes still open at the end stay so for good. */
  neverEnds: fc.boolean(),
  steps: fc.array(step, { minLength: 1, maxLength: 25 }),
});

const settle = () => vi.advanceTimersByTimeAsync(0);

async function run({
  seeded,
  requested,
  unanswered,
  neverEnds,
  steps,
}: typeof scenario extends fc.Arbitrary<infer T> ? T : never) {
  const server = createServer();
  const writes = createBalanceWrites();
  let confirmed = 0;
  const openWrites: Array<{ id: string; startedAt: number; end: (isConfirmed: boolean) => void }> = [];
  const startWrite = (productId: string) =>
    void writes
      .track(
        new Promise<void>((resolve, reject) => {
          openWrites.push({
            id: productId,
            startedAt: Date.now(),
            end: (isConfirmed) => (isConfirmed ? resolve() : reject(new Error("refused"))),
          });
        }),
      )
      .catch(() => {});
  const endWrite = async (isConfirmed: boolean, which = 0) => {
    const [write] = openWrites.splice(which, 1);
    if (!write) return;
    const product = server.get(write.id);
    if (isConfirmed && product) server.set(write.id, { ...product, balanceMinor: product.balanceMinor - 100 });
    if (isConfirmed) confirmed += 1;
    write.end(isConfirmed);
    await settle();
  };
  // Each read sees the store as it is when asked, says how many writes it includes, and may be
  // answered long after it was given up.
  let openReads: Array<{ signal: AbortSignal; answer: (isAnswered: boolean) => void }> = [];
  const answerReads = async (isAnswered: boolean) => {
    const answers = openReads;
    openReads = [];
    answers.forEach(({ answer }) => answer(isAnswered));
    await settle();
  };
  const sent: PayProductsRequest[] = [];
  const api: PayProductsApi = {
    read: (_request, signal) => {
      const store = readStore(server);
      const result: PayableProductsResult = {
        ok: true,
        store: { ...store, store: { id: "s1", name: `${confirmed}` } },
      };
      return new Promise((resolve) =>
        openReads.push({
          signal,
          answer: (isAnswered) => resolve(isAnswered ? result : { ok: false, error: "server_error" }),
        }),
      );
    },
    pay: async (request): Promise<PayProductsResult> => {
      sent.push(request);
      const conflicts = request.lines
        .filter((line) => server.get(line.productId)?.balanceMinor !== line.balanceMinor)
        .map(({ productId }) => ({ productId, reason: "BALANCE_CHANGED" as const }));
      // Never saved, so the same screen goes on.
      return conflicts.length > 0 ? { ok: false, error: "CONFLICT", conflicts } : { ok: false, error: "validation" };
    },
    resolve: async () => ({ status: "closed" }),
    undo: async () => ({ ok: true }),
  };
  const controller = createPayProductsController(api, "u1", writes);
  controller.resume();
  const screen = () => controller.getState().screen!;

  const full = readStore(server);
  const seed = {
    ...showReadStore(full),
    products: full.products
      .filter((product) => seeded.includes(product.id))
      .map((product) =>
        unanswered.includes(product.id) ? { ...product, balanceMinor: product.balanceMinor - 100 } : product,
      ),
    hasSearch: true,
    isUnread: true,
    isFromList: true,
  };
  unanswered.forEach(startWrite);
  controller.open({
    storeId: "s1",
    storeName: "Pop Dealer",
    source: "selection",
    products: requested.map((productId) => ({ id: productId, name: productId })),
    seed,
  });

  /**
   * What may be ticked. Being on screen unticked ends it, and so does the collector's first move or
   * a read that unticks something: from then on only the collector ticks.
   */
  const asked = new Set(requested);
  let amounts = new Map<string, string>();
  const visibleIds = () => {
    const { store, draft, query, heldRows } = screen();
    return store && draft ? filterProducts(store.products, query, draft, heldRows).visible.map((row) => row.id) : [];
  };

  let shownName = seed.store.name;
  function checkIsCurrent() {
    const name = screen().store?.store.name;
    if (name !== undefined && name !== shownName) {
      expect(name, "a read from before a confirmed write was shown").toBe(`${confirmed}`);
      const recent = openWrites.filter(({ startedAt }) => Date.now() - startedAt < WRITE_WAIT_MS);
      expect(recent, "a read was shown with a recent write unanswered").toHaveLength(0);
      shownName = name;
    }
  }

  function check(isByHand: boolean) {
    checkIsCurrent();
    const { store, draft, phase } = screen();
    if (!draft) return;
    const lines = new Map(draft.lines.map((line) => [line.productId, line.raw]));
    for (const [productId, raw] of lines) {
      expect(asked, `${productId} was ticked by nobody`).toContain(productId);
      if (!isByHand && amounts.has(productId)) expect(raw).toBe(amounts.get(productId));
    }
    amounts = lines;
    if (!store) {
      // Refused lines were on screen: they need a new tick.
      for (const productId of draft.changedIds) if (!lines.has(productId)) asked.delete(productId);
      return;
    }
    for (const { title, products } of groupSections(
      store.products,
      store.receivedIds,
      new Set(store.products.map((product) => product.id)),
    )) {
      // A title speaks for what can still be paid under it.
      const states = new Set(products.filter((product) => !isSettled(product)).map((product) => product.isReceived));
      if (states.size > 0) expect(title).toBe(states.size === 2 ? "mixed" : states.has(true) ? "received" : "pending");
    }
    const shown = store.products.map((product) => product.id);
    expect(new Set(shown).size).toBe(shown.length);
    for (const productId of shown) if (!lines.has(productId)) asked.delete(productId);

    if (phase !== "editing") return;
    const view = evaluateDraft(draft, store);
    const add = (total: number, line: { raw: string; currencyCode: string }) =>
      total + (parseLineAmount(line.raw, line.currencyCode) ?? 0);
    const visible = new Set(visibleIds());
    expect(draft.lines.reduce(add, 0)).toBe(view.totalMinor);
    expect(draft.lines.filter((line) => visible.has(line.productId)).reduce(add, 0)).toBe(view.totalMinor);
    const input = buildPaymentInput(draft, store, "k");
    if (input) expect(input.lines.reduce((total, line) => total + line.amountMinor, 0)).toBe(view.totalMinor);
  }

  const currencyOf = () => screen().draft?.lines[0]?.currencyCode ?? null;
  const onlyWhatIsTicked = () => {
    for (const productId of asked)
      if (!screen().draft?.lines.some((line) => line.productId === productId)) asked.delete(productId);
  };

  let heldSince: number | null = null;
  function checkWait() {
    const isHeld = screen().isReading && !openReads.some(({ signal }) => !signal.aborted);
    heldSince = isHeld ? (heldSince ?? Date.now()) : null;
    if (heldSince !== null) expect(Date.now() - heldSince).toBeLessThan(WRITE_WAIT_MS);
  }
  const wait = async (ms: number) => {
    for (let passed = 0; passed < ms; passed += 500) {
      await vi.advanceTimersByTimeAsync(500);
      checkWait();
    }
  };

  check(false);
  for (const action of steps) {
    const before = { store: screen().store, phase: screen().phase, visible: visibleIds() };
    const hadLine = (productId: string) => screen().draft?.lines.some((line) => line.productId === productId);
    let isByHand = false;
    switch (action.do) {
      case "toggle": {
        if (!before.visible.includes(action.id)) break;
        const wasTicked = hadLine(action.id);
        controller.editDraft((draft, { products }) => toggleDraftProduct(draft, products, action.id));
        if (!wasTicked && hadLine(action.id)) asked.add(action.id);
        if (wasTicked !== hadLine(action.id)) onlyWhatIsTicked();
        isByHand = true;
        break;
      }
      case "write":
        if (!hadLine(action.id)) break;
        controller.editDraft((draft) => setDraftAmount(draft, action.id, action.raw));
        onlyWhatIsTicked();
        isByHand = true;
        break;
      case "search":
        controller.setQuery(action.query);
        break;
      case "date":
        controller.editDraft((draft) => setDraftDate(draft, action.date));
        break;
      case "change": {
        const product = server.get(action.id);
        if (!product) break;
        if (action.to === "gone") server.delete(action.id);
        else if (action.to === "balance")
          server.set(action.id, { ...product, balanceMinor: product.balanceMinor - 100 });
        else if (action.to === "renamed") server.set(action.id, { ...product, name: `${product.name} merry` });
        else
          server.set(action.id, {
            ...product,
            isReceived: action.to === "received",
            deliveryState: action.to === "received" ? "delivered" : "open",
          });
        break;
      }
      case "readArrives":
      case "readFails": {
        const currency = currencyOf();
        const ticked = screen().draft?.lines.map((line) => line.productId) ?? [];
        await answerReads(action.do === "readArrives");
        if (currency !== null) expect([currency, null]).toContain(currencyOf());
        const left = screen().draft?.lines.map((line) => line.productId) ?? [];
        if (ticked.some((productId) => !left.includes(productId))) expect(ticked).toEqual(expect.arrayContaining(left));
        controller.retryRefresh();
        if (before.phase === "editing" && before.store && screen().store && screen().phase === "editing") {
          // No row moves and none leaves, searching or not.
          const ids = screen().store!.products.map((product) => product.id);
          expect(ids.slice(0, before.store.products.length)).toEqual(before.store.products.map((row) => row.id));
          expect(visibleIds().slice(0, before.visible.length)).toEqual(before.visible);
        }
        break;
      }
      case "writeStarts":
        startWrite(action.id);
        break;
      case "writeEnds":
        await endWrite(action.isConfirmed, action.which);
        break;
      case "waits":
        await wait(action.ms);
        break;
      case "save": {
        const view = screen().store && screen().draft && evaluateDraft(screen().draft!, screen().store!);
        const count = sent.length;
        controller.save();
        await settle();
        if (sent.length > count) onlyWhatIsTicked();
        if (sent.length > count)
          expect(sent.at(-1)!.lines.reduce((total, line) => total + line.amountMinor, 0)).toBe(view!.totalMinor);
        break;
      }
      case "review":
        controller.review();
        break;
    }
    check(isByHand);
    // What the collector sends or reviews asks again, so it is another wait.
    if (action.do === "save" || action.do === "review") heldSince = null;
    checkWait();
  }

  // Once everything has answered, or been given up, what is on screen is the last of it.
  if (neverEnds) await wait(WRITE_WAIT_MS);
  else while (openWrites.length > 0) await endWrite(true);
  await answerReads(true);
  controller.retryRefresh();
  await answerReads(true);
  check(false);
  expect(screen()).toMatchObject({ isReading: false, refresh: "idle" });
  if (screen().store) expect(screen().store!.store.name).toBe(`${confirmed}`);
  controller.dispose();
}

beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("any sequence of taps, answers and refusals", () => {
  it("ticks nothing on its own, rewrites no amount and adds up everywhere", { timeout: 60_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (value) => {
        sessionStorage.clear();
        await run(value);
      }),
      { numRuns: 2000 },
    );
  });
});
