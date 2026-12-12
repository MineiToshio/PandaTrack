import { beforeEach, it, expect, vi } from "vitest";
import { day, product, transaction } from "../../orders/_tests/productFixtures";
import { createDelivery } from "../deliveryMutations";
import { getSettlementContextAction } from "@/app/[locale]/(app)/_actions/settlementActions";
const db = vi.hoisted(() => ({ $transaction: vi.fn() }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));
vi.mock("@/lib/auth/auth-server", () => ({ getSession: async () => ({ user: { id: "u" } }) }));
vi.mock("@/lib/cache/revalidateCollectionSurfaces", () => ({ revalidateCollectionSurfaces: vi.fn() }));
vi.mock("@/lib/analytics/posthog-server", () => ({ getPostHogClient: vi.fn() }));
vi.mock("@/lib/data/user-settings/userSettingsQueries", () => ({ getCollectorPreferencesSnapshot: async () => null }));
const z = "clh1234567890abcdefghijk",
  a = "clh1234567890abcdefghijl";
let tx: ReturnType<typeof transaction>;
const rows = [
  product({ id: z, name: "Z", lineTotal: 10000 }),
  product({ id: a, name: "A", position: 2, lineTotal: 10000 }),
];
const cash = { id: "cash1", storeId: "s", currencyCode: "PEN", paymentDate: day, amount: 10000 };
const input = {
  storeId: "s",
  currencyCode: "PEN",
  deliveryDate: day,
  receivedDate: day,
  cost: 0,
  settleRemainder: true,
};
beforeEach(() => {
  tx = transaction(rows);
  Object.assign(db, tx);
  db.$transaction.mockImplementation((fn) => fn(tx));
  tx.purchasedProduct.findMany.mockImplementation(({ where }) =>
    rows.filter((p) => !where.id || (typeof where.id === "string" ? p.id === where.id : where.id.in.includes(p.id))),
  );
  tx.storePayment.findMany.mockResolvedValue([cash]);
});
async function preview(ids: string[]) {
  const request = { receivedDate: day, orders: ids.map((orderId) => ({ orderId, deliveredItemIds: [orderId] })) };
  const result = await getSettlementContextAction(request);
  if (!result.ok) throw Error(result.error);
  return result.contexts;
}
it("quotes and charges PEN 100 despite PEN 40 before purchase and another PEN 100 debt", async () => {
  tx.storePayment.findMany.mockResolvedValue([{ ...cash, amount: 4000, paymentDate: new Date("2026-05-31") }]);
  const contexts = await preview([z]);
  expect(contexts[0].plan).toMatchObject({ amountMinor: 10000, appliedUnassignedMinor: 0 });
  expect(await createDelivery("u", { ...input, productIds: [z], settlementIntents: contexts })).toMatchObject({
    ok: true,
    moneyOutcomes: [{ settledAmountMinor: 10000 }],
  });
});
it("credits Z before A in batch position order and charges A", async () => {
  const contexts = await preview([a, z]);
  expect(contexts).toMatchObject([
    { orderId: z, plan: { kind: "nothingToSettle" } },
    { orderId: a, plan: { amountMinor: 10000 } },
  ]);
  expect(await createDelivery("u", { ...input, productIds: [a, z], settlementIntents: contexts })).toMatchObject({
    ok: true,
    moneyOutcomes: [
      { orderId: z, consumedMinor: 10000 },
      { orderId: a, settledAmountMinor: 10000 },
    ],
  });
  expect(tx.paymentAllocation.createMany.mock.calls[0][0].data[0].purchasedProductId).toBe(a);
});
it("refuses a stale preview after the available credit changes", async () => {
  tx.storePayment.findMany.mockResolvedValue([{ ...cash, amount: 4000 }]);
  const contexts = await preview([z]);
  tx.storePayment.findMany.mockResolvedValue([]);
  expect(await createDelivery("u", { ...input, productIds: [z], settlementIntents: contexts })).toMatchObject({
    ok: false,
  });
  expect(tx.storePayment.create).not.toHaveBeenCalled();
});
