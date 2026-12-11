import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createTestUserData } from "@/test/createTestUserData";
import { createOrder } from "../orderMutations";

const databaseUrl = process.env.DATABASE_URL;
const localDatabase = databaseUrl && ["localhost", "127.0.0.1", "[::1]"].includes(new URL(databaseUrl).hostname);

it.skipIf(!localDatabase)("serializes two confirmations against the same photo attempt in PostgreSQL", async () => {
  const id = randomUUID();
  const user = await prisma.user.create({ data: createTestUserData({ id, email: `intake-${id}@example.test` }) });

  try {
    const country = await prisma.country.findFirstOrThrow({ select: { code: true } });
    const store = await prisma.store.create({
      data: { slug: `intake-${id}`, name: "Intake test store", sellerType: "RETAILER", countryCode: country.code, createdByUserId: user.id },
    });
    const attempt = await prisma.imageIntakeUsage.create({
      data: {
        userId: user.id,
        periodKey: "2026-07",
        dayKey: "2026-07-29",
        entrySource: "IN_APP",
        status: "SUCCEEDED",
        imageCount: 1,
        model: "fixture",
        inputTokens: 1,
        outputTokens: 1,
        costMicroUsd: 1,
      },
    });
    const input = {
      storeId: store.id,
      orderDate: new Date("2026-07-29T00:00:00.000Z"),
      currencyCode: "PEN",
      totalCost: 15000,
      items: [{ name: "Figure", quantity: 1, position: 1 }],
    };

    const outcomes = await Promise.all([
      createOrder(user.id, input, attempt.id),
      createOrder(user.id, input, attempt.id),
    ]);

    const orders = await prisma.order.findMany({ where: { userId: user.id }, select: { id: true } });
    expect(orders).toHaveLength(1);
    expect(outcomes).toEqual(expect.arrayContaining([
      expect.objectContaining({ ok: true, orderId: orders[0].id }),
      { ok: false, error: "IMAGE_INTAKE_NOT_LINKABLE", existingOrderId: orders[0].id },
    ]));
    await expect(prisma.imageIntakeUsage.findUnique({ where: { id: attempt.id } }))
      .resolves.toMatchObject({ orderId: orders[0].id });
  } finally {
    await prisma.store.deleteMany({ where: { slug: `intake-${id}`, createdByUserId: user.id } });
    await prisma.user.delete({ where: { id: user.id } });
  }
}, 15_000);
