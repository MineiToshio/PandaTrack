import dotenv from "dotenv";
import { z } from "zod";
import { createHash } from "node:crypto";
import type {
  Prisma,
  PurchasedProduct,
  PaymentAllocationSplit,
  DeliveryPurchasedProduct,
} from "../generated/prisma/client";
import { isUtcMidnight } from "../src/lib/domainDate";
import { allocateProducts } from "../src/lib/orders/productAllocation";
import { isZeroDecimalCurrency, MINOR_UNITS_PER_MAJOR } from "../src/lib/currency";
import { stripInternalNoteMarkers } from "../src/lib/strings/stripInternalNoteMarkers";

export type Tx = Prisma.TransactionClient;
const transactionOptions = { isolationLevel: "Serializable", timeout: 120_000 } as const;

export function anonymous(id: string): string {
  return createHash("sha256").update(id).digest("hex").slice(0, 12);
}

export class MigrationError extends Error {}

type MigrationCommand = "backfill" | "census";
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const migrationFlags = z.array(z.enum(["--apply", "--allow-production"]));

function loadMigrationEnvironment(): NodeJS.ProcessEnv {
  // A saved .env must never confirm its own destination.
  const confirmation = process.env.CONFIRM_PRODUCTION_DB_HOST;
  dotenv.config({ quiet: true });
  if (confirmation === undefined) delete process.env.CONFIRM_PRODUCTION_DB_HOST;
  return process.env;
}

export function migrationOptions(
  command: MigrationCommand,
  args: string[],
  env: Record<string, string | undefined> = loadMigrationEnvironment(),
): { apply: boolean } {
  const flags = migrationFlags.safeParse(args);
  if (!flags.success || new Set(args).size !== args.length || (command === "census" && args.includes("--apply")))
    throw new MigrationError("Unknown or duplicate migration option");

  const url = URL.parse(env.DATABASE_URL ?? "");
  if (
    !url?.hostname ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.searchParams.has("host") ||
    url.hostname.includes("%")
  )
    throw new MigrationError("Invalid DATABASE_URL or ambiguous database host");

  const hostname = url.hostname.toLowerCase();
  const production = env.NODE_ENV === "production" || env.VERCEL_ENV === "production";
  if (flags.data.includes("--allow-production")) {
    if (hostname !== env.CONFIRM_PRODUCTION_DB_HOST?.toLowerCase())
      throw new MigrationError("Confirm the DATABASE_URL hostname with CONFIRM_PRODUCTION_DB_HOST");
  } else if (production || !LOOPBACK_HOSTS.has(hostname)) {
    throw new MigrationError("Production and non-loopback databases require --allow-production");
  }
  return { apply: flags.data.includes("--apply") };
}

export async function runMigration<T>(
  command: MigrationCommand,
  work: (tx: Tx, apply: boolean) => Promise<T>,
): Promise<T> {
  const { apply } = migrationOptions(command, process.argv.slice(2));
  // The singleton captures DATABASE_URL on import. Load it only after validating the resolved environment.
  const { prisma } = await import("../src/lib/prisma");
  try {
    return await prisma.$transaction((tx) => work(tx, apply), transactionOptions);
  } finally {
    await prisma.$disconnect();
  }
}

function requireSource(valid: boolean, reason: string, id: string): asserts valid {
  if (!valid) throw new MigrationError(reason + " " + anonymous(id));
}

