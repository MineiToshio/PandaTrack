import { allocateConvertedMinor } from "../src/lib/orders/productAllocation";
import { anonymous, type Source, type Projection, type Target } from "./productMigration";

type Scope = { userId: string; storeId: string; currencyCode: string };
function key(row: Scope): string {
  return JSON.stringify([row.userId, row.storeId, row.currencyCode]);
}

function empty() {
  return {
    products: 0,
    units: 0,
    payments: 0,
    allocations: 0,
    destinations: 0,
    deliveries: 0,
    links: 0,
    cost: 0,
    committed: 0,
    freight: 0,
    cash: 0,
    allocated: 0,
    netPaid: 0,
    openDebt: 0,
    unrecorded: 0,
    lost: 0,
    freeCredit: 0,
    ceiling: 0,
  };
}
type Totals = ReturnType<typeof empty>;
const fields = Object.keys(empty()) as (keyof Totals)[];

function ledger(source: Pick<Target, "payments" | "deliveries">) {
  const groups = new Map<string, Totals>();
  function group(row: Scope): Totals {
    const id = key(row);
    let totals = groups.get(id);
    if (!totals) {
      totals = empty();
      groups.set(id, totals);
    }
    return totals;
  }
  // Transfers and parcels are shared facts, including unallocated cash and empty parcels.
  for (const payment of source.payments) {
    const row = group(payment);
    row.payments++;
    row.cash += payment.amount;
  }
  for (const delivery of source.deliveries) {
    const row = group(delivery);
    row.deliveries++;
    row.freight += delivery.cost;
  }
  return { group, groups };
}

function summarize(groups: Map<string, Totals>, legacy = false): Record<string, Totals> {
  const currencies: Record<string, Totals> = {};
  for (const [id, row] of groups) {
    row.netPaid = row.cash - row.lost;
    if (legacy) row.freeCredit = row.cash - row.allocated;
    row.ceiling = row.committed - row.netPaid;
    const currency = JSON.parse(id)[2] as string;
    const total = (currencies[currency] ??= empty());
    for (const field of fields) total[field] += row[field];
  }
  return currencies;
}

export function sameFields<T extends object>(expected: T, actual: T): boolean {
  return (Object.keys(expected) as (keyof T)[]).every(
    (field) => JSON.stringify(expected[field]) === JSON.stringify(actual[field]),
  );
}

