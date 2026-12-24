import { vi } from "vitest";
import { OrderItemDeliveryState, OrderStatus } from "@/types/productStatus";
import { DeliveryStatus, StoreStatus, StoreVisibility } from "../../../../../generated/prisma/client";
import type { RecomputeLedgerEntry } from "../recompute";

/**
 * A small in-memory stand-in for the tables the recompute reads.
 *
 * The recompute's whole job is deciding which ledger entries still count against the CURRENT state
 * of other domains, so a test that stubs "eligible: true" would assert nothing. Describing a world
 * (these orders, at these stores, with these payments) and letting the real query shapes run against
 * it is what makes a scenario like "cancel it, then reactivate it" mean something.
 *
 * The fakes dispatch on the shape of the arguments rather than on call order, so adding a query does
 * not silently re-point an existing one at the wrong stub.
 */

export const USER_ID = "user-1";
export const OTHER_USER_ID = "user-2";

export type FakeStore = {
  id: string;
  status?: StoreStatus;
  visibility?: StoreVisibility;
  isPrivate?: boolean;
  createdByUserId?: string;
  /** ISO country of the store. Drives `countries-3`; defaults to one shared country. */
  countryCode?: string;
};

export type FakeOrder = {
  id: string;
  storeId: string;
  status?: OrderStatus;
  totalCost?: number;
  allocatedAmountMinor?: number;
  /** Civil day the order was placed, UTC midnight. Drives the patience medals. */
  orderDate?: Date;
  /** Real instant the row was written. Drives the midnight medal; never `orderDate`. */
  createdAt?: Date;
  /** Private note; only ever read at the call site that just wrote it. */
  note?: string | null;
  /** Expected arrival window. Either end present is what makes an order a pre-reserva. */
  expectedDeliveryFrom?: Date | null;
  expectedDeliveryTo?: Date | null;
};

export type FakeDelivery = {
  id: string;
  storeId: string;
  status?: DeliveryStatus;
  orderIds: string[];
  receivedDate?: Date | null;
};

export type FakeItem = {
  orderId: string;
  /** `null` models a product the collector never categorised, which breaks a complete record. */
  productTypeKey: string | null;
  deliveryState?: OrderItemDeliveryState;
  /** Deliveries this specific product arrived through. Defaults to every delivery of its order. */
  deliveryIds?: string[];
  /**
   * Whether a price was written down. Only ever compared against `null`: the fake mirrors the
   * complete-record query, which asks whether the field is FILLED and never what it holds.
   */
  unitPrice?: number | null;
};

export type FakeLedgerRow = RecomputeLedgerEntry & { voidedAt?: Date | null };

export type FakeWorld = {
  stores?: FakeStore[];
  orders?: FakeOrder[];
  /** Orders that carry at least one assigned payment. Existence only; no amount is modelled. */
  paidOrderIds?: string[];
  /**
   * The civil day money was declared against an order, for the conditions that compare a payment
   * day against an arrival day. An order listed here is paid; `paidOrderIds` need not repeat it.
   */
  paymentDays?: Array<{ orderId: string; paymentDate: Date }>;
  deliveries?: FakeDelivery[];
  items?: FakeItem[];
  ledger?: FakeLedgerRow[];
  /**
   * The cached `UserProgress` row, or `null` for a collector who has never been recomputed. The
   * recompute only ever reads `highestRankIndex`, so the rest is optional and only the read-side
   * queries (which render the cached figures) need to state it.
   */
  progress?: FakeProgressRow | null;
  unlockedMedalKeys?: string[];
  /** Stores this collector has written a review for. */
  reviewedStoreIds?: string[];
  /** IANA timezone of the collector, resolving civil days and civil hours. */
  timezone?: string | null;
};

export type FakeProgressRow = {
  highestRankIndex: number;
  maturedPoints?: number;
  rankIndex?: number;
  lastRecomputedAt?: Date;
};

