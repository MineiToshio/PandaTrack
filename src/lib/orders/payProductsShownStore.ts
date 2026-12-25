import type { PayableProduct, PayableStore } from "./payProducts.types";
import { needsSearch } from "./payProductsDraft";

/** What the screen says about one currency of the store, with debt and unrecorded payments apart. */
export type StoreFigure = {
  currencyCode: string;
  /** Left to pay on what has not been received. */
  owedMinor: number;
  /** Left on what was received with no payment recorded: never called debt. */
  unrecordedMinor: number;
  unassignedMinor: number;
};

/**
 * The store as the payment screen shows it. It can come from the list behind, before the server has
 * answered, and the answer then lands underneath without moving anything already on screen.
 */
export type ShownStore = PayableStore & {
  figures: StoreFigure[];
  /** `false` while the products known do not add up to the figures: they are held back, not shown. */
  areFiguresKnown: boolean;
  /** The figures the screen opened with. What they occupy stays reserved, so rows keep their place. */
  reservedFigures: StoreFigure[];
  /** The products placed under the received heading. A row stays there even if it changes sides. */
  receivedIds: ReadonlySet<string>;
  /** Decided once per opening, because the field sits above the rows. */
  hasSearch: boolean;
  /** Only what the list behind knew: something may be missing until the server is read. */
  isUnread: boolean;
  /** Opened from the list, so rows can still be added while the collector is working. */
  isFromList: boolean;
};

/** The server's `owedMinor` also carries what was received with no payment recorded: splits it off. */
function getStoreFigures(store: PayableStore): StoreFigure[] {
  return store.currencies.map(({ currencyCode, owedMinor, unassignedMinor }) => {
    const unrecordedMinor = store.products
      .filter((product) => product.isReceived && product.currencyCode === currencyCode)
      .reduce((total, product) => total + product.balanceMinor, 0);
    return { currencyCode, owedMinor: owedMinor - unrecordedMinor, unrecordedMinor, unassignedMinor };
  });
}

export function getReceivedIds(products: readonly PayableProduct[]): ReadonlySet<string> {
  return new Set(products.filter((product) => product.isReceived).map((product) => product.id));
}

/** A store nobody had on screen yet: the server's own order and figures. */
export function showReadStore(store: PayableStore): ShownStore {
  const figures = getStoreFigures(store);
  return {
    ...store,
    figures,
    areFiguresKnown: true,
    reservedFigures: figures,
    receivedIds: getReceivedIds(store.products),
    hasSearch: needsSearch(store.products),
    isUnread: false,
    isFromList: false,
  };
}

/**
 * New data under a list already on screen. A row that jumps gets the wrong product ticked, so every
 * row keeps its place: what can no longer be paid stays with nothing left, and what is new goes
 * after the last row of its section, or after everything when that would push another section down.
 */
export function mergeReadStore(shown: ShownStore, read: PayableStore): ShownStore {
  // By identity: one product is one row, whatever either side brings.
  const shownById = new Map(shown.products.map((product) => [product.id, product]));
  const readById = new Map(read.products.map((product) => [product.id, product]));
  const kept = [...shownById.values()].map(
    (product): PayableProduct => readById.get(product.id) ?? { ...product, balanceMinor: 0, canEditPrice: false },
  );
  const added = [...readById.values()].filter((product) => !shownById.has(product.id));
  const lastId = kept.at(-1)?.id;
  const lastSection = lastId !== undefined && shown.receivedIds.has(lastId);
  return {
    ...read,
    products: [
      ...kept,
      ...added.filter((product) => product.isReceived === lastSection),
      ...added.filter((product) => product.isReceived !== lastSection),
    ],
    figures: getStoreFigures(read),
    areFiguresKnown: true,
    reservedFigures: shown.reservedFigures,
    receivedIds: new Set([...shown.receivedIds, ...getReceivedIds(added)]),
    hasSearch: shown.hasSearch,
    isUnread: false,
    isFromList: shown.isFromList,
  };
}
