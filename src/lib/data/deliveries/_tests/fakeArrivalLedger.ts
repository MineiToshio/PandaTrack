/**
 * One collector's arrivals in memory, with transactions that really roll back. It holds just the
 * tables a correction or an undo touches, so a test can compare the whole account before and after
 * instead of the list of calls that were made.
 */

export const USER = "u";
export const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const STORE = { id: "s", name: "Store", status: "APPROVED", visibility: "PUBLIC", isPrivate: false };

type Row = Record<string, unknown> & { id: string };
type AllocationRow = {
  id: string;
  paymentId: string;
  purchasedProductId: string;
  userId: string;
  amountMinor: number;
  createdAt: Date;
  consumedByDeliveryId: string | null;
};
type PaymentRow = Row & { settledByDeliveryId: string | null; amount: number };
type DeliveryRow = Row & { status: string; userId: string; receivedDate: Date | null };
type Tables = {
  products: Row[];
  deliveries: DeliveryRow[];
  links: { deliveryId: string; purchasedProductId: string }[];
  payments: PaymentRow[];
  allocations: AllocationRow[];
};
type IdFilter = string | { in: string[] };

const matchesId = (id: string, filter: IdFilter | undefined) =>
  filter === undefined || (typeof filter === "string" ? id === filter : filter.in.includes(id));