export async function readSource(tx: Tx) {
  const orders = await tx.order.findMany({
    orderBy: { id: "asc" },
    include: {
      items: { orderBy: { position: "asc" } },
      history: {
        where: { eventType: "ORDER_CANCELLED" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { createdAt: true, userId: true },
      },
      paymentAllocations: {
        orderBy: [{ payment: { paymentDate: "asc" } }, { createdAt: "asc" }, { id: "asc" }],
      },
    },
  });
  const payments = await tx.storePayment.findMany();
  const deliveries = await tx.delivery.findMany({ include: { orderItems: true } });
  const legacy = await tx.orderPayment.findMany();
  const adjustments = await tx.storeAccountAdjustment.count();
  return { orders, payments, deliveries, legacy, adjustments };
}

export type Source = Awaited<ReturnType<typeof readSource>>;

export async function readProjection(tx: Tx) {
  const products = await tx.purchasedProduct.findMany();
  const direct = await tx.paymentAllocation.findMany({
    where: { purchasedProductId: { not: null } },
    select: { id: true, purchasedProductId: true, amountMinor: true },
  });
  const splits = await tx.paymentAllocationSplit.findMany();
  const links = await tx.deliveryPurchasedProduct.findMany();
  return { products, direct, splits, links };
}

export type Projection = Awaited<ReturnType<typeof readProjection>>;

export async function readTarget(tx: Tx) {
  // These readers also import the Prisma singleton.
  const { readDashboardDeliveries } = await import("../src/lib/data/dashboard/dashboardQueries");
  const { readStoreCash, getStorePaymentRemainders, getStoreDebtByCurrency } =
    await import("../src/lib/data/orders/storePaymentQueries");
  const projection = await readProjection(tx);
  // Include collectors with only unattached cash or empty parcels.
  const users = await tx.user.findMany({
    select: { id: true },
    where: { OR: [{ storePayments: { some: {} } }, { deliveries: { some: {} } }, { purchasedProducts: { some: {} } }] },
  });
  const payments = [];
  const deliveries = [];
  const remainders = new Map<string, number>();
  const debts = [];
  for (const { id: userId } of users) {
    payments.push(...(await readStoreCash(tx, userId)));
    deliveries.push(...(await readDashboardDeliveries(tx, userId)));
    for (const entry of await getStorePaymentRemainders(tx, userId))
      remainders.set(entry.paymentId, entry.remainderMinor);
    for (const debt of await getStoreDebtByCurrency(userId, undefined, tx)) debts.push({ ...debt, userId });
  }
  const orphans = await tx.paymentAllocation.findMany({
    where: { purchasedProductId: null, splits: { none: {} } },
    select: { id: true },
  });
  return { ...projection, payments, deliveries, remainders, debts, orphans };
}
export type Target = Awaited<ReturnType<typeof readTarget>>;

type Scope = { userId: string; storeId: string };
function sameOwnerAndStore(a: Scope, b: Scope): boolean {
  return a.userId === b.userId && a.storeId === b.storeId;
}

function probableImport(createdAt: Date): boolean {
  const day = createdAt.toISOString().slice(0, 10);
  return day >= "2026-07-19" && day <= "2026-07-21";
}

export function project(source: Source) {
  if (source.adjustments) throw new MigrationError("Unmapped account adjustments");
  const products: PurchasedProduct[] = [];
  const splits: PaymentAllocationSplit[] = [];
  const direct: Target["direct"] = [];
  const links: DeliveryPurchasedProduct[] = [];
  const payments = new Map(source.payments.map((p) => [p.id, p]));
  const available = new Map(source.payments.map((p) => [p.id, p.amount]));
  const parcels = new Map(source.deliveries.map((d) => [d.id, d]));
  const manualMarks = [];
  const pendingMissingPrices = [];
  const mixedPrices = [];
  const commonOutsideImport = [];
  const earlyWindows = [];
  for (const payment of payments.values()) {
    requireSource(
      isUtcMidnight(payment.paymentDate) &&
        payment.amount > 0 &&
        (!isZeroDecimalCurrency(payment.currencyCode) || payment.amount % MINOR_UNITS_PER_MAJOR === 0),
      "Invalid payment",
      payment.id,
    );
  }
  for (const legacy of source.legacy) {
    const mirror = payments.get("mig_" + legacy.id);
    requireSource(
      mirror?.amount === legacy.amount &&
        mirror.migratedFromOrderId === legacy.orderId &&
        mirror.userId === legacy.userId,
      "Unmatched legacy payment",
      legacy.id,
    );
  }

  for (const order of source.orders) {
    const { id, userId, storeId, items, currencyCode, paymentAllocations: allocations } = order;
    const cancelled = order.status === "CANCELLED";
    const event = order.history[0];
    requireSource(!cancelled || event?.userId === userId, "Missing cancellation event", id);
    requireSource(
      [order.orderDate, order.expectedDeliveryFrom, order.expectedDeliveryTo].every((d) => !d || isUtcMidnight(d)) &&
        !(
          order.expectedDeliveryFrom &&
          order.expectedDeliveryTo &&
          order.expectedDeliveryFrom > order.expectedDeliveryTo
        ),
      "Invalid dates",
      id,
    );
    if (order.expectedDeliveryTo && order.expectedDeliveryTo < order.orderDate) earlyWindows.push(anonymous(id));
    requireSource(
      allocations.reduce((sum, a) => sum + a.amountMinor, 0) === order.allocatedAmountMinor,
      "Stale allocation total",
      id,
    );
    const common = new Set<string>();
    for (const a of allocations) {
      const payment = payments.get(a.paymentId);
      requireSource(
        !!payment &&
          sameOwnerAndStore(order, payment) &&
          a.userId === userId &&
          !a.settlesTarget &&
          payment.currencyCode === currencyCode &&
          payment.paymentDate >= order.orderDate,
        "Invalid payment target",
        a.id,
      );
      const balance = (available.get(a.paymentId) ?? 0) - a.amountMinor;
      requireSource(balance >= 0, "Payment overallocated", a.id);
      available.set(a.paymentId, balance);
      if (a.orderItemId === null) {
        common.add(a.id);
      } else direct.push({ id: a.id, purchasedProductId: a.orderItemId, amountMinor: a.amountMinor });
    }
    let result;
    try {
      const scoped = allocations.map((a) => {
        const origin = payments.get(a.paymentId)?.settledByDeliveryId ?? a.consumedByDeliveryId;
        if (!origin) return a;
        const parcel = parcels.get(origin);
        if (
          !parcel ||
          !sameOwnerAndStore(parcel, order) ||
          (payments.get(a.paymentId)?.settledByDeliveryId && parcel.status !== "DELIVERED")
        )
          throw new Error("Invalid settlement delivery");
        const eligibleIds = new Set(parcel.orderItems.map((link) => link.orderItemId));
        if (a.orderItemId && !eligibleIds.has(a.orderItemId)) throw new Error("Foreign settlement destination");
        return { ...a, eligibleIds };
      });
      result = allocateProducts(order.totalCost, currencyCode, items, scoped);
    } catch (error) {
      throw new MigrationError(
        "Cannot allocate " + anonymous(id) + " " + (error instanceof Error ? error.message : ""),
      );
    }
    const { totals, destinations } = result;
    splits.push(...destinations.filter((row) => common.has(row.allocationId)));
    if (!probableImport(order.createdAt)) {
      for (const a of allocations) {
        if (!common.has(a.id)) continue;
        commonOutsideImport.push({
          batchId: anonymous(id),
          allocationId: anonymous(a.id),
          paymentId: anonymous(a.paymentId),
          amountMinor: a.amountMinor,
          currencyCode,
          destinations: destinations
            .filter((row) => row.allocationId === a.id)
            .map((row) => ({ productId: anonymous(row.purchasedProductId), amountMinor: row.amountMinor })),
        });
      }
    }
    const missing = items.filter((item) => item.unitPrice === null).length;
    if ((missing > 0 && missing < items.length) || totals.includes(0)) {
      mixedPrices.push({
        batchId: anonymous(id),
        currencyCode,
        totalMinor: order.totalCost,
        lines: items.map((item, i) => ({ id: anonymous(item.id), unitPrice: item.unitPrice, lineTotal: totals[i] })),
      });
    }
    for (const [index, item] of items.entries()) {
      requireSource(item.userId === userId, "Owner mismatch", item.id);
      if (item.paidDeclaredAt) {
        requireSource(order.status === "COMPLETED", "Manual payment mark requires a completed order", item.id);
        requireSource(
          items.every((line) => line.deliveryState === "DELIVERED"),
          "Manual payment mark requires every item delivered",
          item.id,
        );
        requireSource(
          order.allocatedAmountMinor === order.totalCost,
          "Manual payment mark requires zero balance",
          item.id,
        );
        manualMarks.push({
          batchId: anonymous(id),
          productId: anonymous(item.id),
          paidDeclaredAt: item.paidDeclaredAt.toISOString(),
        });
      }
      if (!cancelled && item.deliveryState !== "DELIVERED" && item.unitPrice === null) {
        pendingMissingPrices.push({
          batchId: anonymous(id),
          productId: anonymous(item.id),
          currencyCode,
          unitPrice: null,
          lineTotal: totals[index],
          totalMinor: order.totalCost,
          isEstimated: true,
        });
      }
      products.push({
        id: item.id,
        userId,
        storeId,
        batchId: id,
        position: item.position,
        name: item.name,
        quantity: item.quantity,
        productTypeKey: item.productTypeKey,
        purchaseDate: order.orderDate,
        expectedDeliveryFrom: order.expectedDeliveryFrom,
        expectedDeliveryTo: order.expectedDeliveryTo,
        // Importer and image-intake markers are provenance, not collector text: they never reach the product.
        note: stripInternalNoteMarkers(order.note),
        currencyCode,
        exchangeRate: order.exchangeRate,
        exchangeRateBaseCode: order.exchangeRateBaseCode,
        lineTotal: totals[index],
        unitPrice: item.unitPrice,
        isEstimated:
          item.unitPrice === null ||
          item.unitPrice * item.quantity !== totals[index] ||
          (common.size > 0 && items.length > 1),
        readyAtStore: item.deliveryState === "ARRIVED_AT_STORE",
        cancelledAt: cancelled ? event.createdAt : null,
        cancellationReason: order.cancellationReason,
        cancellationDisposition: cancelled && order.allocatedAmountMinor > 0 ? "LOST" : null,
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
      });
    }
  }
  for (const payment of payments.values()) {
    if (payment.settledByDeliveryId)
      requireSource(available.get(payment.id) === 0, "Unassigned settlement", payment.id);
  }
  const byId = new Map(products.map((product) => [product.id, product]));
  const live = new Map<string, string>();
  for (const delivery of source.deliveries) {
    requireSource(
      isUtcMidnight(delivery.deliveryDate) &&
        (!delivery.receivedDate ||
          (isUtcMidnight(delivery.receivedDate) && delivery.receivedDate >= delivery.deliveryDate)) &&
        (delivery.status !== "DELIVERED" || !!delivery.receivedDate),
      "Invalid delivery date",
      delivery.id,
    );
    for (const link of delivery.orderItems) {
      const product = byId.get(link.orderItemId);
      requireSource(
        !!product && sameOwnerAndStore(product, delivery) && delivery.deliveryDate >= product.purchaseDate,
        "Invalid delivery target",
        link.orderItemId,
      );
      if (delivery.status !== "CANCELLED") {
        requireSource(!product.cancelledAt && !live.has(product.id), "Conflicting delivery", product.id);
        live.set(product.id, delivery.status);
      }
      links.push({ deliveryId: delivery.id, purchasedProductId: product.id, createdAt: link.createdAt });
    }
  }
  for (const order of source.orders) {
    for (const item of order.items) {
      const expected = item.deliveryState === "ARRIVED_AT_STORE" ? "NONE" : item.deliveryState;
      requireSource((live.get(item.id) ?? "NONE") === expected, "Delivery state differs", item.id);
    }
  }
  return {
    products,
    splits,
    direct,
    links,
    review: { manualMarks, pendingMissingPrices, mixedPrices, commonOutsideImport, earlyWindows },
  };
}

export function reportFailure(error: unknown): void {
  console.error(
    error instanceof MigrationError
      ? error.message
      : "Migration failed " +
          (error && typeof error === "object" && "code" in error ? String(error.code) : "unexpected error"),
  );
  process.exitCode = 1;
}
