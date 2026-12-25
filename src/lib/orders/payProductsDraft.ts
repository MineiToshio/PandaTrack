import { formatCentsForInput, getCurrencyDecimals, MINOR_UNITS_PER_MAJOR } from "@/lib/currency";
import { domainDateToIsoString } from "@/lib/domainDate";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { MAX_PAYMENT_AMOUNT } from "@/lib/orders/orderValidation";
import type {
  PayableProduct,
  PayableStore,
  PayConflictReason,
  PaymentReceipt,
  PayProductsInput,
} from "@/lib/orders/payProducts.types";

/**
 * The draft of one payment to a store: which products it covers and how much of each.
 *
 * Pure on purpose. There is no typed total anywhere: the total is always the sum of the lines, so
 * the screen, the validation and what is sent cannot disagree about it.
 */

/** The most products one payment can carry. The server schema enforces the same number. */
export const MAX_PAYMENT_LINES = 200;
/** The search field only earns its space once the list no longer fits in a couple of screens. */
export const SEARCH_MIN_PAYABLE = 12;

/** One ticked product. `raw` is the amount exactly as written. */
export type DraftLine = {
  productId: string;
  /** Kept with the line, so a product that disappears can still be named. */
  name: string;
  raw: string;
  currencyCode: string;
  /** What was left to pay when it was ticked: what the collector agreed to, sent for the server to check. */
  balanceMinor: number;
};

export type PayProductsDraft = {
  /** Collector's civil day, `yyyy-mm-dd`, or `null` once cleared. */
  paymentDate: string | null;
  /** The day was chosen by hand. Otherwise it is just "today" and follows the collector's calendar. */
  hasChosenDate: boolean;
  /** In the order they were ticked: the first one sets the payment's currency. */
  lines: readonly DraftLine[];
  /** Products unticked because they changed elsewhere. They stay flagged until ticked again. */
  changedIds: readonly string[];
};

export type PayRowStatus =
  | { kind: "idle" }
  | { kind: "changed" }
  | { kind: "noPrice" }
  /** Paid, cancelled or gone since the screen opened. It keeps its place and cannot be ticked. */
  | { kind: "settled" }
  | { kind: "otherCurrency" }
  | { kind: "full" }
  | { kind: "partial"; leftMinor: number }
  | { kind: "empty" }
  | { kind: "malformed"; wholeOnly: boolean }
  | { kind: "overBalance"; canFixPrice: boolean }
  | { kind: "beforePurchase" };

export type PayDraftIssue =
  | { kind: "nothingSelected" }
  | { kind: "line"; productId: string; name: string }
  | { kind: "totalTooHigh"; maxMinor: number }
  | { kind: "dateMissing" }
  | { kind: "dateInFuture" }
  | { kind: "dateBeforePurchase"; name: string; count: number };

export type PayDraftView = {
  currencyCode: string;
  count: number;
  totalMinor: number;
  rows: ReadonlyMap<string, PayRowStatus>;
  issue: PayDraftIssue | null;
};

export type SkippedReason = "settled" | "noPrice" | "otherCurrency" | "limit" | "available";
export type SkippedProduct = { id: string; name: string; reason: SkippedReason };

const LINE_ERRORS = new Set<PayRowStatus["kind"]>(["empty", "malformed", "overBalance"]);

export function isRowError(status: PayRowStatus): boolean {
  return LINE_ERRORS.has(status.kind) || status.kind === "beforePurchase";
}

export function createPayDraft(today: string): PayProductsDraft {
  return { paymentDate: today, hasChosenDate: false, lines: [], changedIds: [] };
}

export function isPayable(product: PayableProduct): boolean {
  return product.lineTotalMinor !== null && product.balanceMinor > 0;
}

/** Priced, with nothing left to pay. */
export function isSettled(product: PayableProduct): boolean {
  return product.lineTotalMinor !== null && product.balanceMinor <= 0;
}

function findProduct(products: readonly PayableProduct[], id: string): PayableProduct | undefined {
  return products.find((product) => product.id === id);
}

function isTicked(draft: PayProductsDraft, productId: string): boolean {
  return draft.lines.some((line) => line.productId === productId);
}

/** The currency of this payment, or `null` while nothing is ticked. */
export function getDraftCurrency(draft: PayProductsDraft): string | null {
  return draft.lines[0]?.currencyCode ?? null;
}

/**
 * Reads an amount as written. A separator that is still waiting for its decimals ("75.") counts as
 * the whole number before it, so the row does not flash an error between two keystrokes. Only right
 * after whole digits: "1,20." is a mistake, not an amount.
 */
export function parseLineAmount(raw: string, currencyCode: string): number | null {
  const text = raw.trim();
  return parseDecimalToMinorUnits(
    getCurrencyDecimals(currencyCode) > 0 ? text.replace(/^(\d+)[.,]$/, "$1") : text,
    currencyCode,
  );
}

