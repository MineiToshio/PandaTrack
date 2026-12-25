import { ROUTES } from "@/lib/constants";
import { toListingSearchParams } from "@/lib/listingSearchParams";
import type { ProductView } from "@/lib/data/orders/pendingProductsByStoreQueries";

import { parsePaymentDue } from "@/lib/orders/paymentDue";
import { DEFAULT_STORE_VIEW_SORT, type StoreViewSort } from "@/lib/orders/storeViewSort";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function listParam(value: string | string[] | undefined): string[] {
  const values = Array.isArray(value) ? value : value ? [value] : [];
  return [...new Set(values.map((item) => item.trim()).filter(Boolean))];
}

/** A calendar day from the URL (`YYYY-MM-DD`), or `""` when absent, malformed or not a real day. */
function dayParam(value: string | string[] | undefined): string {
  const day = Array.isArray(value) ? value[0] : value;
  if (!day || !ISO_DAY.test(day)) return "";
  // `Date.parse` rolls "2026-02-31" over to March instead of refusing it.
  const time = Date.parse(`${day}T00:00:00.000Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(day) ? day : "";
}

/** `overdue`, `none` or `YYYY-MM`, or `""` when absent or unknown. */
function dueParam(value: string | string[] | undefined): string {
  const due = (Array.isArray(value) ? value[0] : value) ?? "";
  return parsePaymentDue(due) ? due : "";
}

/** Every product state, in the order the list shows them. */
export const PRODUCT_VIEWS: readonly ProductView[] = ["pending", "received", "cancelled"];

/** The default scope: what is still to arrive. */
const DEFAULT_VIEWS: readonly ProductView[] = ["pending"];

/** `view=all` is the short, shareable form of "every state". */
const ALL_VIEWS_PARAM = "all";

const LEGACY_STATUS_VIEWS = new Map<string, ProductView>([
  ["OPEN", "pending"],
  ["PARTIALLY_IN_TRANSIT", "pending"],
  ["IN_TRANSIT", "pending"],
  ["PARTIALLY_DELIVERED", "pending"],
  ["COMPLETED", "received"],
  ["CANCELLED", "cancelled"],
]);

/** The given states in canonical order, de-duplicated. */
export function normalizeProductViews(values: readonly string[]): ProductView[] {
  const wanted = new Set(values.includes(ALL_VIEWS_PARAM) ? PRODUCT_VIEWS : values);
  return PRODUCT_VIEWS.filter((view) => wanted.has(view));
}

export function isDefaultProductViews(views: readonly ProductView[]): boolean {
  return views.length === 1 && views[0] === "pending";
}

export function isAllProductViews(views: readonly ProductView[]): boolean {
  return views.length === PRODUCT_VIEWS.length;
}

function readProductViews(raw: Record<string, string | string[] | undefined>): ProductView[] {
  const legacyViews = listParam(raw.status).flatMap((status) => {
    const view = LEGACY_STATUS_VIEWS.get(status);
    return view ? [view] : [];
  });
  const requestedViews = listParam(raw.view).flatMap((value) => value.split(","));
  return normalizeProductViews([...requestedViews, ...legacyViews]);
}

/** Resolves old links that predate explicit state, including searches and pending shortcuts. */
export function parseProductListing(raw: Record<string, string | string[] | undefined>) {
  const search = raw.sq ?? raw.q;
  const query = ((Array.isArray(search) ? search[0] : search) ?? "").trim().slice(0, 150);
  const balance = raw.balance === "true";
  const overdue = raw.delLate === "true" || raw.delOverdue === "true";
  const fx = raw.fxPending === "true";
  const ready = raw.ready === "true";
  const due = dueParam(raw.due);
  const paidFrom = dayParam(raw.paidFrom);
  const paidTo = dayParam(raw.paidTo);
  const views = readProductViews(raw);
  const isRefined = balance || overdue || fx || ready || due || paidFrom || paidTo;
  const defaultViews = query && !isRefined ? PRODUCT_VIEWS : DEFAULT_VIEWS;
  return {
    views: views.length ? views : [...defaultViews],
    query,
    stores: listParam(raw.store),
    productTypes: listParam(raw.productType),
    purchaseFrom: dayParam(raw.dateFrom),
    purchaseTo: dayParam(raw.dateTo),
    arrivalFrom: dayParam(raw.deliveryFrom),
    arrivalTo: dayParam(raw.deliveryTo),
    balance,
    // `delOverdue` ("due now") is read as late: in the product model "still to arrive" is the
    // Pending state itself, so the only arrival shortcut left is the one that says "late".
    overdue,
    fx,
    /** Pending and waiting at the store. */
    ready,
    /** Open balances by when the money is needed: `overdue`, `none`, `YYYY-MM`, or `""`. */
    due,
    paidFrom,
    paidTo,
  };
}

function writeProductViews(params: URLSearchParams, views: readonly ProductView[]) {
  params.delete("view");
  if (isAllProductViews(views)) params.set("view", ALL_VIEWS_PARAM);
  else for (const view of views) params.append("view", view);
}

export function canonicalProductListingHref(
  locale: string,
  raw: Record<string, string | string[] | undefined>,
  filters: ProductListingFilters,
): string | null {
  const params = toListingSearchParams(raw);
  const previousViews = params.getAll("view");
  writeProductViews(params, filters.views);
  const canonicalViews = params.getAll("view");
  if (
    !params.has("status") &&
    previousViews.length === canonicalViews.length &&
    previousViews.every((view, index) => view === canonicalViews[index])
  )
    return null;
  params.delete("status");
  return `/${locale}${ROUTES.orders}?${params}`;
}

export type ProductListingFilters = ReturnType<typeof parseProductListing>;

/** Number of applied drawer chips, excluding search. */
export function countProductListingFilters(filters: ProductListingFilters): number {
  return (
    (isAllProductViews(filters.views) ? 0 : filters.views.length) +
    filters.stores.length +
    filters.productTypes.length +
    (filters.purchaseFrom || filters.purchaseTo ? 1 : 0) +
    (filters.arrivalFrom || filters.arrivalTo ? 1 : 0) +
    (filters.overdue ? 1 : 0) +
    (filters.balance ? 1 : 0) +
    (filters.fx ? 1 : 0) +
    (filters.ready ? 1 : 0) +
    (filters.due ? 1 : 0) +
    (filters.paidFrom || filters.paidTo ? 1 : 0)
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
  return isDefaultProductViews(filters.views) && countProductListingFilters(filters) === 1
    ? "pendingDone"
    : "scopeEmpty";
}

export function productListingHref(
  locale: string,
  filters: ProductListingFilters,
  sort: StoreViewSort = DEFAULT_STORE_VIEW_SORT,
) {
  const params = new URLSearchParams();
  writeProductViews(params, filters.views);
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
  if (filters.ready) params.set("ready", "true");
  if (filters.due) params.set("due", filters.due);
  if (filters.paidFrom) params.set("paidFrom", filters.paidFrom);
  if (filters.paidTo) params.set("paidTo", filters.paidTo);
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
  params.set("view", product.view ?? DEFAULT_VIEWS[0]);
  params.set("store", product.storeId);
  params.set(PRODUCT_DETAIL_PARAM, product.id);
  return `/${locale}${ROUTES.orders}?${params}`;
}

/** The full-page edit form of one product. */
export function productEditHref(locale: string, productId: string, returnTo?: string) {
  const base = `/${locale}${ROUTES.orders}/${productId}/edit`;
  return returnTo ? `${base}?${new URLSearchParams({ returnTo })}` : base;
}