export function census(source: Source, expected: Projection, actual: Target) {
  const old = ledger(source);
  const current = ledger(actual);
  const differences = actual.orphans.map((a) => "Missing destination " + anonymous(a.id));
  for (const payment of actual.payments) {
    current.group(payment).freeCredit += actual.remainders.get(payment.id) ?? 0;
  }
  function compare<T extends object>(label: string, before: T[], after: T[], identify: (row: T) => string): void {
    const pending = new Map(before.map((row) => [identify(row), row]));
    for (const row of after) {
      const id = identify(row);
      const match = pending.get(id);
      if (!match || !sameFields(match, row)) differences.push(label + " " + anonymous(id));
      pending.delete(id);
    }
    for (const id of pending.keys()) differences.push("Missing " + label + " " + anonymous(id));
  }
  compare(
    "cash",
    source.payments.map(({ id, userId, storeId, currencyCode, amount, paymentDate, settledByDeliveryId }) => ({
      id,
      userId,
      storeId,
      currencyCode,
      amount,
      paymentDate,
      settledByDeliveryId,
    })),
    actual.payments,
    (p) => p.id,
  );
  compare(
    "freight",
    source.deliveries.map(({ id, userId, storeId, currencyCode, cost, deliveryDate, status }) => ({
      id,
      userId,
      storeId,
      currencyCode,
      cost,
      deliveryDate,
      status,
    })),
    actual.deliveries,
    (d) => d.id,
  );
  compare("product", expected.products, actual.products, (p) => p.id);
  compare("direct", expected.direct, actual.direct, (a) => a.id);
  compare("split", expected.splits, actual.splits, (a) => JSON.stringify([a.allocationId, a.purchasedProductId]));
  compare("link", expected.links, actual.links, (l) => JSON.stringify([l.deliveryId, l.purchasedProductId]));

  const expectedById = new Map(expected.products.map((p) => [p.id, p]));
  for (const order of source.orders) {
    const row = old.group(order);
    row.products += order.items.length;
    row.units += order.items.reduce((sum, item) => sum + item.quantity, 0);
    row.cost += order.totalCost;
    row.allocations += order.paymentAllocations.length;
    row.allocated += order.allocatedAmountMinor;
    if (order.status === "CANCELLED") row.lost += order.allocatedAmountMinor;
    else {
      row.committed += order.totalCost;
      const balance = order.totalCost - order.allocatedAmountMinor;
      if (order.status === "COMPLETED") row.unrecorded += balance;
      else row.openDebt += balance;
    }
  }
  for (const part of [...expected.direct, ...expected.splits]) {
    const product = expectedById.get(part.purchasedProductId!);
    if (product) old.group(product).destinations++;
  }
  const deliveries = new Map(actual.deliveries.map((d) => [d.id, d]));
  for (const delivery of source.deliveries) old.group(delivery).links += delivery.orderItems.length;
  const received = new Set<string>();
  for (const link of actual.links) {
    const delivery = deliveries.get(link.deliveryId);
    if (!delivery) continue;
    current.group(delivery).links++;
    if (delivery.status === "DELIVERED") received.add(link.purchasedProductId);
  }

  const products = new Map(actual.products.map((p) => [p.id, p]));
  const paid = new Map<string, number>();
  const allocated = new Map<string, number>();
  const monthly = new Map<string, Map<string, number>>();
  const monthByPayment = new Map(source.payments.map((p) => [p.id, p.paymentDate.toISOString().slice(0, 7)]));
  const sources = new Map(source.orders.flatMap((order) => order.paymentAllocations.map((a) => [a.id, a] as const)));
  const direct = actual.direct.map((a) => ({ ...a, allocationId: a.id }));
  for (const part of [...direct, ...actual.splits]) {
    const product = products.get(part.purchasedProductId!);
    if (!product) continue;
    const row = current.group(product);
    row.allocated += part.amountMinor;
    row.destinations++;
    if (!allocated.has(part.allocationId)) row.allocations++;
    allocated.set(part.allocationId, (allocated.get(part.allocationId) ?? 0) + part.amountMinor);
    const origin = sources.get(part.allocationId);
    if (!origin || origin.orderId !== product.batchId || (origin.orderItemId && origin.orderItemId !== product.id)) {
      differences.push("Wrong destination " + anonymous(part.allocationId));
    } else {
      const period = JSON.stringify([product.batchId, monthByPayment.get(origin.paymentId)]);
      const amounts = monthly.get(period) ?? new Map<string, number>();
      amounts.set(product.id, (amounts.get(product.id) ?? 0) + part.amountMinor);
      monthly.set(period, amounts);
    }
    paid.set(product.id, (paid.get(product.id) ?? 0) + part.amountMinor);
  }
  for (const product of products.values()) {
    const row = current.group(product);
    row.products++;
    row.units += product.quantity;
    row.cost += product.lineTotal;
    const amount = paid.get(product.id) ?? 0;
    if (amount > product.lineTotal) differences.push("Excess " + anonymous(product.id));
    if (product.cancelledAt) {
      if (product.cancellationDisposition === "LOST") row.lost += amount;
    } else {
      row.committed += product.lineTotal;
      if (received.has(product.id)) row.unrecorded += product.lineTotal - amount;
      else row.openDebt += product.lineTotal - amount;
    }
  }
  let fxPeriods = 0;
  for (const order of source.orders) {
    const periods = new Map<string, number>();
    for (const a of order.paymentAllocations) {
      if (allocated.get(a.id) !== a.amountMinor) differences.push("Allocation amount " + anonymous(a.id));
      const period = JSON.stringify([order.id, monthByPayment.get(a.paymentId)]);
      periods.set(period, (periods.get(period) ?? 0) + a.amountMinor);
    }
    if (!order.exchangeRate || !order.exchangeRateBaseCode || order.status === "CANCELLED") continue;
    for (const [period, amount] of periods) {
      const parts = order.items.map((i) => monthly.get(period)?.get(i.id) ?? 0);
      const rate = Number(order.exchangeRate);
      const converted = allocateConvertedMinor(parts, rate).reduce((sum, n) => sum + n, 0);
      if (converted !== Math.round(amount * rate)) differences.push("Period FX " + anonymous(period));
      fxPeriods++;
    }
  }
  const before = summarize(old.groups, true);
  const appBalances = new Map(actual.debts.map((debt) => [key(debt), debt]));
  const balanceKeys = new Set([...current.groups.keys(), ...appBalances.keys()]);
  for (const id of balanceKeys) {
    const debt = appBalances.get(id);
    const row = current.groups.get(id);
    if (
      !row ||
      !debt ||
      debt.unassignedMinor !== row.freeCredit ||
      debt.openOrderDebtMinor !== row.openDebt ||
      debt.unrecordedPaymentsMinor !== row.unrecorded ||
      debt.paidMinor !== row.cash - row.lost ||
      debt.debtMinor !== row.committed - row.cash + row.lost
    )
      differences.push("Application balance " + anonymous(id));
  }
  const after = summarize(current.groups);
  const keys = new Set([...old.groups.keys(), ...current.groups.keys()]);
  for (const id of keys) {
    const a = old.groups.get(id);
    const b = current.groups.get(id);
    for (const field of fields) {
      if (a?.[field] !== b?.[field])
        differences.push(anonymous(id) + " " + field + " " + a?.[field] + " -> " + b?.[field]);
    }
  }
  return {
    groups: keys.size,
    fxPeriods,
    before,
    after,
    differenceCount: differences.length,
    differences: differences.slice(0, 20),
  };
}
