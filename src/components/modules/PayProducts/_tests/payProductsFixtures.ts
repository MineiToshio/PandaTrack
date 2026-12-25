import type { PayableProduct, PayableStore, PaymentReceipt, PayProductsInput } from "@/lib/orders/payProducts.types";
import { showReadStore, type ShownStore } from "@/lib/orders/payProductsShownStore";

function buildProduct(id: string, name: string, balanceMinor: number, overrides: Partial<PayableProduct> = {}) {
  return {
    id,
    name,
    quantity: 1,
    currencyCode: "PEN",
    lineTotalMinor: balanceMinor + 5000,
    paidMinor: 5000,
    balanceMinor,
    isEstimated: false,
    canEditPrice: true,
    isReceived: false,
    deliveryState: "open",
    purchaseDate: new Date("2026-08-01T00:00:00.000Z"),
    expectedDeliveryFrom: null,
    expectedDeliveryTo: null,
    ...overrides,
  } satisfies PayableProduct;
}

export const PRODUCTS: PayableProduct[] = [
  buildProduct("a", "Chopper", 15000),
  buildProduct("b", "Going Merry", 10000),
  buildProduct("n", "Kingdom 24", 0, { lineTotalMinor: null, paidMinor: 0, isEstimated: true }),
  buildProduct("u", "Vinland Saga", 2400, { currencyCode: "USD" }),
  buildProduct("r", "Postcards", 5400, { isReceived: true, deliveryState: "delivered", canEditPrice: false }),
];

export function buildStore(products: PayableProduct[] = PRODUCTS): PayableStore {
  return {
    store: { id: "s1", name: "Pop Dealer" },
    today: "2026-12-23",
    currencies: [
      { currencyCode: "PEN", owedMinor: 30400, unassignedMinor: 3000 },
      { currencyCode: "USD", owedMinor: 2400, unassignedMinor: 0 },
      // The server only states a debt in a currency some product is owed in.
    ].filter((entry) => products.some((product) => product.currencyCode === entry.currencyCode)),
    products,
  };
}

/** The store as the Orders list knows it, before the server is read. */
export function buildSeed(products: PayableProduct[] = PRODUCTS, overrides: Partial<ShownStore> = {}): ShownStore {
  return { ...showReadStore(buildStore(products)), isUnread: true, isFromList: true, ...overrides };
}

export function buildReceipt(input: PayProductsInput): PaymentReceipt {
  return {
    storeId: input.storeId,
    currencyCode: input.currencyCode,
    paymentDate: input.paymentDate,
    totalMinor: input.lines.reduce((total, line) => total + line.amountMinor, 0),
    lines: input.lines.map((line) => {
      const product = PRODUCTS.find(({ id }) => id === line.productId)!;
      return {
        productId: product.id,
        name: product.name,
        amountMinor: line.amountMinor,
        lineTotalMinor: product.lineTotalMinor!,
        paidAfterMinor: product.paidMinor + line.amountMinor,
        deliveryId: null,
      };
    }),
  };
}