/**
 * An approved, public store: the only kind that credits anything.
 *
 * `createdByUserId` stays on the world model because the column is real, but no fake query returns
 * it and the fake gate ignores it: the engine stopped asking who registered a store, and a fixture
 * that still answered would let a re-introduced creator clause pass unnoticed.
 */
export function eligibleStore(id: string): FakeStore {
  return {
    id,
    status: StoreStatus.APPROVED,
    visibility: StoreVisibility.PUBLIC,
    isPrivate: false,
    createdByUserId: OTHER_USER_ID,
  };
}

/** A civil day at UTC midnight, the shape `occurredOn` is always stored in. */
export function civilDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

let ledgerSequence = 0;

/** A ledger row with sane defaults, so a test states only what it is actually about. */
export function ledgerEntry(
  overrides: Partial<FakeLedgerRow> & Pick<FakeLedgerRow, "ruleKey" | "entityType" | "entityId" | "points">,
): FakeLedgerRow {
  ledgerSequence += 1;
  const occurredOn = overrides.occurredOn ?? civilDay(2026, 3, 10);
  return {
    id: overrides.id ?? `entry-${ledgerSequence}`,
    ruleKey: overrides.ruleKey,
    entityType: overrides.entityType,
    entityId: overrides.entityId,
    points: overrides.points,
    occurredOn,
    createdAt: overrides.createdAt ?? new Date(occurredOn.getTime() + ledgerSequence),
    voidedAt: overrides.voidedAt ?? null,
  };
}

/** The country every fixture store shares unless it says otherwise, so `countries-3` stays opt-in. */
const DEFAULT_COUNTRY_CODE = "PE";

function inList(value: string, filter: { in?: string[] } | undefined): boolean {
  return filter?.in ? filter.in.includes(value) : true;
}

type OrderWhere = {
  batchId?: { in?: string[] };
  storeId?: { in?: string[] };
  cancelledAt?: null;
  store?: unknown;
  deliveryItems?: unknown;
  productTypeKey?: { in?: string[]; not?: null };
  OR?: Array<{ expectedDeliveryFrom?: { not: null }; expectedDeliveryTo?: { not: null } }>;
};
type AnyArgs = {
  where?: Record<string, unknown>;
  select?: Record<string, unknown>;
  distinct?: string[];
  take?: number;
  data?: unknown;
};

/**
 * Builds the fake client. Pass the result straight into `recomputeUserProgress(userId, db)`: a
 * `Prisma.TransactionClient` is structurally satisfied by anything carrying the methods actually
 * called, which is why the recompute never needs the module-level singleton mocked.
 */
