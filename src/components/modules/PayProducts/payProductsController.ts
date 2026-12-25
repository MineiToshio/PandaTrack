import {
  buildPaymentInput,
  createPayDraft,
  draftFromReceipt,
  dropProducts,
  filterProducts,
  listSkipped,
  hasUnsavedWork,
  nameConflicts,
  preselectProducts,
  reconcileDraft,
  followToday,
  type HeldRows,
  type NamedConflict,
  type PayProductsDraft,
  type SkippedProduct,
} from "@/lib/orders/payProductsDraft";
import type {
  PayableProductsRequest,
  PayableProductsResult,
  PayableStore,
  PaymentAttemptRequest,
  PaymentAttemptResult,
  PaymentReceipt,
  PayProductsRequest,
  PayProductsResult,
  UndoPaymentResult,
} from "@/lib/orders/payProducts.types";
import { WRITE_WAIT_MS, type BalanceWrites } from "@/lib/orders/balanceWrites";
import { mergeReadStore, showReadStore, type ShownStore } from "@/lib/orders/payProductsShownStore";
import {
  clearPendingAttempt,
  createAttemptKey,
  readPendingAttempt,
  writePendingAttempt,
  type PendingPaymentAttempt,
} from "@/lib/orders/paymentAttempt";

export type PaymentSource = "orders" | "selection" | "product" | "store" | "notice";

export type RequestedProduct = { id: string; name: string };

export type OpenPaymentRequest = {
  storeId: string;
  storeName: string;
  source: PaymentSource;
  /** Already chosen elsewhere. The names let the screen say what could not be ticked. */
  products?: RequestedProduct[];
  /** What the surface behind already knows of the store. With it the screen opens ready to use. */
  seed?: ShownStore | null;
};

export type PayPhase = "loading" | "loadError" | "editing" | "saving" | "conflict" | "checking" | "confirmExit";

export type PayLoadError =
  | { kind: "read" }
  | { kind: "nothingToPay" }
  | { kind: "signedOut" }
  /** The session is gone, so what became of a payment cannot be asked. It stays pending. */
  | { kind: "unverified" }
  | { kind: "undo"; receipt: PaymentReceipt; key: string }
  /** `name` only when the payment covered a single product: the server does not say which changed. */
  | { kind: "undoChanged"; name: string | null }
  | { kind: "undoMissing" };

/** How the read underneath an opening from the list is going, once there is something to say. */
export type PayRefresh = "idle" | "slow" | "failed" | "signedOut";

export type PayNotice =
  | { kind: "notMarked"; skipped: SkippedProduct[] }
  | { kind: "changed"; names: string[]; skipped: SkippedProduct[] }
  | {
      /** `earlierNotSaved`: a payment from before a reload, whose selection is gone. */
      kind: "notSaved" | "signedOut" | "dateRefused" | "undone" | "earlierNotSaved";
      /** What a later read unticked. It is added: what became of the payment still has to be read. */
      names?: string[];
      skipped?: SkippedProduct[];
    };

/** No name yet when the screen belongs to a payment recovered after a reload. */
type ScreenRequest = Omit<OpenPaymentRequest, "storeName" | "seed"> & { storeName?: string };

export type PayScreen = {
  request: ScreenRequest;
  phase: PayPhase;
  store: ShownStore | null;
  draft: PayProductsDraft | null;
  /**
   * Asked for on opening and never on screen since: the only products a read may tick. Once a row
   * has been seen, only the collector ticks it, so nothing they left out can come back by itself.
   */
  awaited: readonly RequestedProduct[];
  /** The collector ticked, unticked, wrote or sent something: from then on a read only names. */
  hasActed: boolean;
  /** A read of the store is on its way. */
  isReading: boolean;
  refresh: PayRefresh;
  notice: PayNotice | null;
  conflicts: NamedConflict[];
  loadError: PayLoadError | null;
  /** Checking a payment left behind, not the one just sent from here. */
  isEarlierPayment: boolean;
  hasTriedSaving: boolean;
  query: string;
  /** Kept on or off screen by the search since the last read, until the search changes. */
  heldRows: HeldRows;
  /** No answer after `SLOW_ANSWER_MS`: the collector may leave and let it finish behind. */
  isSlow: boolean;
  /** Where to go if the collector confirms they want to leave. */
  leaveHref: string | null;
};