function withoutId(ids: readonly string[], productId: string): readonly string[] {
  return ids.includes(productId) ? ids.filter((id) => id !== productId) : ids;
}

/**
 * Ticking always writes everything that is left, also the second time: no earlier amount is
 * remembered. It never touches another line. Returns the same draft when the product cannot join.
 */
export function toggleDraftProduct(
  draft: PayProductsDraft,
  products: readonly PayableProduct[],
  productId: string,
): PayProductsDraft {
  if (isTicked(draft, productId)) {
    return { ...draft, lines: draft.lines.filter((line) => line.productId !== productId) };
  }
  const product = findProduct(products, productId);
  if (!product || !isPayable(product) || draft.lines.length >= MAX_PAYMENT_LINES) return draft;
  const currency = getDraftCurrency(draft);
  if (currency !== null && currency !== product.currencyCode) return draft;
  return {
    ...draft,
    lines: [
      ...draft.lines,
      {
        productId,
        name: product.name,
        raw: formatCentsForInput(product.balanceMinor, product.currencyCode),
        currencyCode: product.currencyCode,
        balanceMinor: product.balanceMinor,
      },
    ],
    changedIds: withoutId(draft.changedIds, productId),
  };
}

export function setDraftAmount(draft: PayProductsDraft, productId: string, raw: string): PayProductsDraft {
  return { ...draft, lines: draft.lines.map((line) => (line.productId === productId ? { ...line, raw } : line)) };
}

export function setDraftDate(draft: PayProductsDraft, paymentDate: string | null): PayProductsDraft {
  return { ...draft, paymentDate, hasChosenDate: true };
}

/** The server's own today, for a payment whose day nobody chose. */
export function followToday(draft: PayProductsDraft, today: string): PayProductsDraft {
  return draft.hasChosenDate ? draft : { ...draft, paymentDate: today };
}

/** Why a requested product is not ticked, as things are now. `available`: only the collector's tick is missing. */
function explainSkipped(
  draft: PayProductsDraft,
  products: readonly PayableProduct[],
  { id, name }: { id: string; name: string },
): SkippedProduct {
  const product = findProduct(products, id);
  const currency = getDraftCurrency(draft);
  const explain = (reason: SkippedReason): SkippedProduct => ({ id, name, reason });
  if (product?.lineTotalMinor === null) return explain("noPrice");
  if (!product || !isPayable(product)) return explain("settled");
  if (currency !== null && currency !== product.currencyCode) return explain("otherCurrency");
  return explain(draft.lines.length >= MAX_PAYMENT_LINES ? "limit" : "available");
}

/** Names the requested products that are not ticked, each with its reason of the moment. */
export function listSkipped(
  draft: PayProductsDraft,
  products: readonly PayableProduct[],
  requested: readonly { id: string; name: string }[],
): SkippedProduct[] {
  return requested.filter(({ id }) => !isTicked(draft, id)).map((entry) => explainSkipped(draft, products, entry));
}

/** Ticks what the collector had already chosen elsewhere, as far as it fits in one payment. */
export function preselectProducts(
  draft: PayProductsDraft,
  products: readonly PayableProduct[],
  requested: readonly { id: string; name: string }[],
): PayProductsDraft {
  return requested.reduce(
    (next, { id }) => (isTicked(next, id) ? next : toggleDraftProduct(next, products, id)),
    draft,
  );
}

function purchaseDay(product: PayableProduct): string {
  return domainDateToIsoString(product.purchaseDate) ?? "";
}

function resolveLineStatus(line: DraftLine, product: PayableProduct, paymentDate: string | null): PayRowStatus {
  const amountMinor = parseLineAmount(line.raw, product.currencyCode);
  if (line.raw.trim() === "" || amountMinor === 0) return { kind: "empty" };
  if (amountMinor === null) {
    return { kind: "malformed", wholeOnly: getCurrencyDecimals(product.currencyCode) === 0 };
  }
  if (amountMinor > product.balanceMinor) {
    // An approximate price can only be corrected before it ships, so the advice appears only where
    // it can be followed.
    return { kind: "overBalance", canFixPrice: product.isEstimated && product.canEditPrice };
  }
  if (paymentDate && paymentDate < purchaseDay(product)) return { kind: "beforePurchase" };
  return amountMinor < product.balanceMinor
    ? { kind: "partial", leftMinor: product.balanceMinor - amountMinor }
    : { kind: "full" };
}

