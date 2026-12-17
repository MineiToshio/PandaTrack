import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import type { Prisma } from "../../../../../generated/prisma/client";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { readProducts } from "../productQueries";
import { getStoreDebtByCurrency, readStoreCash, summarizeDebt } from "../storePaymentQueries";

/**
 * The debt figures come from a slim read (`readDebtProducts`) instead of the full product graph. Both
 * paths run here against the same in-memory ledger, served through a fake client that honors each
 * query's `where` and `select`, so a field the slim select forgets surfaces as a different figure.
 * The reference is the previous implementation verbatim: `readProducts` + `readStoreCash` + `summarizeDebt`.
 */

const day = new Date("2026-06-01T00:00:00Z");
const USER = "u";

type Product = {
  id: string;
  userId: string;
  storeId: string;
  batchId: string;
  position: number;
  currencyCode: string;
  lineTotal: number;
  unitPrice: number | null;
  isEstimated: boolean;
  exchangeRate: string | null;
  exchangeRateBaseCode: string | null;
  cancelledAt: Date | null;
  purchaseDate: Date;
  readyAtStore: boolean;
};
type Payment = {
  id: string;
  userId: string;
  storeId: string;
  currencyCode: string;
  amount: number;
  paymentDate: Date;
  settledByDeliveryId: string | null;
  migratedFromOrderId: string | null;
};
type Allocation = {
  id: string;
  userId: string;
  paymentId: string;
  purchasedProductId: string | null;
  amountMinor: number;
  consumedByDeliveryId: string | null;
  splits: { purchasedProductId: string; amountMinor: number }[];
};
type Delivery = { id: string; userId: string; storeId: string; status: string };

class Ledger {
  products: Product[] = [];
  payments: Payment[] = [];
  allocations: Allocation[] = [];
  deliveries: Delivery[] = [];
  links: { deliveryId: string; purchasedProductId: string }[] = [];
  private seq = 0;
  private next(prefix: string) {
    return `${prefix}${++this.seq}`;
  }

  product(overrides: Partial<Product> = {}): Product {
    const id = this.next("p");
    const p: Product = {
      id,
      userId: USER,
      storeId: "s1",
      batchId: id,
      position: 1,
      currencyCode: "PEN",
      lineTotal: 1000,
      unitPrice: 1000,
      isEstimated: false,
      exchangeRate: null,
      exchangeRateBaseCode: null,
      cancelledAt: null,
      purchaseDate: day,
      readyAtStore: false,
      ...overrides,
    };
    this.products.push(p);
    return p;
  }

  /** A transfer with explicit per-product lines; whatever the lines leave over stays unassigned. */
  pay(amount: number, lines: [Product, number][], overrides: Partial<Payment> = {}): Payment {
    const payment = this.payment(amount, lines[0]?.[0], overrides);
    for (const [p, amountMinor] of lines)
      this.allocations.push({
        id: this.next("a"),
        userId: USER,
        paymentId: payment.id,
        purchasedProductId: p.id,
        amountMinor,
        consumedByDeliveryId: null,
        splits: [],
      });
    return payment;
  }

  /** A transfer whose one allocation is shared across products through splits. */
  paySplit(amount: number, splits: [Product, number][], overrides: Partial<Payment> = {}): Payment {
    const payment = this.payment(amount, splits[0][0], overrides);
    this.allocations.push({
      id: this.next("a"),
      userId: USER,
      paymentId: payment.id,
      purchasedProductId: null,
      amountMinor: splits.reduce((sum, [, amountMinor]) => sum + amountMinor, 0),
      consumedByDeliveryId: null,
      splits: splits.map(([p, amountMinor]) => ({ purchasedProductId: p.id, amountMinor })),
    });
    return payment;
  }

  deliver(products: Product[], status = "DELIVERED"): void {
    const delivery = { id: this.next("d"), userId: USER, storeId: products[0].storeId, status };
    this.deliveries.push(delivery);
    for (const p of products) this.links.push({ deliveryId: delivery.id, purchasedProductId: p.id });
  }

  private payment(amount: number, like: Product | undefined, overrides: Partial<Payment>): Payment {
    const payment: Payment = {
      id: this.next("pay"),
      userId: USER,
      storeId: like?.storeId ?? "s1",
      currencyCode: like?.currencyCode ?? "PEN",
      amount,
      paymentDate: day,
      settledByDeliveryId: null,
      migratedFromOrderId: null,
      ...overrides,
    };
    this.payments.push(payment);
    return payment;
  }