export type PayProductsState = { screen: PayScreen | null; isOpen: boolean };

/** After a reload only the stored part is left: no selection to give back. */
export type PaymentAttempt = PendingPaymentAttempt & {
  storeName?: string;
  store?: ShownStore;
  draft?: PayProductsDraft;
  conflicts?: NamedConflict[];
};

export type RecordedPayment = {
  key: string;
  storeId: string;
  storeName?: string;
  /** The store as it was when paying. Not known after a reload. */
  store?: PayableStore;
  receipt: PaymentReceipt;
  progression: Extract<PayProductsResult, { ok: true }>["progression"];
};

export type UndoablePayment = Omit<RecordedPayment, "progression">;

/** The server calls, injected so the whole flow can be exercised without one. */
export type PayProductsApi = {
  /** Must not wait behind anything else, nor hold a payment back. The signal ends it for good. */
  read: (request: PayableProductsRequest, signal: AbortSignal) => Promise<PayableProductsResult>;
  pay: (request: PayProductsRequest) => Promise<PayProductsResult>;
  resolve: (request: PaymentAttemptRequest) => Promise<PaymentAttemptResult>;
  undo: (request: PaymentAttemptRequest) => Promise<UndoPaymentResult>;
};

/** What happens outside the screen: notices, navigation, monitoring. */
export type PayProductsEffects = {
  onRecorded: (payment: RecordedPayment, context: { fromScreen: boolean }) => void;
  /** A payment left behind turned out not to be saved, and no screen is open to say it. */
  onNotSaved: (attempt: PaymentAttempt) => void;
  onUndone: () => void;
  /** `payment` allows another try when the outcome is unknown. */
  onUndoFailed: (error: PayLoadError, payment: UndoablePayment) => void;
  onConflict: (storeId: string, count: number) => void;
  navigate: (href: string) => void;
  /** The lists behind the screen are out of date. */
  refresh: () => void;
  report: (error: unknown, operation: "read" | "pay" | "resolve" | "undo") => void;
};

/** The screen as the list behind can fill it: ready to edit, with what it knows already ticked. */
function openFromSeed(seed: ShownStore, requested: readonly RequestedProduct[]): Partial<PayScreen> {
  const shownIds = new Set(seed.products.map((product) => product.id));
  const known = requested.filter((product) => shownIds.has(product.id));
  const draft = preselectProducts(createPayDraft(seed.today), seed.products, known);
  const skipped = listSkipped(draft, seed.products, known);
  return {
    phase: "editing",
    store: seed,
    draft,
    notice: skipped.length > 0 ? { kind: "notMarked", skipped } : null,
    awaited: requested.filter((product) => !shownIds.has(product.id)),
  };
}

/** What a read has to say, on top of what the screen was already saying. */
function addToNotice(previous: PayNotice | null, droppedNames: string[], skipped: SkippedProduct[]): PayNotice | null {
  if (droppedNames.length === 0) {
    return skipped.length > 0 ? { ...(previous ?? { kind: "notMarked" }), skipped } : previous;
  }
  if (!previous || previous.kind === "notMarked") return { kind: "changed", names: droppedNames, skipped };
  return { ...previous, names: [...new Set([...(previous.names ?? []), ...droppedNames])], skipped };
}

/** Which rows the search has on screen, so that data landing now does not change it. */
function holdRows({ store, draft, query, heldRows }: PayScreen): HeldRows {
  if (!store?.hasSearch || !draft || query.trim() === "") return new Map();
  const visible = new Set(filterProducts(store.products, query, draft, heldRows).visible.map(({ id }) => id));
  return new Map(store.products.map(({ id }) => [id, visible.has(id)]));
}

const ignore = () => {};
const NO_EFFECTS: PayProductsEffects = {
  onRecorded: ignore,
  onNotSaved: ignore,
  onUndone: ignore,
  onUndoFailed: ignore,
  onConflict: ignore,
  navigate: ignore,
  refresh: ignore,
  report: ignore,
};

