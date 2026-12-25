/**
 * One collector's account in memory, served through a Prisma-shaped client that evaluates each
 * query's real `where`. The figures and the lists they link to run their own reads against the same
 * rows, so a filter that asks the database for the wrong thing shows up as a different sum.
 */

export const USER = "u";

export const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

export type ProductSpec = {
  id: string;
  storeId?: string;
  batchId?: string;
  total: number;
  currency?: string;
  /** Rate into PEN, the account's base currency. */
  rate?: number;
  from?: string;
  to?: string;
  state?: "open" | "ready" | "transit" | "received" | "cancelled";
  /** The live delivery's own expected dates, for `transit`. */
  parcel?: { from?: string; to?: string };
  paid?: { amount: number; on: string }[];
  quantity?: number;
};

export type ShippingSpec = {
  id: string;
  cost: number;
  on: string;
  currency?: string;
  rate?: number;
  status?: "DELIVERED" | "IN_TRANSIT" | "CANCELLED";
};

type Row = Record<string, unknown>;

const optionalDay = (iso: string | undefined) => (iso ? day(iso) : null);

function toRow(spec: ProductSpec, position: number): Row {
  const { id, storeId = "s1", currency = "PEN", state = "open", quantity = 1 } = spec;
  const isDelivery = state === "transit" || state === "received";
  return {
    id,
    userId: USER,
    storeId,
    store: {
      id: storeId,
      slug: storeId,
      name: `Store ${storeId}`,
      logoUrl: null,
      sellerType: "RETAILER",
      status: "APPROVED",
    },
    batchId: spec.batchId ?? id,
    position,
    name: `Product ${id}`,
    quantity,
    productTypeKey: null,
    unitPrice: spec.total / quantity,
    lineTotal: spec.total,
    isEstimated: false,
    currencyCode: currency,
    exchangeRate: spec.rate ?? null,
    exchangeRateBaseCode: spec.rate ? "PEN" : null,
    purchaseDate: day("2026-01-10"),
    expectedDeliveryFrom: optionalDay(spec.from),
    expectedDeliveryTo: optionalDay(spec.to),
    readyAtStore: state === "ready",
    cancelledAt: state === "cancelled" ? day("2026-06-01") : null,
    deliveryItems: isDelivery
      ? [
          {
            delivery: {
              id: `d-${id}`,
              userId: USER,
              storeId,
              status: state === "received" ? "DELIVERED" : "IN_TRANSIT",
              deliveryDate: day("2026-07-01"),
              receivedDate: state === "received" ? day("2026-07-02") : null,
              expectedArrivalFrom: optionalDay(spec.parcel?.from),
              expectedArrivalTo: optionalDay(spec.parcel?.to),
            },
          },
        ]
      : [],
    paymentAllocations: (spec.paid ?? []).map(({ amount, on }, index) => {
      const paymentId = `pay-${id}-${index}`;
      return {
        id: `a-${id}-${index}`,
        userId: USER,
        purchasedProductId: id,
        paymentId,
        amountMinor: amount,
        consumedByDeliveryId: null,
        payment: {
          id: paymentId,
          userId: USER,
          storeId,
          currencyCode: currency,
          amount,
          paymentDate: day(on),
          settledByDeliveryId: null,
          isHistoricalMirror: false,
          allocations: [{ purchasedProductId: id, amountMinor: amount }],
        },
      };
    }),
  };
}

function comparable(value: unknown): unknown {
  return value instanceof Date ? value.getTime() : value;
}

const OPERATORS: Record<string, (value: unknown, expected: unknown) => boolean> = {
  not: (value, expected) => comparable(value) !== comparable(expected),
  in: (value, expected) => (expected as unknown[]).includes(value),
  gte: (value, expected) => (comparable(value) as number) >= (comparable(expected) as number),
  lte: (value, expected) => (comparable(value) as number) <= (comparable(expected) as number),
  gt: (value, expected) => (comparable(value) as number) > (comparable(expected) as number),
  some: (value, expected) => (value as Row[]).some((row) => matches(row, expected as Row)),
  none: (value, expected) => !(value as Row[]).some((row) => matches(row, expected as Row)),
};

/** The slice of Prisma's `where` these reads use; an unknown field or operator throws. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (expected === undefined) return true;
    if (key === "OR") return (expected as Row[]).some((branch) => matches(row, branch));
    if (!(key in row)) throw new Error(`Fake account has no field ${key}`);
    const value = row[key];
    if (expected === null || typeof expected !== "object" || expected instanceof Date)
      return comparable(value) === comparable(expected);
    const entries = Object.entries(expected as Row);
    if (entries.every(([operator]) => operator in OPERATORS))
      return entries.every(([operator, operand]) => OPERATORS[operator](value, operand));
    return matches(value as Row, expected as Row);
  });
}

export function fakeAccount(products: ProductSpec[], shipping: ShippingSpec[] = []) {
  const rows = products.map(toRow);
  const allocations = rows.flatMap((row) =>
    (row.paymentAllocations as Row[]).map((line) => ({ ...line, purchasedProduct: row })),
  );
  const payments = allocations.map((line) => (line as unknown as { payment: Row }).payment);
  const deliveries: Row[] = shipping.map((spec) => ({
    id: spec.id,
    userId: USER,
    storeId: "s1",
    cost: spec.cost,
    currencyCode: spec.currency ?? "PEN",
    exchangeRate: spec.rate ?? null,
    exchangeRateBaseCode: spec.rate ? "PEN" : null,
    deliveryDate: day(spec.on),
    status: spec.status ?? "DELIVERED",
  }));
  const find = (source: Row[]) => async (args: { where: Row }) => source.filter((row) => matches(row, args.where));
  return {
    purchasedProduct: {
      findMany: find(rows),
      findFirst: async (args: { where: Row }) => rows.find((row) => matches(row, args.where)) ?? null,
    },
    delivery: { findMany: find(deliveries) },
    storePayment: { findMany: find(payments) },
    paymentAllocation: {
      groupBy: async (args: { by: [string]; where: Row }) => {
        const [field] = args.by;
        const sums = new Map<unknown, number>();
        for (const line of allocations as unknown as Row[]) {
          if (!matches(line, args.where)) continue;
          sums.set(line[field], (sums.get(line[field]) ?? 0) + (line.amountMinor as number));
        }
        return [...sums].map(([key, amountMinor]) => ({ [field]: key, _sum: { amountMinor } }));
      },
    },
  };
}