  /** Every relation `productInclude` names, fully populated; the fake narrows it to each `select`. */
  private graph(p: Product) {
    const allocationNode = (a: Allocation) => {
      const payment = this.payments.find((row) => row.id === a.paymentId)!;
      return {
        ...a,
        payment: {
          ...payment,
          allocations: this.allocations
            .filter((line) => line.paymentId === payment.id)
            .map((line) => ({
              purchasedProductId: line.purchasedProductId,
              amountMinor: line.amountMinor,
              splits: line.splits.map((s) => ({ purchasedProductId: s.purchasedProductId })),
            })),
        },
      };
    };
    return {
      ...p,
      store: { id: p.storeId, slug: p.storeId, name: p.storeId },
      paymentAllocations: this.allocations.filter((a) => a.purchasedProductId === p.id).map(allocationNode),
      allocationSplits: this.allocations.flatMap((a) =>
        a.splits
          .filter((s) => s.purchasedProductId === p.id)
          .map((s) => ({ amountMinor: s.amountMinor, allocation: allocationNode(a) })),
      ),
      deliveryItems: this.links
        .filter((link) => link.purchasedProductId === p.id)
        .map((link) => ({ delivery: this.deliveries.find((d) => d.id === link.deliveryId)! }))
        .filter(({ delivery }) => delivery.status !== "CANCELLED"),
    };
  }

  /** A Prisma-shaped client over this ledger, covering exactly the calls the two debt paths make. */
  client(): Prisma.TransactionClient {
    const scoped = <T extends { userId: string; storeId: string }>(
      row: T,
      where: { userId?: string; storeId?: string; currencyCode?: string },
    ) =>
      (where.userId === undefined || row.userId === where.userId) &&
      (where.storeId === undefined || row.storeId === where.storeId) &&
      (where.currencyCode === undefined || (row as { currencyCode?: string }).currencyCode === where.currencyCode);
    const fake = {
      purchasedProduct: {
        findMany: async (args: { where: Record<string, string>; select?: Selection; include?: unknown }) => {
          const known = new Set(["userId", "storeId"]);
          if (Object.keys(args.where).some((key) => !known.has(key)))
            throw new Error("Unexpected product filter: " + JSON.stringify(args.where));
          const rows = this.products
            .filter((p) => scoped(p, args.where))
            .sort(
              (a, b) =>
                a.purchaseDate.getTime() - b.purchaseDate.getTime() ||
                a.batchId.localeCompare(b.batchId) ||
                a.position - b.position,
            )
            .map((p) => this.graph(p));
          return args.select ? rows.map((row) => pick(row, args.select!)) : rows;
        },
      },
      storePayment: {
        findMany: async (args: { where: Record<string, string>; select: Selection }) =>
          this.payments.filter((p) => scoped(p, args.where)).map((p) => pick(p, args.select)),
      },
      paymentAllocation: {
        groupBy: async (args: { by: string[]; where: { payment: Record<string, string> } }) => {
          expect(args.by).toEqual(["paymentId"]);
          const sums = new Map<string, number>();
          for (const a of this.allocations) {
            const payment = this.payments.find((p) => p.id === a.paymentId)!;
            if (!scoped(payment, args.where.payment)) continue;
            sums.set(a.paymentId, (sums.get(a.paymentId) ?? 0) + a.amountMinor);
          }
          return [...sums].map(([paymentId, amountMinor]) => ({ paymentId, _sum: { amountMinor } }));
        },
      },
    };
    return fake as unknown as Prisma.TransactionClient;
  }
}

type Selection = { [key: string]: true | { select?: Selection; where?: unknown } };

function pick(value: unknown, selection: Selection): unknown {
  if (Array.isArray(value)) return value.map((item) => pick(item, selection));
  const source = value as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [key, spec] of Object.entries(selection)) {
    if (!(key in source)) throw new Error(`Fake ledger has no field ${key}`);
    out[key] = spec === true ? source[key] : spec.select ? pick(source[key], spec.select) : source[key];
  }
  return out;
}

async function previousImplementation(tx: Prisma.TransactionClient, storeId?: string) {
  const [products, payments] = await Promise.all([
    readProducts(USER, { storeId }, tx),
    readStoreCash(tx, USER, storeId),
  ]);
  return summarizeDebt(products, payments);
}

async function outcome(fn: () => Promise<unknown>) {
  try {
    return { value: await fn() };
  } catch (error) {
    return { error: (error as Error).message };
  }
}

/** Both paths, whole account and every store scope: same rows, same order, same refusals. */
async function expectSameDebt(ledger: Ledger) {
  const tx = ledger.client();
  const scopes = [undefined, ...new Set([...ledger.products, ...ledger.payments].map((row) => row.storeId))];
  for (const storeId of scopes) {
    const before = await outcome(() => previousImplementation(tx, storeId));
    const after = await outcome(() => getStoreDebtByCurrency(USER, storeId, tx));
    expect(after).toEqual(before);
  }
  return outcome(() => getStoreDebtByCurrency(USER, undefined, tx));
}

