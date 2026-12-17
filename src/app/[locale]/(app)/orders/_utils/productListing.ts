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

/** Every product state, in the order the list shows them. */
export const PRODUCT_VIEWS: readonly ProductView[] = ["pending", "received", "cancelled"];

/** The default scope: what is still to arrive. */
const DEFAULT_VIEWS: readonly ProductView[] = ["pending"];

/** `view=all` is the short, shareable form of "every state". */
const ALL_VIEWS_PARAM = "all";

/** The given states in canonical order, de-duplicated; the default when none is valid. */
export function normalizeProductViews(values: readonly string[]): ProductView[] {
  const wanted = new Set(values.includes(ALL_VIEWS_PARAM) ? PRODUCT_VIEWS : values);
  const views = PRODUCT_VIEWS.filter((view) => wanted.has(view));
  return views.length ? views : [...DEFAULT_VIEWS];
}

export function isDefaultProductViews(views: readonly ProductView[]): boolean {
  return views.length === 1 && views[0] === "pending";
}

export function isAllProductViews(views: readonly ProductView[]): boolean {
  return views.length === PRODUCT_VIEWS.length;
}

/**
 * The Orders list scope read from its URL. Parameter names are the ones the list has always used
 * (`store`, `dateFrom`, `deliveryFrom`, `delLate`...), so links saved before the product model,
 * and the ones the dashboard and reminders build, keep landing on the same scope.
 *
 * `views` is the Estado filter as the collector set it (several states may be chosen; `view=all`
 * is every state). It is NOT always what the list shows: see {@link resolveProductScope}.
 */
export function parseProductListing(raw: Record<string, string | string[] | undefined>) {
  const status = Array.isArray(raw.status) ? raw.status[0] : raw.status;
  const legacyView = status === "COMPLETED" ? "received" : status === "CANCELLED" ? "cancelled" : null;
  const requestedViews = listParam(raw.view).flatMap((value) => value.split(","));
  const search = raw.sq ?? raw.q;
  const query = (Array.isArray(search) ? search[0] : search) ?? "";
  return {
    views: normalizeProductViews(legacyView ? [...requestedViews, legacyView] : requestedViews),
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

/**
 * The states the list actually shows. A search answers "when did I order this and what did it
 * cost", and the answer is usually something that already arrived, so a search on the default
 * scope covers every state. Two cases keep the scope as set: a state the collector chose in the
 * filter (it is on screen as a chip), and the filters that only mean something for what is still
 * pending (with balance, late, exchange rate), which keep Pendientes unless a state was chosen.
 */
export function resolveProductScope(
  filters: Pick<ProductListingFilters, "views" | "query" | "balance" | "overdue" | "fx">,
): ProductView[] {
  if (!isDefaultProductViews(filters.views)) return [...filters.views];
  const pendingOnlyFilter = filters.balance || filters.overdue || filters.fx;
  return filters.query && !pendingOnlyFilter ? [...PRODUCT_VIEWS] : [...DEFAULT_VIEWS];
}

export type ProductListingFilters = ReturnType<typeof parseProductListing>;

/** How many refinements the scope carries beyond the default (Pending, everything). */
export function countProductListingFilters(filters: ProductListingFilters): number {
  return (
    (isDefaultProductViews(filters.views) ? 0 : 1) +
    filters.stores.length +
    filters.productTypes.length +
    (filters.purchaseFrom || filters.purchaseTo ? 1 : 0) +
    (filters.arrivalFrom || filters.arrivalTo ? 1 : 0) +
    (filters.overdue ? 1 : 0) +
    (filters.balance ? 1 : 0) +
    (filters.fx ? 1 : 0)
  );
}

export type StoreViewEmptyKind = "firstPurchase" | "pendingDone" | "noMatches" | "scopeEmpty";

/**
 * Four different empties, each with its own way out. Telling them apart is the point: "nothing
 * pending" said to someone whose search found nothing, or to someone who never added a product,
 * describes neither situation.
 */
export function resolveEmptyKind(filters: ProductListingFilters, hasProducts: boolean): StoreViewEmptyKind {
  if (!hasProducts) return "firstPurchase";
  if (filters.query) return "noMatches";
  return countProductListingFilters(filters) > 0 ? "scopeEmpty" : "pendingDone";
}

export function productListingHref(
  locale: string,
  filters: ProductListingFilters,
  sort: StoreViewSort = DEFAULT_STORE_VIEW_SORT,
) {
  const params = new URLSearchParams();
  if (isAllProductViews(filters.views)) params.set("view", ALL_VIEWS_PARAM);
  else if (!isDefaultProductViews(filters.views)) for (const view of filters.views) params.append("view", view);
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
