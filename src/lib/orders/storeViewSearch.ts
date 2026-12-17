import type { PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";
import { foldSearchText } from "@/lib/strings/foldSearchText";

/**
 * Free-text filter for the Orders list "Por tienda" view: a folded (case- and accent-insensitive)
 * substring match against the store name and the names of the products in scope, pending and
 * history alike (a search covers every state, see `resolveProductScope`). Pure and in-memory, like
 * `sortStoreGroups` and for the same reason — this view is not paginated, so the whole result set is
 * already in hand (see `getPendingProductsByStore`).
 *
 * The two match sources are not symmetric, on purpose:
 *
 * - a match on the STORE keeps the group whole. The collector named the store, so hiding the
 *   products inside it would answer a question they did not ask.
 * - a match on a PRODUCT narrows the group to the matching products, which is the entire point of
 *   typing a product name. Pending and history rows are narrowed separately and stay separate. `openOrdersCount` is recomputed from the survivors (the query's own
 *   definition: one count per order that still contributes a pending product) and the undetailed
 *   block is narrowed to the orders still represented, so it never names money on an order whose
 *   products are all filtered out.
 *
 * `debts` is deliberately untouched: the store's debt is a fact about the store, not about the
 * subset currently on screen, and a figure that shrinks because someone typed into a search box
 * would be a lie about what is owed.
 */
export function filterStoreGroups(
  groups: PendingProductsByStoreGroup[],
  rawQuery: string | undefined,
): PendingProductsByStoreGroup[] {
  const query = rawQuery ? foldSearchText(rawQuery) : "";
  if (!query) return groups;

  const filtered: PendingProductsByStoreGroup[] = [];
  for (const group of groups) {
    if (foldSearchText(group.store.name).includes(query)) {
      filtered.push(group);
      continue;
    }

    const pendingProducts = group.pendingProducts.filter((product) => foldSearchText(product.name).includes(query));
    const historyProducts = (group.historyProducts ?? []).filter((product) =>
      foldSearchText(product.name).includes(query),
    );
    if (pendingProducts.length === 0 && historyProducts.length === 0) continue;

    const matchedOrderIds = new Set(pendingProducts.map((product) => product.orderId));
    filtered.push({
      ...group,
      pendingProducts,
      historyProducts,
      openOrdersCount: matchedOrderIds.size,
      undetailedByOrder: group.undetailedByOrder.filter((entry) => matchedOrderIds.has(entry.orderId)),
    });
  }

  return filtered;
}

/**
 * The one store a search result opens on its own: only when the WHOLE result is a single product
 * and that product is there because its name matched. That row is the answer, and hiding it behind
 * one more tap is the friction the search exists to remove. A broad result stays closed (FR-05-70:
 * opening dozens of groups is the long scroll the closed default fixes), and so does a match on the
 * store name, where the collector asked about the store, not about one product in it.
 */
export function resolveAutoExpandedStoreId(
  groups: PendingProductsByStoreGroup[],
  rawQuery: string | undefined,
): string | null {
  const query = rawQuery ? foldSearchText(rawQuery) : "";
  if (!query) return null;
  let found: { storeId: string; name: string } | null = null;
  for (const group of groups) {
    for (const product of [...group.pendingProducts, ...(group.historyProducts ?? [])]) {
      if (found) return null;
      found = { storeId: group.store.id, name: product.name };
    }
  }
  return found && foldSearchText(found.name).includes(query) ? found.storeId : null;
}
