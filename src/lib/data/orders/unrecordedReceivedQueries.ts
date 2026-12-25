import { prisma } from "@/lib/prisma";
import { readDebtProducts } from "./productQueries";
import { isReceivedProduct } from "./storePaymentQueries";

export type UnrecordedReceivedStore = {
  storeId: string;
  storeName: string;
  products: { id: string; name: string }[];
  /** One total per currency, never converted. */
  totals: { currencyCode: string; amountMinor: number }[];
};

/**
 * Products the collector already has whose payment was never recorded, by store. It is the detail
 * behind `unrecordedPaymentsMinor`: the same read and the same predicate, so both always agree.
 */
export async function getUnrecordedReceived(userId: string, storeId?: string): Promise<UnrecordedReceivedStore[]> {
  const unrecorded = (await readDebtProducts(userId, storeId)).filter(
    (product) => isReceivedProduct(product) && product.balance > 0,
  );
  if (!unrecorded.length) return [];

  // The debt read carries no names: only these few products need one.
  const named = await prisma.purchasedProduct.findMany({
    where: { userId, id: { in: unrecorded.map((product) => product.id) } },
    select: { id: true, name: true, store: { select: { name: true } } },
  });
  const detailById = new Map(named.map((product) => [product.id, product]));

  const stores = new Map<string, UnrecordedReceivedStore>();
  for (const product of unrecorded) {
    const detail = detailById.get(product.id);
    // Deleted between the two reads.
    if (!detail) continue;
    const store = stores.get(product.storeId) ?? {
      storeId: product.storeId,
      storeName: detail.store.name,
      products: [],
      totals: [],
    };
    stores.set(product.storeId, store);
    store.products.push({ id: product.id, name: detail.name });
    const total = store.totals.find((entry) => entry.currencyCode === product.currencyCode);
    if (total) total.amountMinor += product.balance;
    else store.totals.push({ currencyCode: product.currencyCode, amountMinor: product.balance });
  }
  return [...stores.values()].sort((a, b) => a.storeName.localeCompare(b.storeName));
}
