import { beforeEach, describe, expect, it, vi } from "vitest";
import { product, store } from "@/lib/data/orders/_tests/productFixtures";

const db = vi.hoisted(() => ({ purchasedProduct: { findMany: vi.fn() } }));
vi.mock("@/lib/prisma", () => ({ prisma: db }));

import { readProducts } from "@/lib/data/orders/productQueries";
import { toProductDetail } from "../productDetail";

const removedStore = { ...store, slug: "s", logoUrl: null, status: "REJECTED", removalReason: "ABUSE" };

beforeEach(() => {
  vi.clearAllMocks();
  db.purchasedProduct.findMany.mockResolvedValue([product({ store: removedStore })]);
});

describe("the store of a product detail", () => {
  it("is read with its moderation state and the reason it was removed", async () => {
    await readProducts("u");
    const { include } = db.purchasedProduct.findMany.mock.calls[0][0];
    expect(include.store.select).toMatchObject({ status: true, removalReason: true });
  });

  it("reaches the window with both, so it can say the store was removed", async () => {
    const [read] = await readProducts("u");
    expect(toProductDetail(read, []).store).toEqual({
      id: "s",
      slug: "s",
      name: "Collector",
      logoUrl: null,
      status: "REJECTED",
      removalReason: "ABUSE",
    });
  });
});
