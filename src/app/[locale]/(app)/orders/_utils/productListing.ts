import { ROUTES } from "@/lib/constants";
import type { ProductView } from "@/lib/data/orders/pendingProductsByStoreQueries";

import { DEFAULT_STORE_VIEW_SORT, type StoreViewSort } from "@/lib/orders/storeViewSort";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function listParam(value: string | string[] | undefined): string[] {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}

/** A calendar day from the URL (`YYYY-MM-DD`), or `""` when absent or malformed. */
function dayParam(value: string | string[] | undefined): string {
  const day = Array.isArray(value) ? value[0] : value;
  return day && ISO_DAY.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00.000Z`)) ? day : "";
}

/**
 * The Orders list scope read from its URL. Parameter names are the ones the list has always used
 * (`store`, `dateFrom`, `deliveryFrom`, `delLate`...), so links saved before the product model,
 * and the ones the dashboard and reminders build, keep landing on the same scope.
 */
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
    stores: listParam(raw.store),
    productTypes: listParam(raw.productType),
    purchaseFrom: dayParam(raw.dateFrom),
    purchaseTo: dayParam(raw.dateTo),
    arrivalFrom: dayParam(raw.deliveryFrom),
    arrivalTo: dayParam(raw.deliveryTo),
    balance: raw.balance === "true",
    // `delOverdue` ("due now") is read as late: in the product model "still to arrive" is the
    // Pending state itself, so the only arrival shortcut left is the one that says "late".
    overdue: raw.delLate === "true" || raw.delOverdue === "true",
    fx: raw.fxPending === "true",
  };
}

export type ProductListingFilters = ReturnType<typeof parseProductListing>;

/** How many refinements the scope carries beyond the default (Pending, everything). */
export function countProductListingFilters(filters: ProductListingFilters): number {
  return (
    (filters.view !== "pending" ? 1 : 0) +
    filters.stores.length +
    filters.productTypes.length +
    (filters.purchaseFrom || filters.purchaseTo ? 1 : 0) +
    (filters.arrivalFrom || filters.arrivalTo ? 1 : 0) +
    (filters.overdue ? 1 : 0) +
    (filters.balance ? 1 : 0) +
    (filters.fx ? 1 : 0)
  );
}

export function productListingHref(
  locale: string,
  filters: ProductListingFilters,
  sort: StoreViewSort = DEFAULT_STORE_VIEW_SORT,
) {
  const params = new URLSearchParams();
  if (filters.view !== "pending") params.set("view", filters.view);
  if (filters.query) params.set("sq", filters.query);
  for (const store of filters.stores) params.append("store", store);
  for (const type of filters.productTypes) params.append("productType", type);
  if (filters.purchaseFrom) params.set("dateFrom", filters.purchaseFrom);
  if (filters.purchaseTo) params.set("dateTo", filters.purchaseTo);
  if (filters.arrivalFrom) params.set("deliveryFrom", filters.arrivalFrom);
  if (filters.arrivalTo) params.set("deliveryTo", filters.arrivalTo);
  if (filters.balance) params.set("balance", "true");
  if (filters.overdue) params.set("delLate", "true");
  if (filters.fx) params.set("fxPending", "true");
  if (sort !== DEFAULT_STORE_VIEW_SORT) params.set("sort", sort);
  const query = params.toString();
  return `/${locale}${ROUTES.orders}${query ? `?${query}` : ""}`;
}

/** Search param that opens the product modal over the Orders list. */
export const PRODUCT_DETAIL_PARAM = "product";

/** `href` (an Orders list URL) with the product modal open on `productId`. */
export function withProductDetail(href: string, productId: string) {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.set(PRODUCT_DETAIL_PARAM, productId);
  return `${path}?${params}`;
}

/** `href` with the product modal closed: every other list parameter is kept. */
export function withoutProductDetail(href: string) {
  const [path, query = ""] = href.split("?");
  const params = new URLSearchParams(query);
  params.delete(PRODUCT_DETAIL_PARAM);
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

/**
 * The link other surfaces (dashboard, delivery, store) use to open one product: the Orders list
 * scoped to its store and view, with the product modal on top.
 */
export function productDetailHref(locale: string, product: { id: string; storeId: string; view?: ProductView }) {
  const params = new URLSearchParams();
  if (product.view && product.view !== "pending") params.set("view", product.view);
  params.set("store", product.storeId);
  params.set(PRODUCT_DETAIL_PARAM, product.id);
  return `/${locale}${ROUTES.orders}?${params}`;
}

/** The full-page edit form of one product. */
export function productEditHref(locale: string, productId: string, returnTo?: string) {
  const base = `/${locale}${ROUTES.orders}/${productId}/edit`;
  return returnTo ? `${base}?${new URLSearchParams({ returnTo })}` : base;
}
