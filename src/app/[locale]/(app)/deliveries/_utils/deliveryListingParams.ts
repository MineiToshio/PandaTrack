import type { DeliveryStatus } from "../../../../../../generated/prisma/client";
import {
  DEFAULT_DELIVERY_LIST_SORT,
  DELIVERY_LIST_SORT_VALUES,
  type DeliveryListSort,
} from "@/lib/deliveries/deliveryListSort";
import { DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS } from "@/lib/constants";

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

export function parseDeliveryListingParams(
  raw: Record<string, string | string[] | undefined>,
): ParsedDeliveryListingParams {
  const nameQuery = typeof raw.q === "string" ? raw.q.trim() || undefined : undefined;

  const overdueOnly = parseBoolean(raw.overdue);
  const statuses = overdueOnly ? ["IN_TRANSIT" as const] : arrayFromParam(raw.status).filter((value): value is DeliveryStatus =>
    (ALL_DELIVERY_STATUSES as string[]).includes(value),
  );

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
  const statuses = next.overdueOnly ? ["IN_TRANSIT"] : next.statuses;
  statuses.forEach((value) => params.append("status", value));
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

  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/** True when the only active state is the canonical default (all statuses, default sort). */
export function hasOnlyDefaultDeliveryFilters(filters: DeliveryListActiveFilters): boolean {
  return (
    !filters.nameQuery &&
    !filters.overdueOnly &&
    !filters.arrivalFromIso &&
    !filters.arrivalToIso &&
    !filters.storeId &&
    !filters.productQuery &&
    !filters.shippedFromIso &&
    !filters.shippedToIso &&
    filters.sort === DEFAULT_DELIVERY_LIST_SORT &&
    filters.statuses.length === 0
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