function resolveIssue(
  draft: PayProductsDraft,
  ticked: readonly PayableProduct[],
  rows: ReadonlyMap<string, PayRowStatus>,
  totalMinor: number,
  today: string,
): PayDraftIssue | null {
  if (ticked.length === 0) return { kind: "nothingSelected" };
  const invalid = ticked.find((product) => LINE_ERRORS.has(rows.get(product.id)?.kind ?? "idle"));
  if (invalid) return { kind: "line", productId: invalid.id, name: invalid.name };
  if (totalMinor > MAX_PAYMENT_AMOUNT) {
    // Whole units for a currency without decimals, or the message would round up to a refused figure.
    const step = getCurrencyDecimals(ticked[0].currencyCode) === 0 ? MINOR_UNITS_PER_MAJOR : 1;
    return { kind: "totalTooHigh", maxMinor: Math.floor(MAX_PAYMENT_AMOUNT / step) * step };
  }
  if (!draft.paymentDate) return { kind: "dateMissing" };
  if (draft.paymentDate > today) return { kind: "dateInFuture" };
  const late = ticked.filter((product) => rows.get(product.id)?.kind === "beforePurchase");
  if (late.length > 0) return { kind: "dateBeforePurchase", name: late[0].name, count: late.length };
  return null;
}

/** Everything the rows and the bar show, from one calculation. */
export function evaluateDraft(draft: PayProductsDraft, store: PayableStore): PayDraftView {
  const currency = getDraftCurrency(draft);
  const lines = new Map(draft.lines.map((line) => [line.productId, line]));
  const rows = new Map<string, PayRowStatus>();
  const ticked: PayableProduct[] = [];
  let totalMinor = 0;
  // In the list's own order, so the first problem reported is the first one on screen.
  for (const product of store.products) {
    const line = lines.get(product.id);
    if (line) {
      ticked.push(product);
      totalMinor += parseLineAmount(line.raw, product.currencyCode) ?? 0;
      rows.set(product.id, resolveLineStatus(line, product, draft.paymentDate));
    } else if (product.lineTotalMinor === null) {
      rows.set(product.id, { kind: "noPrice" });
    } else if (isSettled(product)) {
      rows.set(product.id, { kind: "settled" });
    } else if (currency !== null && currency !== product.currencyCode) {
      rows.set(product.id, { kind: "otherCurrency" });
    } else {
      rows.set(product.id, { kind: draft.changedIds.includes(product.id) ? "changed" : "idle" });
    }
  }
  return {
    currencyCode:
      currency ??
      store.currencies.find((entry) => entry.owedMinor > 0)?.currencyCode ??
      store.products.find(isPayable)?.currencyCode ??
      "",
    count: ticked.length,
    totalMinor,
    rows,
    issue: resolveIssue(draft, ticked, rows, totalMinor, store.today),
  };
}

/** Whether leaving would lose something: several ticks, a figure of their own, or another day. */
export function hasUnsavedWork(draft: PayProductsDraft, store: PayableStore): boolean {
  if (draft.lines.length === 0) return false;
  if (draft.lines.length > 1 || draft.paymentDate !== store.today) return true;
  return draft.lines.some((line) => parseLineAmount(line.raw, line.currencyCode) !== line.balanceMinor);
}

/**
 * What leaves the screen, frozen. Returns `null` while the draft has a problem, so an invalid
 * payment cannot be built by any route.
 */
export function buildPaymentInput(draft: PayProductsDraft, store: PayableStore, key: string): PayProductsInput | null {
  const view = evaluateDraft(draft, store);
  if (view.issue || !draft.paymentDate) return null;
  return {
    key,
    storeId: store.store.id,
    currencyCode: view.currencyCode,
    paymentDate: draft.paymentDate,
    lines: draft.lines.map((line) => ({
      productId: line.productId,
      amountMinor: parseLineAmount(line.raw, line.currencyCode) ?? 0,
      balanceMinor: line.balanceMinor,
    })),
  };
}

/** Unticks the refused products. Paying them takes a new tick, so nothing changed is saved unseen. */
export function dropProducts(draft: PayProductsDraft, productIds: readonly string[]): PayProductsDraft {
  if (productIds.length === 0) return draft;
  const dropped = new Set(productIds);
  return {
    ...draft,
    lines: draft.lines.filter((line) => !dropped.has(line.productId)),
    changedIds: [...new Set([...draft.changedIds, ...productIds])],
  };
}

/**
 * Checks a draft against data read again. A ticked product that is gone, paid, in another currency
 * or with another balance is unticked and flagged; everything untouched keeps its amount.
 */
export function reconcileDraft(
  draft: PayProductsDraft,
  products: readonly PayableProduct[],
): { draft: PayProductsDraft; droppedNames: string[] } {
  const dropped = draft.lines.filter((line) => {
    const product = findProduct(products, line.productId);
    return (
      !product ||
      !isPayable(product) ||
      product.balanceMinor !== line.balanceMinor ||
      product.currencyCode !== line.currencyCode
    );
  });
  return {
    draft: dropProducts(
      draft,
      dropped.map((line) => line.productId),
    ),
    droppedNames: dropped.map((line) => line.name),
  };
}