function scenarios(): [string, (l: Ledger) => void][] {
  return [
    ["partial advance", (l) => void l.pay(320, [[l.product(), 320]])],
    ["full payment", (l) => void l.pay(1000, [[l.product(), 1000]])],
    [
      "shared store payment split across products",
      (l) =>
        void l.paySplit(700, [
          [l.product({ batchId: "b", position: 1, lineTotal: 400 }), 280],
          [l.product({ batchId: "b", position: 2, lineTotal: 600 }), 420],
        ]),
    ],
    [
      "explicit allocation of one transfer to two products, with money left unassigned",
      (l) =>
        void l.pay(900, [
          [l.product(), 500],
          [l.product({ lineTotal: 300 }), 300],
        ]),
    ],
    ["cancelled with the payment kept (lost money)", (l) => void l.pay(400, [[l.product({ cancelledAt: day }), 400]])],
    [
      "cancelled with the payment removed (credit back with the store)",
      (l) => {
        l.product({ cancelledAt: day });
        l.pay(400, []);
      },
    ],
    [
      "FX pair on products and payments",
      (l) =>
        void l.pay(5000, [
          [
            l.product({ currencyCode: "USD", lineTotal: 8000, exchangeRate: "3.75", exchangeRateBaseCode: "PEN" }),
            5000,
          ],
        ]),
    ],
    [
      "zero-decimal currencies (CLP and JPY)",
      (l) => {
        l.pay(500_000, [[l.product({ currencyCode: "CLP", lineTotal: 1_200_000, unitPrice: 1_200_000 }), 500_000]]);
        l.paySplit(300_000, [[l.product({ currencyCode: "JPY", storeId: "s2", lineTotal: 900_000 }), 300_000]]);
      },
    ],
    [
      "received with a balance (unrecorded payments)",
      (l) => {
        const p = l.product();
        l.pay(300, [[p, 300]]);
        l.deliver([p]);
      },
    ],
    [
      "in transit and ready at the store stay open",
      (l) => {
        const moving = l.product();
        l.deliver([moving], "IN_TRANSIT");
        l.product({ readyAtStore: true });
        l.deliver([l.product()], "CANCELLED");
      },
    ],
    [
      "estimated products",
      (l) => void l.paySplit(200, [[l.product({ unitPrice: null, isEstimated: true, lineTotal: 500 }), 200]]),
    ],
    [
      "several stores and currencies, payment rows first in row order",
      (l) => {
        l.pay(100, [], { storeId: "s3", currencyCode: "USD" });
        l.pay(250, [[l.product({ storeId: "s2" }), 250]]);
        l.pay(50, [[l.product({ storeId: "s2", currencyCode: "USD", lineTotal: 90 }), 50]]);
        l.product({ storeId: "s1" });
      },
    ],
  ];
}

function corruptions(): [string, (l: Ledger) => void][] {
  return [
    [
      "a transfer assigned beyond its amount",
      (l) =>
        void l.pay(100, [
          [l.product(), 100],
          [l.product(), 50],
        ]),
    ],
    ["a line paid from another store's transfer", (l) => void l.pay(100, [[l.product(), 100]], { storeId: "s9" })],
    [
      "a split whose parts do not add up to the allocation",
      (l) => {
        l.paySplit(300, [[l.product(), 300]]);
        l.allocations[0].amountMinor = 200;
      },
    ],
    [
      "a split hanging from an allocation that also names a product",
      (l) => {
        const p = l.product();
        l.paySplit(300, [[p, 300]]);
        l.allocations[0].purchasedProductId = p.id;
      },
    ],
    ["a product paid above its price", (l) => void l.pay(1500, [[l.product(), 1500]])],
    [
      "a product in two live deliveries",
      (l) => {
        const p = l.product();
        l.deliver([p]);
        l.deliver([p], "IN_TRANSIT");
      },
    ],
    ["a cancelled product still in a delivery", (l) => l.deliver([l.product({ cancelledAt: day })])],
    [
      "a fractional zero-decimal amount",
      (l) => void l.pay(150, [[l.product({ currencyCode: "JPY", lineTotal: 1000 }), 150]]),
    ],
    ["a zero-amount line", (l) => void l.pay(100, [[l.product(), 0]])],
    [
      "a line owned by another user",
      (l) => {
        l.pay(100, [[l.product(), 100]]);
        l.allocations[0].userId = "intruder";
      },
    ],
    ["a product cost that is not a whole step", (l) => void l.product({ currencyCode: "CLP", lineTotal: 150 })],
    [
      "assigned money above the store's cash",
      (l) => {
        l.pay(100, [[l.product(), 100]]);
        l.payments[0].currencyCode = "USD";
      },
    ],
  ];
}

