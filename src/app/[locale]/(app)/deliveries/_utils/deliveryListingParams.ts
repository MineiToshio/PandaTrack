import type { DeliveryStatus } from "../../../../../../generated/prisma/client";
import {
  DEFAULT_DELIVERY_LIST_SORT,
  DELIVERY_LIST_SORT_VALUES,
  type DeliveryListSort,
} from "@/lib/deliveries/deliveryListSort";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, ROUTES } from "@/lib/constants";
import { toListingSearchParams } from "@/lib/listingSearchParams";

const DEFAULT_DELIVERY_STATUS = "IN_TRANSIT";
const ALL_STATUSES_PARAM = "all";
const ALL_DELIVERY_STATUSES: DeliveryStatus[] = ["IN_TRANSIT", "DELIVERED", "CANCELLED"];

export type ParsedDeliveryListingParams = {
  nameQuery: string | undefined;
  statuses: DeliveryStatus[];
  overdueOnly: boolean;
  arrivalFrom: Date | undefined;
  arrivalTo: Date | undefined;
  storeId: string | undefined;
  productQuery: string | undefined;
  shippedFrom: Date | undefined;
  shippedTo: Date | undefined;
  sort: DeliveryListSort;
  page: number;
  /** Desktop page-size selector value — one of `PAGE_SIZE_OPTIONS`. */
  perPage: number;
};

export type DeliveryListActiveFilters = {
  nameQuery: string | undefined;
  statuses: DeliveryStatus[];
  overdueOnly: boolean;
  arrivalFromIso: string | undefined;
  arrivalToIso: string | undefined;
  storeId: string | undefined;
  productQuery: string | undefined;
  shippedFromIso: string | undefined;
  shippedToIso: string | undefined;
  sort: DeliveryListSort;
  perPage: number;
};

export function normalizeDeliveryStatuses(values: string[]): DeliveryStatus[] {
  // No status means "all", which leaves cancelled deliveries out, so asking for the three of them
  // is not the same thing and has to survive.
  return [...new Set(values)].filter((value): value is DeliveryStatus =>
    (ALL_DELIVERY_STATUSES as string[]).includes(value),
  );
}

export function parseDeliveryListingParams(
  raw: Record<string, string | string[] | undefined>,
): ParsedDeliveryListingParams {
  const nameQuery = typeof raw.q === "string" ? raw.q.trim() || undefined : undefined;

  const overdueOnly = parseBoolean(raw.overdue);
  // An existing status key with no valid values represented an unrestricted list.
  const statuses: DeliveryStatus[] = overdueOnly
    ? ["IN_TRANSIT"]
    : raw.status !== undefined || nameQuery
      ? normalizeDeliveryStatuses(arrayFromParam(raw.status))
      : [DEFAULT_DELIVERY_STATUS];

  const arrivalFrom = overdueOnly ? undefined : parseDateParam(raw.arrivalFrom);
  const arrivalTo = overdueOnly ? undefined : parseDateParam(raw.arrivalTo);
  const storeId = typeof raw.store === "string" && raw.store.trim() ? raw.store.trim() : undefined;
  const productQuery = typeof raw.product === "string" ? raw.product.trim() || undefined : undefined;
  const shippedFrom = parseDateParam(raw.shippedFrom);
  const shippedTo = parseDateParam(raw.shippedTo);

  const sortParam = typeof raw.sort === "string" ? raw.sort : undefined;
  const sort: DeliveryListSort = (DELIVERY_LIST_SORT_VALUES as readonly string[]).includes(sortParam ?? "")
    ? (sortParam as DeliveryListSort)
    : DEFAULT_DELIVERY_LIST_SORT;

  const page = parsePositiveInteger(raw.page);
  const perPage = parsePageSize(raw.perPage);

  return {
    nameQuery,
    statuses,
    overdueOnly,
    arrivalFrom,
    arrivalTo,
    storeId,
    productQuery,
    shippedFrom,
    shippedTo,
    sort,
    page,
    perPage,
  };
}

export function canonicalDeliveryListingHref(
  basePath: string,
  raw: Record<string, string | string[] | undefined>,
  parsed: ParsedDeliveryListingParams,
): string | null {
  const params = toListingSearchParams(raw);
  const previousStatuses = params.getAll("status");
  const statuses = parsed.statuses.length ? parsed.statuses : [ALL_STATUSES_PARAM];
  const sameStatuses =
    previousStatuses.length === statuses.length && previousStatuses.every((value, index) => value === statuses[index]);
  const clearArrivalRange = parsed.overdueOnly && (params.has("arrivalFrom") || params.has("arrivalTo"));

  if (sameStatuses && !clearArrivalRange) return null;

  params.delete("status");
  statuses.forEach((status) => params.append("status", status));
  if (clearArrivalRange) {
    params.delete("arrivalFrom");
    params.delete("arrivalTo");
  }
  return `${basePath}?${params}`;
}

export function hasDefaultDeliveryStatus(filters: DeliveryListActiveFilters): boolean {
  return !filters.overdueOnly && filters.statuses.length === 1 && filters.statuses[0] === DEFAULT_DELIVERY_STATUS;
}