export function fakeArrivalLedger() {
  let tables: Tables = { products: [], deliveries: [], links: [], payments: [], allocations: [] };
  let sequence = 0;
  const user = { baseCurrencyCode: "PEN" as string | null, timezone: "UTC" };
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;

  const withAllocations = (payment: PaymentRow) => ({
    ...payment,
    allocations: tables.allocations.filter((line) => line.paymentId === payment.id),
  });

  const tx = {
    $queryRaw: async () => [],
    user: { findUnique: async () => user },
    delivery: {
      findFirst: async ({ where }: { where: { id: string; userId: string } }) => {
        const delivery = tables.deliveries.find((d) => d.id === where.id && d.userId === where.userId);
        return delivery
          ? { ...delivery, store: STORE, purchasedProducts: tables.links.filter((l) => l.deliveryId === delivery.id) }
          : null;
      },
      update: async ({ where, data }: { where: { id: string }; data: object }) => {
        tables.deliveries = tables.deliveries.map((d) => (d.id === where.id ? { ...d, ...data } : d));
      },
    },
    purchasedProduct: {
      findMany: async ({ where }: { where: { id?: IdFilter; userId: string; storeId?: string } }) =>
        tables.products
          .filter(
            (p) =>
              p.userId === where.userId && matchesId(p.id, where.id) && (!where.storeId || p.storeId === where.storeId),
          )
          .map((p) => ({
            ...p,
            store: STORE,
            deliveryItems: tables.links
              .filter((l) => l.purchasedProductId === p.id)
              .map((l) => ({ delivery: tables.deliveries.find((d) => d.id === l.deliveryId)! }))
              .filter((l) => l.delivery.status !== "CANCELLED"),
            paymentAllocations: tables.allocations
              .filter((line) => line.purchasedProductId === p.id)
              .map((line) => ({
                ...line,
                payment: withAllocations(tables.payments.find((x) => x.id === line.paymentId)!),
              })),
          })),
    },
    storePayment: {
      findMany: async ({ where }: { where: { settledByDeliveryId: string } }) =>
        tables.payments.filter((p) => p.settledByDeliveryId === where.settledByDeliveryId).map(withAllocations),
      create: async ({ data }: { data: PaymentRow & { allocations: { create: AllocationRow[] } } }) => {
        const { allocations, ...payment } = data;
        if (tables.payments.some((p) => p.id === payment.id)) throw new Error("Duplicate payment");
        tables.payments = [...tables.payments, { isHistoricalMirror: false, ...payment }];
        tables.allocations = [
          ...tables.allocations,
          ...allocations.create.map((line) => ({ ...line, paymentId: payment.id })),
        ];
        return { id: payment.id };
      },
      update: async ({ where, data }: { where: { id: string }; data: object }) => {
        tables.payments = tables.payments.map((p) => (p.id === where.id ? { ...p, ...data } : p));
      },
      deleteMany: async ({ where }: { where: { id?: string; settledByDeliveryId?: string } }) => {
        const gone = tables.payments.filter(
          (p) => matchesId(p.id, where.id) && p.settledByDeliveryId === where.settledByDeliveryId,
        );
        tables.payments = tables.payments.filter((p) => !gone.includes(p));
        tables.allocations = tables.allocations.filter((line) => !gone.some((p) => p.id === line.paymentId));
      },
    },
    paymentAllocation: {
      deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
        tables.allocations = tables.allocations.filter((line) => !where.id.in.includes(line.id));
      },
    },
    deliveryPurchasedProduct: {
      createMany: async ({ data }: { data: Tables["links"] }) => {
        tables.links = [...tables.links, ...data];
      },
      deleteMany: async ({ where }: { where: { deliveryId: string; purchasedProductId: { in: string[] } } }) => {
        tables.links = tables.links.filter(
          (l) => l.deliveryId !== where.deliveryId || !where.purchasedProductId.in.includes(l.purchasedProductId),
        );
      },
    },
  };

  return {
    tx,
    user,
    async $transaction<T>(work: (client: typeof tx) => Promise<T>): Promise<T> {
      const before = structuredClone(tables);
      try {
        return await work(tx);
      } catch (error) {
        tables = before;
        throw error;
      }
    },
    product(id: string, lineTotal: number, overrides: object = {}) {
      tables.products.push({
        id,
        userId: USER,
        storeId: "s",
        batchId: `batch-${id}`,
        name: id,
        quantity: 1,
        position: 1,
        currencyCode: "PEN",
        lineTotal,
        unitPrice: lineTotal,
        isEstimated: false,
        purchaseDate: day("2026-05-01"),
        cancelledAt: null,
        ...overrides,
      });
    },
    delivery(id: string, productIds: string[], overrides: object = {}) {
      tables.deliveries.push({
        id,
        userId: USER,
        storeId: "s",
        status: "DELIVERED",
        deliveryDate: day("2026-06-10"),
        receivedDate: day("2026-06-10"),
        cost: 0,
        currencyCode: "PEN",
        exchangeRate: null,
        exchangeRateBaseCode: null,
        note: "kept",
        ...overrides,
      });
      tables.links.push(...productIds.map((purchasedProductId) => ({ deliveryId: id, purchasedProductId })));
    },
    payment(
      lines: Record<string, number>,
      overrides: Record<string, unknown> & { consumedBy?: string; extra?: number } = {},
    ) {
      const { consumedBy = null, extra = 0, ...data } = overrides;
      const id = nextId("payment");
      tables.payments.push({
        id,
        userId: USER,
        storeId: "s",
        amount: Object.values(lines).reduce((sum, amount) => sum + amount, extra),
        currencyCode: "PEN",
        paymentDate: day("2026-06-10"),
        exchangeRate: null,
        exchangeRateBaseCode: null,
        note: null,
        isHistoricalMirror: false,
        settledByDeliveryId: null,
        createdAt: day("2026-06-10"),
        updatedAt: day("2026-06-10"),
        ...data,
      });
      for (const [purchasedProductId, amountMinor] of Object.entries(lines))
        tables.allocations.push({
          id: nextId("line"),
          paymentId: id,
          purchasedProductId,
          userId: USER,
          amountMinor,
          createdAt: day("2026-06-10"),
          consumedByDeliveryId: consumedBy,
        });
      return id;
    },
    /** Every row, in an order that does not depend on when it was written. */
    snapshot() {
      const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
      const { products, deliveries, links, payments, allocations } = structuredClone(tables);
      return {
        products: products.sort(byId),
        deliveries: deliveries.sort(byId),
        links: links.sort((a, b) =>
          `${a.deliveryId}/${a.purchasedProductId}`.localeCompare(`${b.deliveryId}/${b.purchasedProductId}`),
        ),
        payments: payments.sort(byId),
        allocations: allocations.sort(byId),
      };
    },
    paidOn(productId: string) {
      return tables.allocations
        .filter((line) => line.purchasedProductId === productId)
        .reduce((sum, line) => sum + line.amountMinor, 0);
    },
  };
}