describe("store debt slim read", () => {
  it.each(scenarios())("matches the full read: %s", async (_name, build) => {
    const ledger = new Ledger();
    build(ledger);
    const result = await expectSameDebt(ledger);
    expect(result).toHaveProperty("value");
  });

  it.each(corruptions())("refuses exactly like the full read: %s", async (_name, build) => {
    const ledger = new Ledger();
    build(ledger);
    const result = await expectSameDebt(ledger);
    expect(result).toHaveProperty("error");
  });

  it("matches the full read on every scenario combined in one account", async () => {
    const ledger = new Ledger();
    for (const [, build] of scenarios()) build(ledger);
    const result = (await expectSameDebt(ledger)) as { value: unknown[] };
    expect(result.value.length).toBeGreaterThan(5);
  });

  it("asks the database for the cheap shape only", async () => {
    const ledger = new Ledger();
    ledger.pay(100, [[ledger.product(), 100]]);
    const tx = ledger.client();
    const findMany = vi.spyOn(tx.purchasedProduct, "findMany");
    const groupBy = vi.spyOn(tx.paymentAllocation, "groupBy");
    await getStoreDebtByCurrency(USER, "s1", tx);
    const args = findMany.mock.calls[0][0] as { select: Record<string, unknown>; include?: unknown };
    expect(args.include).toBeUndefined();
    expect(Object.keys(args.select)).not.toContain("store");
    expect(JSON.stringify(args.select)).not.toContain('"allocations"');
    expect(groupBy.mock.calls[0][0]).toMatchObject({ where: { payment: { userId: USER, storeId: "s1" } } });
  });

  it("matches the full read on random valid ledgers", async () => {
    const currencies = ["PEN", "USD", "JPY", "CLP"] as const;
    const productArb = fc.record({
      store: fc.constantFrom("s1", "s2"),
      currency: fc.constantFrom(...currencies),
      units: fc.integer({ min: 0, max: 40 }),
      cancelled: fc.boolean(),
      delivery: fc.constantFrom(null, "DELIVERED", "IN_TRANSIT", "CANCELLED"),
      ready: fc.boolean(),
      estimated: fc.boolean(),
    });
    const paymentArb = fc.record({
      kind: fc.constantFrom("lines", "split", "loose"),
      targets: fc.array(fc.nat(), { maxLength: 3 }),
      shares: fc.array(fc.integer({ min: 1, max: 10 }), { minLength: 3, maxLength: 3 }),
      extraUnits: fc.integer({ min: 0, max: 5 }),
    });
    await fc.assert(
      fc.asyncProperty(
        fc.array(productArb, { minLength: 1, maxLength: 8 }),
        fc.array(paymentArb, { maxLength: 6 }),
        async (specs, pays) => {
          const ledger = new Ledger();
          const room = new Map<string, number>();
          const products = specs.map((spec) => {
            const step = spec.currency === "JPY" || spec.currency === "CLP" ? 100 : 1;
            const p = ledger.product({
              storeId: spec.store,
              currencyCode: spec.currency,
              lineTotal: spec.units * 10 * step,
              unitPrice: spec.estimated ? null : spec.units * 10 * step,
              isEstimated: spec.estimated,
              cancelledAt: spec.cancelled ? day : null,
              readyAtStore: spec.ready,
            });
            room.set(p.id, p.lineTotal);
            if (spec.delivery && (!spec.cancelled || spec.delivery === "CANCELLED")) ledger.deliver([p], spec.delivery);
            return { p, step };
          });
          for (const pay of pays) {
            const chosen = [...new Set(pay.targets.map((i) => products[i % products.length]))];
            const anchor = chosen[0] ?? products[0];
            const same = chosen.filter(
              ({ p }) => p.storeId === anchor.p.storeId && p.currencyCode === anchor.p.currencyCode,
            );
            const lines: [Product, number][] = same
              .map(({ p, step }, i): [Product, number] => {
                const want = pay.shares[i] * step;
                return [p, Math.min(want, room.get(p.id)!)];
              })
              .filter(([, amount]) => amount > 0);
            for (const [p, amount] of lines) room.set(p.id, room.get(p.id)! - amount);
            const assigned = lines.reduce((sum, [, amount]) => sum + amount, 0);
            const extra = pay.extraUnits * anchor.step;
            const overrides = { storeId: anchor.p.storeId, currencyCode: anchor.p.currencyCode };
            if (pay.kind === "split" && lines.length) ledger.paySplit(assigned + extra, lines, overrides);
            else if (pay.kind === "lines") ledger.pay(assigned + extra || anchor.step, lines, overrides);
            else ledger.pay(extra || anchor.step, [], overrides);
          }
          const result = await expectSameDebt(ledger);
          expect(result).toHaveProperty("value");
        },
      ),
      { numRuns: 200 },
    );
  });
});