export type NamedConflict = { productId: string; name: string; reason: PayConflictReason };

export function nameConflicts(
  conflicts: readonly { productId: string; reason: PayConflictReason }[],
  draft: PayProductsDraft,
): NamedConflict[] {
  return conflicts.map(({ productId, reason }) => ({
    productId,
    reason,
    name: draft.lines.find((line) => line.productId === productId)?.name ?? "",
  }));
}

export type ProductSection = {
  /** Where the rows were placed when they appeared. It does not change while the screen is open. */
  isReceived: boolean;
  /** What is true now of the products on screen still to pay in it. */
  title: "received" | "pending" | "mixed";
  products: PayableProduct[];
};

/**
 * The sections the list needs, without moving a product: the ones placed as received go apart.
 * Usually they come last, but products read later can follow them. Each one holds, and is named
 * after, only what is on screen: a section a search leaves empty keeps its place with no products.
 */
export function groupSections(
  products: readonly PayableProduct[],
  receivedIds: ReadonlySet<string>,
  visibleIds: ReadonlySet<string>,
): ProductSection[] {
  const sections: Array<Omit<ProductSection, "title">> = [];
  for (const product of products) {
    const isReceived = receivedIds.has(product.id);
    if (sections.at(-1)?.isReceived !== isReceived) sections.push({ isReceived, products: [] });
    if (visibleIds.has(product.id)) sections.at(-1)?.products.push(product);
  }
  return sections.map((section) => ({ ...section, title: titleOf(section.products) }));
}

function titleOf(products: readonly PayableProduct[]): ProductSection["title"] {
  const open = products.filter((product) => !isSettled(product));
  const current = open.length > 0 ? open : products;
  if (current.every((product) => product.isReceived)) return "received";
  return current.some((product) => product.isReceived) ? "mixed" : "pending";
}

export function needsSearch(products: readonly PayableProduct[]): boolean {
  return products.filter(isPayable).length > SEARCH_MIN_PAYABLE;
}

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Whether each row was on screen when new data landed under a search. */
export type HeldRows = ReadonlyMap<string, boolean>;

/**
 * What a search leaves on screen. A ticked product always stays, matching or not. `heldRows` keeps
 * new data from hiding a row, or from bringing one in between, until the search itself changes.
 */
export function filterProducts(
  products: readonly PayableProduct[],
  query: string,
  draft: PayProductsDraft,
  heldRows: HeldRows = new Map(),
): { visible: PayableProduct[]; hasMatches: boolean } {
  const needle = fold(query.trim());
  if (!needle) return { visible: [...products], hasMatches: true };
  const isMatch = (product: PayableProduct) => fold(product.name).includes(needle);
  const visible = products.filter(
    (product) => heldRows.get(product.id) ?? (isMatch(product) || isTicked(draft, product.id)),
  );
  // Only what is on screen counts, so the list is never left blank without a word.
  return { visible, hasMatches: visible.some(isMatch) };
}

export type UnassignedNotice = {
  kind: "netOwed" | "covered" | "surplus";
  currencyCode: string;
  unassignedMinor: number;
  /** What is still owed (`netOwed`) or what is left over (`surplus`) once both are netted. */
  netMinor: number;
};

/**
 * One notice per currency where money is owed and some is already held without a product. Once the
 * payment has a currency, the others say nothing about it.
 */
export function getUnassignedNotices(
  currencies: PayableStore["currencies"],
  paymentCurrency: string | null,
): UnassignedNotice[] {
  return currencies
    .filter((entry) => entry.unassignedMinor > 0 && entry.owedMinor > 0)
    .filter((entry) => paymentCurrency === null || entry.currencyCode === paymentCurrency)
    .map(({ currencyCode, owedMinor, unassignedMinor }) => {
      const net = owedMinor - unassignedMinor;
      return {
        kind: net > 0 ? "netOwed" : net === 0 ? "covered" : "surplus",
        currencyCode,
        unassignedMinor,
        netMinor: Math.abs(net),
      };
    });
}

/** The draft a recorded payment came from, so taking it back returns the collector to it. */
export function draftFromReceipt(receipt: PaymentReceipt): PayProductsDraft {
  return {
    paymentDate: receipt.paymentDate,
    hasChosenDate: true,
    lines: receipt.lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      raw: formatCentsForInput(line.amountMinor, receipt.currencyCode),
      currencyCode: receipt.currencyCode,
      balanceMinor: line.lineTotalMinor - line.paidAfterMinor + line.amountMinor,
    })),
    changedIds: [],
  };
}
