import { randomUUID } from "node:crypto";
import { onTestFinished } from "vitest";
import { prisma } from "@/lib/prisma";
import { createTestUserData } from "@/test/createTestUserData";
import type { PayProductsInput } from "@/lib/orders/payProducts.types";
import { readProducts } from "../productQueries";
import { createDelivery } from "../../deliveries/deliveryMutations";

const url = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
export const localDatabase =
  url !== null &&
  ["localhost", "127.0.0.1"].includes(url.hostname) &&
  decodeURIComponent(url.pathname) !== "/pandatrack_dev";
export const paymentDay = new Date("2026-05-02");
/** Noon where the collector lives: a product created at night earns a medal of its own. */
const createdAt = new Date("2026-05-02T12:00:00Z");

export async function paymentFixture() {
  if (!localDatabase) throw new Error("Local payment database required");
  const userId = randomUUID();
  const slug = "payment-" + userId;
  await prisma.user.create({
    data: { ...createTestUserData({ id: userId, email: slug + "@example.test" }), timezone: "UTC" },
  });
  onTestFinished(async () => {
    await prisma.storePayment.deleteMany({ where: { userId } });
    await prisma.delivery.deleteMany({ where: { userId } });
    await prisma.store.deleteMany({ where: { slug, createdByUserId: userId } });
    await prisma.user.delete({ where: { id: userId } });
  });
  const { id: storeId } = await prisma.store.create({
    data: { slug, name: "Fixture store", sellerType: "RETAILER", countryCode: "PE", createdByUserId: userId },
  });

  async function product(lineTotal = 10000, currencyCode = "PEN", isEstimated = false) {
    const { id } = await prisma.purchasedProduct.create({
      data: {
        userId,
        storeId,
        name: "Fixture product",
        quantity: 1,
        batchId: randomUUID(),
        position: 1,
        purchaseDate: paymentDay,
        lineTotal,
        unitPrice: isEstimated ? null : lineTotal,
        currencyCode,
        isEstimated,
        createdAt,
      },
    });
    return id;
  }
  function input(productId: string, amountMinor = 10000, balanceMinor = 10000): PayProductsInput {
    return {
      storeId,
      key: randomUUID(),
      paymentDate: "2026-05-02",
      currencyCode: "PEN",
      lines: [{ productId, amountMinor, balanceMinor }],
    };
  }
  const cash = (amount: number, paymentDate = paymentDay) =>
    prisma.storePayment.create({ data: { userId, storeId, currencyCode: "PEN", amount, paymentDate } });
  const receive = (id: string, settleRemainder = false) =>
    createDelivery(userId, {
      productIds: [id],
      storeId,
      deliveryDate: paymentDay,
      receivedDate: paymentDay,
      cost: 0,
      currencyCode: "PEN",
      settleRemainder,
    });
  const payments = () => prisma.storePayment.count({ where: { userId } });
  const current = async (id: string) => (await readProducts(userId, { id }))[0];
  return { userId, storeId, product, input, cash, receive, payments, current };
}