export function deliverySearchOverrides(
  filters: DeliveryListActiveFilters,
  value: string,
): Partial<DeliveryListActiveFilters> {
  const nameQuery = value.trim() || undefined;
  const widen = nameQuery && !filters.nameQuery && hasDefaultDeliveryStatus(filters);
  return widen ? { nameQuery, statuses: [] } : { nameQuery };
}

export function buildDeliveryListFilterUrl(
  basePath: string,
  filters: DeliveryListActiveFilters,
  overrides: Partial<DeliveryListActiveFilters & { page: number }> = {},
): string {
  // `in` checks let callers pass explicit `undefined`/`false` to clear a filter.
  const next = {
    nameQuery: "nameQuery" in overrides ? overrides.nameQuery : filters.nameQuery,
    statuses: "statuses" in overrides ? overrides.statuses! : filters.statuses,
    overdueOnly: "overdueOnly" in overrides ? Boolean(overrides.overdueOnly) : filters.overdueOnly,
    arrivalFromIso: "arrivalFromIso" in overrides ? overrides.arrivalFromIso : filters.arrivalFromIso,
    arrivalToIso: "arrivalToIso" in overrides ? overrides.arrivalToIso : filters.arrivalToIso,
    storeId: "storeId" in overrides ? overrides.storeId : filters.storeId,
    productQuery: "productQuery" in overrides ? overrides.productQuery : filters.productQuery,
    shippedFromIso: "shippedFromIso" in overrides ? overrides.shippedFromIso : filters.shippedFromIso,
    shippedToIso: "shippedToIso" in overrides ? overrides.shippedToIso : filters.shippedToIso,
    sort: "sort" in overrides ? overrides.sort! : filters.sort,
    perPage: "perPage" in overrides ? overrides.perPage! : filters.perPage,
  };

  const params = new URLSearchParams();
  if (next.nameQuery && next.nameQuery.trim()) params.set("q", next.nameQuery.trim());
  const statuses = next.overdueOnly ? ["IN_TRANSIT"] : normalizeDeliveryStatuses(next.statuses);
  if (statuses.length === 0) params.set("status", ALL_STATUSES_PARAM);
  else statuses.forEach((value) => params.append("status", value));
  if (next.overdueOnly) params.set("overdue", "true");
  if (!next.overdueOnly && next.arrivalFromIso) params.set("arrivalFrom", next.arrivalFromIso);
  if (!next.overdueOnly && next.arrivalToIso) params.set("arrivalTo", next.arrivalToIso);
  if (next.storeId) params.set("store", next.storeId);
  if (next.productQuery && next.productQuery.trim()) params.set("product", next.productQuery.trim());
  if (next.shippedFromIso) params.set("shippedFrom", next.shippedFromIso);
  if (next.shippedToIso) params.set("shippedTo", next.shippedToIso);
  if (next.sort !== DEFAULT_DELIVERY_LIST_SORT) params.set("sort", next.sort);
  if (next.perPage !== DEFAULT_PAGE_SIZE) params.set("perPage", String(next.perPage));

  const targetPage = overrides.page ?? 1;
  if (targetPage > 1) params.set("page", String(targetPage));

  return `${basePath}?${params}`;
}

export function clearedDeliveryListHref(locale: string, perPage: number): string {
  const href = `/${locale}${ROUTES.deliveriesAll}`;
  return perPage === DEFAULT_PAGE_SIZE ? href : `${href}&perPage=${perPage}`;
}

export function countDeliveryListFilters(filters: DeliveryListActiveFilters): number {
  return (
    (filters.overdueOnly ? 1 : filters.statuses.length) +
    Number(filters.overdueOnly || Boolean(filters.arrivalFromIso || filters.arrivalToIso)) +
    Number(Boolean(filters.storeId)) +
    Number(Boolean(filters.productQuery)) +
    Number(Boolean(filters.shippedFromIso)) +
    Number(Boolean(filters.shippedToIso))
  );
}

function arrayFromParam(value: string | string[] | undefined): string[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function parsePositiveInteger(value: string | string[] | undefined): number {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return 1;
  const parsed = Number.parseInt(first, 10);
  if (!Number.isFinite(parsed) || parsed < 1) return 1;
  return parsed;
}

/** Clamps `?perPage=` to the allow-listed `PAGE_SIZE_OPTIONS`; anything else falls back to the default. */
function parsePageSize(value: string | string[] | undefined): number {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return DEFAULT_PAGE_SIZE;
  const parsed = Number.parseInt(first, 10);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(parsed) ? parsed : DEFAULT_PAGE_SIZE;
}

function parseDateParam(value: string | string[] | undefined): Date | undefined {
  const first = Array.isArray(value) ? value[0] : value;
  if (!first) return undefined;
  const trimmed = first.trim();
  if (!trimmed) return undefined;
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed;
}

function parseBoolean(value: string | string[] | undefined): boolean {
  const first = Array.isArray(value) ? value[0] : value;
  return first === "true" || first === "1";
}
