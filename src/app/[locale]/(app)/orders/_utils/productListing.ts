import { ROUTES } from "@/lib/constants";
import type { ProductView } from "@/lib/data/orders/pendingProductsByStoreQueries";

import { DEFAULT_STORE_VIEW_SORT, type StoreViewSort } from "@/lib/orders/storeViewSort";

export function parseProductListing(raw: Record<string, string | string[] | undefined>) {
  const status = Array.isArray(raw.status) ? raw.status[0] : raw.status;
  const view: ProductView =
    raw.view === "received" || status === "COMPLETED"
      ? "received"
      : raw.view === "cancelled" || status === "CANCELLED"
        ? "cancelled"
        : "pending";
  const search = raw.sq ?? raw.q;
  const query = (Array.isArray(search) ? search[0] : search) ?? "";
  return {
    view,
    query: query.trim().slice(0, 150),
    store: typeof raw.store === "string" ? raw.store : "",
    productType: typeof raw.productType === "string" ? raw.productType : "",
    balance: raw.balance === "true",
    overdue: raw.delLate === "true" || raw.delOverdue === "true",
    fx: raw.fxPending === "true",
  };
}

export function productListingHref(
  locale: string,
  filters: ReturnType<typeof parseProductListing>,
  sort: StoreViewSort = DEFAULT_STORE_VIEW_SORT,
) {
  const params = new URLSearchParams();
  if (filters.view !== "pending") params.set("view", filters.view);
  if (filters.query) params.set("sq", filters.query);
  if (filters.store) params.set("store", filters.store);
  if (filters.productType) params.set("productType", filters.productType);
  if (filters.balance) params.set("balance", "true");
  if (filters.overdue) params.set("delLate", "true");
  if (filters.fx) params.set("fxPending", "true");
  if (sort !== DEFAULT_STORE_VIEW_SORT) params.set("sort", sort);
  const query = params.toString();
  return `/${locale}${ROUTES.orders}${query ? `?${query}` : ""}`;
}