export const SLOW_ANSWER_MS = 10_000;
/** A read faster than this is not worth a word, and saying it would only flicker. */
export const SLOW_READ_MS = 1_000;
const RESOLVE_RETRY_MS = [1_000, 2_000, 5_000, 10_000];
/** With no screen open there is nobody waiting: stop, and resume when one is opened. */
const MAX_BACKGROUND_TRIES = 5;

export type PayProductsController = ReturnType<typeof createPayProductsController>;

/**
 * The flow of one payment: read, edit, send, resolve a doubtful answer, take it back.
 *
 * It lives outside React so that nothing behind the screen can reset it (a filter change remounts
 * the whole orders list) and so that a payment still in flight survives its own screen being closed.
 *
 * Four rules hold it together:
 *   1. Nothing is applied optimistically. The notice is written from the server's receipt.
 *   2. While an attempt has no known outcome, the only screen there is belongs to it, whichever store
 *      was tapped. So its answer always has a place to go, and no other payment can start.
 *   3. Whichever answer arrives first claims the attempt. Later ones, and any that reach a controller
 *      already disposed of, are ignored: the stored key is left for whoever comes next.
 *   4. A read only counts if no other write that moves balances started or ended while it ran. It
 *      waits for the ones before it, except those given up after `WRITE_WAIT_MS`.
 *      Payments need no watching for this (rule 2: nothing is read while one is unanswered), and they
 *      never wait: the server checks every balance.
 */