export function makeFakeDb(world: FakeWorld) {
  const stores = world.stores ?? [];
  const orders = world.orders ?? [];
  const paymentDays = world.paymentDays ?? [];
  const paidOrderIds = new Set([...(world.paidOrderIds ?? []), ...paymentDays.map((row) => row.orderId)]);
  const deliveries = world.deliveries ?? [];
  const items = world.items ?? [];
  const ledger = world.ledger ?? [];

  const storeById = new Map(stores.map((store) => [store.id, store]));
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const deliveryById = new Map(deliveries.map((delivery) => [delivery.id, delivery]));

  const itemsOf = (orderId: string): FakeItem[] => items.filter((item) => item.orderId === orderId);

  /** Deliveries one product arrived through: explicit links first, otherwise its order's own. */
  const deliveriesOfItem = (item: FakeItem): FakeDelivery[] =>
    item.deliveryIds
      ? item.deliveryIds.flatMap((id) => {
          const delivery = deliveryById.get(id);
          return delivery ? [delivery] : [];
        })
      : deliveries.filter((delivery) => delivery.orderIds.includes(item.orderId));

  /** Applies the status and item filters every medal-side order query shares. */
  const matchesArrivalWindowClause = (
    order: FakeOrder,
    clause: { expectedDeliveryFrom?: { not: null }; expectedDeliveryTo?: { not: null } },
  ): boolean =>
    (clause.expectedDeliveryFrom !== undefined && (order.expectedDeliveryFrom ?? null) !== null) ||
    (clause.expectedDeliveryTo !== undefined && (order.expectedDeliveryTo ?? null) !== null);

  /** A delivery that actually reached the collector, through a store that may credit. */
  const matchesReceivedDelivery = (delivery: FakeDelivery, status: DeliveryStatus | undefined): boolean =>
    (status === undefined || (delivery.status ?? DeliveryStatus.IN_TRANSIT) === status) &&
    isStoreCreditEligible(delivery.storeId);

  const resolveStore = (storeId: string) => {
    const store = storeById.get(storeId);
    if (!store) return null;
    return {
      status: store.status ?? StoreStatus.APPROVED,
      visibility: store.visibility ?? StoreVisibility.PUBLIC,
      isPrivate: store.isPrivate ?? false,
    };
  };

  const isStoreCreditEligible = (storeId: string): boolean => {
    const store = resolveStore(storeId);
    return Boolean(
      store && store.status === StoreStatus.APPROVED && store.visibility === StoreVisibility.PUBLIC && !store.isPrivate,
    );
  };

  /** The item filters the medal side and the discovery side share, in one place. */
  /** Mirrors the real review filter: the store must be able to credit AND have delivered something. */
  const creditableReviewedStoreIds = (): string[] =>
    (world.reviewedStoreIds ?? []).filter(
      (storeId) =>
        isStoreCreditEligible(storeId) &&
        orders.some(
          (order) =>
            order.storeId === storeId &&
            (order.status ?? OrderStatus.OPEN) !== OrderStatus.CANCELLED &&
            itemsOf(order.id).some((item) => item.deliveryState === OrderItemDeliveryState.DELIVERED),
        ),
    );

  function productRows(args: AnyArgs) {
    const where = (args.where ?? {}) as OrderWhere;
    return orders.flatMap((order) => {
      if (
        !inList(order.id, where.batchId) ||
        !inList(order.storeId, where.storeId) ||
        (where.store && !isStoreCreditEligible(order.storeId)) ||
        (where.cancelledAt === null && order.status === "CANCELLED") ||
        (where.OR && !where.OR.some((c) => matchesArrivalWindowClause(order, c)))
      )
        return [];
      const batch: FakeItem[] = itemsOf(order.id);
      if (!batch.length)
        batch.push({
          orderId: order.id,
          productTypeKey: null,
          deliveryState: order.status === "COMPLETED" ? "DELIVERED" : "NONE",
        });
      return batch.flatMap((item, index) => {
        const id = order.id + "-" + index;
        const delivered = item.deliveryState === "DELIVERED";
        if (
          (where.deliveryItems && !delivered) ||
          (where.productTypeKey?.not === null && !item.productTypeKey) ||
          (where.productTypeKey?.in && !where.productTypeKey.in.includes(item.productTypeKey ?? ""))
        )
          return [];
        const amountMinor = index ? 0 : (order.allocatedAmountMinor ?? (paidOrderIds.has(order.id) ? 1 : 0));
        const payment = {
          id: "payment",
          amount: amountMinor,
          paymentDate: paymentDays.find((d) => d.orderId === order.id)?.paymentDate ?? civilDay(2026, 1, 1),
          allocations: [{ amountMinor, purchasedProductId: id }],
          storeId: order.storeId,
        };
        const delivery = deliveriesOfItem(item).find((d) => d.status === "DELIVERED");
        return [
          {
            id,
            batchId: order.id,
            storeId: order.storeId,
            store: resolveStore(order.storeId),
            cancelledAt: order.status === "CANCELLED" ? new Date() : null,
            purchaseDate: order.orderDate ?? civilDay(2026, 1, 1),
            createdAt: order.createdAt ?? new Date("2026-03-10T15:00:00Z"),
            unitPrice: item.unitPrice ?? null,
            productTypeKey: item.productTypeKey,
            lineTotal: index ? 0 : (order.totalCost ?? 1000),
            deliveryItems: delivered
              ? [
                  {
                    delivery: {
                      id: delivery?.id ?? "delivered",
                      receivedDate: delivery?.receivedDate,
                      storeId: order.storeId,
                      status: "DELIVERED",
                    },
                  },
                ]
              : [],

            paymentAllocations: amountMinor ? [{ amountMinor, purchasedProductId: id, payment }] : [],
          },
        ];
      });
    });
  }
  const progressRow: { current: FakeProgressRow | null } = { current: world.progress ?? null };
  const upserts: Array<Record<string, unknown>> = [];
  const createdUnlocks: Array<Record<string, unknown>> = [];
  const auditEntries: Array<Record<string, unknown>> = [];
  const voidUpdates: Array<Record<string, unknown>> = [];

  const db = {
    $executeRaw: vi.fn(),
    pointLedgerEntry: {
      findMany: vi.fn(async (args: AnyArgs) => {
        const onlyLive = (args.where as { voidedAt?: null })?.voidedAt === null;
        return ledger
          .filter((row) => (onlyLive ? !row.voidedAt : true))
          .map(({ voidedAt: _voidedAt, ...rest }) => rest);
      }),
      updateMany: vi.fn(async (args: AnyArgs) => {
        const affected = ledger.filter((row) => !row.voidedAt);
        for (const row of affected) {
          row.voidedAt = (args.data as { voidedAt: Date }).voidedAt;
        }
        voidUpdates.push(args.data as Record<string, unknown>);
        return { count: affected.length };
      }),
    },

    purchasedProduct: {
      findMany: vi.fn(async (args: AnyArgs) => {
        const rows = productRows(args);
        if (args.distinct?.includes("storeId")) return [...new Map(rows.map((row) => [row.storeId, row])).values()];
        if (args.distinct?.includes("productTypeKey"))
          return [...new Map(rows.map((row) => [row.productTypeKey, row])).values()];
        return rows;
      }),
      findFirst: vi.fn(async (args: AnyArgs) => productRows(args)[0] ?? null),
      count: vi.fn(async (args: AnyArgs) => productRows(args).length),
    },
    paymentAllocation: {
      findFirst: vi.fn(async () =>
        [...paidOrderIds].some((id) => {
          const row = orderById.get(id);
          return row && row.status !== "CANCELLED" && isStoreCreditEligible(row.storeId);
        })
          ? { id: "payment" }
          : null,
      ),
    },
    delivery: {
      findFirst: vi.fn(async (args: AnyArgs) => {
        const where = (args.where ?? {}) as { status?: DeliveryStatus };
        const match = deliveries.find(
          (delivery) =>
            (where.status ? (delivery.status ?? DeliveryStatus.IN_TRANSIT) === where.status : true) &&
            isStoreCreditEligible(delivery.storeId),
        );
        return match ? { id: match.id } : null;
      }),
      findMany: vi.fn(async (args: AnyArgs) => {
        const where = (args.where ?? {}) as { id?: { in?: string[] }; status?: DeliveryStatus };

        if (args.distinct?.includes("storeId")) {
          const matched = deliveries.filter((delivery) => matchesReceivedDelivery(delivery, where.status));
          return [...new Set(matched.map((delivery) => delivery.storeId))].map((storeId) => ({ storeId }));
        }

        return deliveries
          .filter((delivery) => inList(delivery.id, where.id))
          .map((delivery) => ({
            id: delivery.id,
            status: delivery.status ?? DeliveryStatus.IN_TRANSIT,
            store: resolveStore(delivery.storeId),
            purchasedProducts: delivery.orderIds.map((batchId) => ({ purchasedProduct: { batchId } })),
          }));
      }),
      count: vi.fn(async (args: AnyArgs) => {
        const where = (args.where ?? {}) as { status?: DeliveryStatus };
        return deliveries.filter((delivery) => matchesReceivedDelivery(delivery, where.status)).length;
      }),
    },

    store: {
      findMany: vi.fn(async (args: AnyArgs) => {
        const where = (args.where ?? {}) as { id?: { in?: string[] }; deliveries?: unknown };

        // `countries-3`: the countries of the stores something actually arrived from.
        if (args.distinct?.includes("countryCode")) {
          const matched = stores.filter(
            (store) =>
              isStoreCreditEligible(store.id) &&
              (where.deliveries
                ? deliveries.some(
                    (delivery) =>
                      delivery.storeId === store.id &&
                      (delivery.status ?? DeliveryStatus.IN_TRANSIT) === DeliveryStatus.DELIVERED,
                  )
                : true),
          );
          return [...new Set(matched.map((store) => store.countryCode ?? DEFAULT_COUNTRY_CODE))].map((countryCode) => ({
            countryCode,
          }));
        }

        return stores
          .filter((store) => inList(store.id, where.id))
          .map((store) => ({ id: store.id, ...resolveStore(store.id)! }));
      }),
      findFirst: vi.fn(async (args: AnyArgs) => {
        const where = (args.where ?? {}) as {
          createdByUserId?: string;
          status?: StoreStatus;
          visibility?: StoreVisibility;
          isPrivate?: boolean;
        };
        // The gate is read OFF THE QUERY, never assumed: a resolver that forgot to push `BR-12-07`
        // down would otherwise be handed eligibility for free by the fake and pass a test it fails.
        const match = stores.find((store) => {
          const resolved = resolveStore(store.id)!;
          if (
            where.createdByUserId !== undefined &&
            (store.createdByUserId ?? OTHER_USER_ID) !== where.createdByUserId
          ) {
            return false;
          }
          if (where.status !== undefined && resolved.status !== where.status) return false;
          if (where.visibility !== undefined && resolved.visibility !== where.visibility) return false;
          if (where.isPrivate !== undefined && resolved.isPrivate !== where.isPrivate) return false;
          return true;
        });
        return match ? { id: match.id } : null;
      }),
    },

    userProgress: {
      findUnique: vi.fn(async () => progressRow.current),
      upsert: vi.fn(async (args: AnyArgs) => {
        const update = args as unknown as { update: { highestRankIndex: number } };
        progressRow.current = { ...progressRow.current, highestRankIndex: update.update.highestRankIndex };
        upserts.push(update.update);
        return update.update;
      }),
    },

    medalUnlock: {
      findMany: vi.fn(async () => (world.unlockedMedalKeys ?? []).map((medalKey) => ({ medalKey }))),
      createManyAndReturn: vi.fn(async (args: AnyArgs) => {
        const rows = (args.data ?? []) as Array<Record<string, unknown>>;
        createdUnlocks.push(...rows);
        return rows;
      }),
    },

    storeReview: {
      findFirst: vi.fn(async () => {
        const match = creditableReviewedStoreIds()[0];
        return match ? { id: `review-${match}` } : null;
      }),
      count: vi.fn(async () => creditableReviewedStoreIds().length),
    },

    user: {
      findUnique: vi.fn(async (args: AnyArgs) => {
        const id = (args.where as { id?: string })?.id;
        return id === USER_ID ? { id: USER_ID, timezone: world.timezone ?? null } : null;
      }),
    },

    adminAuditLog: {
      create: vi.fn(async (args: AnyArgs) => {
        const row = args.data as Record<string, unknown>;
        auditEntries.push(row);
        return { id: "audit-1", createdAt: new Date(), ...row };
      }),
    },
  };

  return { db, ledger, upserts, createdUnlocks, auditEntries, voidUpdates };
}