export function createPayProductsController(
  api: PayProductsApi,
  /** Whose payments these are. It travels in every request, because the session can change underneath. */
  userId: string,
  /** Everything else, on any page, that changes what is left to pay. */
  writes: BalanceWrites,
  initialEffects: PayProductsEffects = NO_EFFECTS,
) {
  let effects = initialEffects;
  let state: PayProductsState = { screen: null, isOpen: false };
  let attempt: PaymentAttempt | null = null;
  let resolvingKey: string | null = null;
  let slowTimer: ReturnType<typeof setTimeout> | undefined;
  let slowReadTimer: ReturnType<typeof setTimeout> | undefined;
  let longWaitTimer: ReturnType<typeof setTimeout> | undefined;
  /** The list has been behind for `WRITE_WAIT_MS`: from then on it is said instead of waiting more. */
  let hasWaitedTooLong = false;
  let stopWatchingWrites: (() => void) | undefined;
  /** The writes as they were in the last read shown. */
  let shownVersion: number | null = null;
  /** Bumped whenever the screen opens, closes or reads again, so a late read cannot land on it. */
  let readToken = 0;
  let reading: AbortController | null = null;
  let isDisposed = false;
  const listeners = new Set<() => void>();

  function setReading(next: AbortController | null): void {
    reading = next;
    if (state.screen && state.screen.isReading !== (next !== null)) patch({ isReading: next !== null });
  }

  function startReading(): AbortController {
    const next = new AbortController();
    setReading(next);
    return next;
  }

  /** Gives up the read, not the wait it belongs to: another one may follow. */
  function dropRead(): void {
    readToken += 1;
    reading?.abort();
    setReading(null);
  }

  function endWait(): void {
    clearTimeout(slowReadTimer);
    clearTimeout(longWaitTimer);
    hasWaitedTooLong = false;
  }

  function cancelRead(): void {
    dropRead();
    endWait();
  }

  /** One clock for the whole wait: reads dropped along the way do not start it again. */
  function startWait(): void {
    slowReadTimer = setTimeout(() => {
      if (state.screen?.store && isBehind()) patch({ refresh: "slow" });
    }, SLOW_READ_MS);
    longWaitTimer = setTimeout(() => {
      hasWaitedTooLong = true;
      if (writes.hasPending()) stopWaiting();
    }, WRITE_WAIT_MS);
  }

  /** Says that the list could not be updated. It is still read once no write holds it back. */
  function stopWaiting(): void {
    dropRead();
    clearTimeout(slowReadTimer);
    failRead("read");
    // With no list to show, the next read starts over, and so does its wait.
    if (state.screen?.phase === "loadError") endWait();
  }

  function setState(next: PayProductsState): void {
    state = next;
    listeners.forEach((listener) => listener());
  }

  function patch(changes: Partial<PayScreen>): void {
    if (state.screen) setState({ ...state, screen: { ...state.screen, ...changes } });
  }

  function showScreen(request: ScreenRequest, changes: Partial<PayScreen>): void {
    cancelRead();
    shownVersion = null;
    setState({
      isOpen: true,
      screen: {
        request,
        phase: "loading",
        store: null,
        draft: null,
        awaited: request.products ?? [],
        hasActed: false,
        isReading: false,
        refresh: "idle",
        notice: null,
        conflicts: [],
        loadError: null,
        isEarlierPayment: false,
        hasTriedSaving: false,
        query: "",
        heldRows: new Map(),
        isSlow: false,
        leaveHref: null,
        ...changes,
      },
    });
  }

  function closeScreen(): void {
    clearTimeout(slowTimer);
    cancelRead();
    // The content stays for the closing animation; the next opening replaces it.
    setState({ ...state, isOpen: false });
  }

  function watchSlowAnswer(): void {
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      const phase = state.screen?.phase;
      if (state.isOpen && (phase === "saving" || phase === "checking")) patch({ phase: "checking", isSlow: true });
    }, SLOW_ANSWER_MS);
  }

  /** The list on screen was never confirmed, or something changed since it was. */
  function isBehind(): boolean {
    return Boolean(state.screen?.store?.isUnread) || shownVersion !== writes.getVersion();
  }

  /** A read that brought nothing. Whatever was on screen stays there and stays usable. */
  function failRead(kind: "read" | "signedOut"): void {
    if (state.screen?.phase === "loading") patch({ phase: "loadError", loadError: { kind } });
    // Behind a confirmed list, or anything else, the failure can wait: saving, or reviewing a
    // conflict, asks again.
    else if (state.screen?.store && isBehind()) patch({ refresh: kind === "read" ? "failed" : "signedOut" });
  }

  /**
   * A write started, ended or was given up somewhere: a read on its way may hold the balances from
   * before it, and so may the list on screen. `load` gives that one up and waits its turn.
   */
  function handleWritesChange(): void {
    const { screen } = state;
    if (!state.isOpen || !screen) return;
    if (reading || hasWaitedTooLong) return void load({ isSameWait: true });
    switch (screen.phase) {
      case "editing":
      case "confirmExit":
      case "conflict":
        return void load();
      case "loadError":
        if (writes.hasPending()) return;
        if (screen.loadError?.kind === "read" || screen.loadError?.kind === "nothingToPay") retryLoad();
    }
  }

  /**
   * Reads the store and checks the draft on screen against it, if there is one. It can also run
   * underneath a screen that is being edited: whatever did not change keeps the amount written, and
   * every row keeps its place.
   */
  async function load({ isSameWait = false } = {}): Promise<void> {
    if (!state.screen) return;
    if (isSameWait) dropRead();
    else {
      cancelRead();
      startWait();
    }
    // Whoever holds it back tells when it no longer does.
    if (writes.hasPending() && hasWaitedTooLong) return stopWaiting();
    const token = readToken;
    const { signal } = startReading();
    if (writes.hasPending()) return;
    let result: PayableProductsResult;
    try {
      result = await api.read({ storeId: state.screen.request.storeId, userId }, signal);
    } catch (error) {
      // Nobody waits for a read that was given up: neither its end nor its failure is news.
      if (signal.aborted) return;
      effects.report(error, "read");
      result = { ok: false, error: "server_error" };
    }
    if (token !== readToken) return;
    setReading(null);
    endWait();
    const { phase, store: shown, awaited, hasActed, draft: previousDraft, notice: previousNotice } = state.screen;
    const heldRows = holdRows(state.screen);
    if (!result.ok) return failRead(result.error === "unauthorized" ? "signedOut" : "read");
    shownVersion = writes.getVersion();

    const { store } = result;
    const products = store?.products ?? [];
    let draft = previousDraft ?? (store && createPayDraft(store.today));
    let droppedNames: string[] = [];
    let skipped: SkippedProduct[] = [];
    if (previousDraft) {
      const reconciled = reconcileDraft(previousDraft, products);
      ({ droppedNames } = reconciled);
      draft = reconciled.draft;
    }
    if (store && draft) {
      draft = followToday(draft, store.today);
      // Late choices join only a selection nobody has worked on, the collector or this read. So they
      // never replace what was being paid, and a read never changes the currency of a payment.
      if (!hasActed && droppedNames.length === 0) draft = preselectProducts(draft, products, awaited);
      // What was said before is explained again: its reason may be another by now.
      skipped = listSkipped(draft, products, [...(previousNotice?.skipped ?? []), ...awaited]);
    }
    const notice = addToNotice(previousNotice, droppedNames, skipped);
    if (!store || products.length === 0) {
      patch({
        store: null,
        refresh: "idle",
        draft,
        awaited: [],
        notice,
        ...(phase === "conflict" ? {} : { phase: "loadError", loadError: { kind: "nothingToPay" } }),
      });
      return;
    }
    patch({
      store: shown ? mergeReadStore(shown, store) : showReadStore(store),
      draft,
      awaited: [],
      heldRows,
      refresh: "idle",
      notice,
      ...(phase === "loading" ? { phase: "editing", hasTriedSaving: false } : {}),
    });
  }

  /** The first answer to an attempt wins; from then on a new payment may start. */
  function claim(candidate: PaymentAttempt): boolean {
    if (isDisposed || attempt?.key !== candidate.key) return false;
    attempt = null;
    clearPendingAttempt(userId, candidate.key);
    clearTimeout(slowTimer);
    return true;
  }

  function handleRecorded(
    paid: PaymentAttempt,
    receipt: PaymentReceipt,
    progression: RecordedPayment["progression"] = null,
  ): void {
    if (!claim(paid)) return;
    const fromScreen = state.isOpen;
    if (fromScreen) closeScreen();
    const { key, storeId, storeName, store } = paid;
    effects.onRecorded({ key, storeId, storeName, store, receipt, progression }, { fromScreen });
  }

  function handleNotSaved(unsaved: PaymentAttempt, notice: PayNotice = { kind: "notSaved" }): void {
    if (!claim(unsaved)) return;
    if (!state.isOpen) {
      effects.onNotSaved(unsaved);
    } else if (unsaved.draft) {
      patch({ phase: "editing", notice, hasTriedSaving: false, isSlow: false });
      // Sending it cancelled the read that would have brought this list up to date.
      if (isBehind()) void load();
    } else {
      patch({ phase: "loading", notice: { kind: "earlierNotSaved" }, isSlow: false });
      void load();
    }
  }

  function handleConflict(
    refused: PaymentAttempt & { draft: PayProductsDraft },
    found: Extract<PayProductsResult, { error: "CONFLICT" }>["conflicts"],
  ): void {
    if (!claim(refused)) return;
    effects.onConflict(refused.storeId, found.length);
    const conflicts = nameConflicts(found, refused.draft);
    const draft = dropProducts(
      refused.draft,
      found.map((conflict) => conflict.productId),
    );
    if (!state.isOpen) {
      effects.onNotSaved({ ...refused, draft, conflicts });
      return;
    }
    patch({ phase: "conflict", conflicts, store: null, draft, isSlow: false, notice: null });
    void load();
  }

  /** Asks what became of an attempt until the server says it, one question at a time. */
  async function resolveAttempt(doubtful: PaymentAttempt): Promise<void> {
    if (resolvingKey === doubtful.key) return;
    resolvingKey = doubtful.key;
    let backgroundTries = 0;
    for (let tries = 0; attempt?.key === doubtful.key && !isDisposed; tries += 1) {
      try {
        const answer = await api.resolve({ key: doubtful.key, userId });
        resolvingKey = null;
        if (answer.status === "recorded") handleRecorded(doubtful, answer.receipt, answer.progression);
        else if (answer.status === "closed") handleNotSaved(doubtful);
        else if (state.isOpen && attempt?.key === doubtful.key)
          patch({ phase: "loadError", loadError: { kind: "unverified" }, isSlow: false });
        return;
      } catch (error) {
        if (tries === 0) effects.report(error, "resolve");
      }
      backgroundTries = state.isOpen ? 0 : backgroundTries + 1;
      if (backgroundTries >= MAX_BACKGROUND_TRIES) break;
      await new Promise((resume) => setTimeout(resume, RESOLVE_RETRY_MS[Math.min(tries, RESOLVE_RETRY_MS.length - 1)]));
    }
    if (resolvingKey === doubtful.key) resolvingKey = null;
  }

  function check(doubtful: PaymentAttempt): void {
    if (attempt?.key !== doubtful.key) return;
    if (state.isOpen) patch({ phase: "checking", loadError: null });
    void resolveAttempt(doubtful);
  }

  /** The screen of the payment nobody knows about yet, whichever store was tapped. */
  function openCheck(pending: PaymentAttempt): void {
    const { storeId, storeName, store = null, draft = null } = pending;
    showScreen({ storeId, storeName, source: "store" }, { phase: "checking", isEarlierPayment: true, store, draft });
    watchSlowAnswer();
    void resolveAttempt(pending);
  }

  function open({ seed, ...request }: OpenPaymentRequest): void {
    if (state.isOpen) return;
    if (attempt) return openCheck(attempt);
    showScreen(request, seed ? openFromSeed(seed, request.products ?? []) : {});
    void load();
  }

  /** Back to a payment that was not saved, with what the collector had ticked. */
  function reopen(unsaved: PaymentAttempt): void {
    if (state.isOpen) return;
    if (attempt) return openCheck(attempt);
    const { storeId, storeName, draft = null, conflicts = [] } = unsaved;
    const phase = conflicts.length > 0 ? "conflict" : "loading";
    showScreen({ storeId, storeName, source: "store" }, { phase, draft, conflicts });
    void load();
  }

  function retryLoad(): void {
    const { screen } = state;
    if (screen?.phase !== "loadError") return;
    if (screen.loadError?.kind === "undo") {
      const { key, receipt } = screen.loadError;
      void undo({ key, receipt, storeId: screen.request.storeId, storeName: screen.request.storeName });
      return;
    }
    if (attempt) return check(attempt);
    patch({ phase: "loading", loadError: null });
    void load();
  }

  /** Asks again for a list that could not be completed, with everything written still on screen. */
  function retryRefresh(): void {
    const { screen } = state;
    // While it is only slow there is nothing to ask again, and doing it would start the wait over.
    if (screen?.phase !== "editing" || screen.refresh === "idle" || screen.refresh === "slow") return;
    patch({ refresh: "slow" });
    void load();
  }

  /**
   * Saving does not wait for a read still on its way: each line carries the balance it was ticked
   * with, and the server refuses the whole payment when one of them is no longer true.
   */
  function save(): "sent" | "invalid" | "ignored" {
    const { screen } = state;
    if (!state.isOpen || screen?.phase !== "editing" || !screen.store || !screen.draft || attempt) return "ignored";
    const key = createAttemptKey();
    const input = buildPaymentInput(screen.draft, screen.store, key);
    if (!input) {
      patch({ hasTriedSaving: true, notice: null });
      return "invalid";
    }
    const sent = {
      key,
      storeId: screen.store.store.id,
      storeName: screen.store.store.name,
      store: screen.store,
      draft: screen.draft,
    };
    attempt = sent;
    writePendingAttempt(userId, sent);
    // What was sent is frozen: a read still on its way ends here and must not change it.
    cancelRead();
    patch({
      phase: "saving",
      refresh: "idle",
      hasActed: true,
      isEarlierPayment: false,
      notice: null,
      hasTriedSaving: false,
      isSlow: false,
    });
    watchSlowAnswer();
    api.pay({ ...input, userId }).then(
      (result) => {
        if (result.ok) return handleRecorded(sent, result.receipt, result.progression);
        switch (result.error) {
          case "CONFLICT":
            return handleConflict(sent, result.conflicts);
          case "unauthorized":
            return handleNotSaved(sent, { kind: "signedOut" });
          case "DATE_IN_FUTURE":
            return handleNotSaved(sent, { kind: "dateRefused" });
          case "KEY_CLOSED":
          case "validation":
            return handleNotSaved(sent);
          // Neither answer proves that nothing was written.
          case "KEY_REUSED":
          case "server_error":
            return check(sent);
        }
      },
      (error) => {
        effects.report(error, "pay");
        check(sent);
      },
    );
    return "sent";
  }

  async function undo(payment: UndoablePayment): Promise<void> {
    const { key, receipt, storeId, storeName } = payment;
    // Another payment on screen, or one still unanswered, keeps its place: this one is only announced.
    const showsResult = attempt === null && (!state.isOpen || state.screen?.loadError?.kind === "undo");
    // Otherwise the screen comes back at once and waits, so the press is answered before the server is.
    if (showsResult) showScreen({ storeId, storeName, source: "store" }, {});
    const token = readToken;
    let error: PayLoadError | null = null;
    try {
      const result = await writes.track(api.undo({ key, userId }));
      if (!result.ok) {
        error =
          result.error === "CHANGED"
            ? { kind: "undoChanged", name: receipt.lines.length === 1 ? receipt.lines[0].name : null }
            : { kind: result.error === "unauthorized" ? "signedOut" : "undoMissing" };
      }
    } catch (cause) {
      effects.report(cause, "undo");
      error = { kind: "undo", key, receipt };
    }
    if (isDisposed) return;
    if (!error) effects.refresh();
    if (showsResult && token === readToken) {
      if (error) {
        patch({ phase: "loadError", loadError: error });
        return;
      }
      patch({ draft: draftFromReceipt(receipt), notice: { kind: "undone" } });
      return load();
    }
    if (error) effects.onUndoFailed(error, payment);
    else effects.onUndone();
  }

  function editDraft(change: (draft: PayProductsDraft, store: PayableStore) => PayProductsDraft): void {
    const { screen } = state;
    // What was sent is frozen until the answer comes.
    if (screen?.phase !== "editing" || !screen.draft || !screen.store) return;
    const draft = change(screen.draft, screen.store);
    if (draft === screen.draft) return;
    patch({ draft, notice: null, hasActed: screen.hasActed || draft.lines !== screen.draft.lines });
  }

  function setQuery(query: string): void {
    if (state.screen?.phase === "editing") patch({ query, heldRows: new Map() });
  }

  function leave(): void {
    const href = state.screen?.leaveHref;
    closeScreen();
    if (href) effects.navigate(href);
  }

  function stay(): void {
    if (state.screen?.phase === "confirmExit") patch({ phase: "editing", leaveHref: null });
  }

  function review(): void {
    const { screen } = state;
    if (screen?.phase !== "conflict") return;
    if (screen.store && screen.draft) {
      patch({ phase: "editing", conflicts: [] });
      return;
    }
    patch({ phase: "loading", conflicts: [] });
    if (!reading) void load();
  }

  /** Esc and the close button. `href` leaves the screen for another page. */
  function requestClose(href: string | null = null): void {
    const { screen } = state;
    if (!state.isOpen || !screen) return;
    switch (screen.phase) {
      case "saving":
        return;
      case "confirmExit":
        return stay();
      case "conflict":
        return review();
      case "editing":
        if (screen.draft && screen.store && hasUnsavedWork(screen.draft, screen.store)) {
          patch({ phase: "confirmExit", leaveHref: href });
          return;
        }
        patch({ leaveHref: href });
        return leave();
      default:
        return closeScreen();
    }
  }

  /** Picks up an attempt left behind by a reload. */
  function resume(): void {
    isDisposed = false;
    stopWatchingWrites ??= writes.subscribe(handleWritesChange);
    attempt ??= readPendingAttempt(userId);
    if (attempt) void resolveAttempt(attempt);
  }

  function dispose(): void {
    isDisposed = true;
    stopWatchingWrites?.();
    stopWatchingWrites = undefined;
    cancelRead();
    clearTimeout(slowTimer);
  }

  return {
    getState: () => state,
    /** The owner's current notices and router. Replaceable at any moment without touching a payment. */
    setEffects(next: PayProductsEffects) {
      effects = next;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open,
    reopen,
    retryLoad,
    retryRefresh,
    save,
    undo,
    editDraft,
    setQuery,
    requestClose,
    leave,
    stay,
    review,
    resume,
    dispose,
  };
}
