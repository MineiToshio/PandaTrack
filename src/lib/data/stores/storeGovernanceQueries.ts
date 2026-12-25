import type {
  Prisma,
  StoreChangeRequestStatus,
  StoreContactChannelType,
  StorePresenceType,
  StoreReportReason,
  StoreStatus,
  SellerType,
} from "../../../../generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { PUBLIC_VISIBLE_STORE_STATUSES } from "./storeQueries";

/**
 * Single source of truth for the columns and relations {@link mapStoreToEditableStore} consumes.
 * Shared by the public slug read and the transaction-scoped by-id read so both hydrate the exact
 * same editable shape.
 */
const EDITABLE_STORE_SELECT = {
  id: true,
  slug: true,
  name: true,
  description: true,
  logoUrl: true,
  status: true,
  sellerType: true,
  countryCode: true,
  createdByUserId: true,
  hasStock: true,
  receivesOrders: true,
  isPrivate: true,
  isActive: true,
  presences: { select: { presenceType: true } },
  productTypeAssignments: { select: { productTypeKey: true } },
  importCountries: { select: { countryCode: true } },
  // Public channels only. A non-public channel is an inferred matching hint (a phone image intake
  // read out of a chat, a number `recordConfirmedStoreMatch` learned), not a contact detail the
  // store published, so it is not the edit form's to display or to rewrite. Loading it here put a
  // private individual's number into the page payload of anyone who could open this route, and
  // then handed it back on save as a public channel.
  contactChannels: { where: { isPublic: true }, select: { type: true, value: true, label: true } },
  // Public only, like the channels: a hidden address is not the edit form's to display or rewrite.
  addresses: { where: { isPublic: true }, select: { city: true, addressLine: true, reference: true } },
} satisfies Prisma.StoreSelect;

export type EditableContactChannelInput = {
  type: StoreContactChannelType;
  value: string;
  label?: string | null;
};

export type EditableAddressInput = {
  city?: string | null;
  addressLine: string;
  reference?: string | null;
};

export type EditableStoreInput = {
  name: string;
  description?: string | null;
  logoUrl?: string | null;
  presenceTypes: StorePresenceType[];
  productTypeKeys: string[];
  hasStock?: boolean | null;
  receivesOrders?: boolean | null;
  isPrivate?: boolean;
  /** Operational state. `false` marks the store as closed / no longer operating. Defaults to active. */
  isActive?: boolean;
  contactChannels?: EditableContactChannelInput[];
  addresses?: EditableAddressInput[];
  importCountries?: string[];
};

export type EditableStore = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: StoreStatus;
  sellerType: SellerType;
  countryCode: string;
  createdByUserId: string;
  hasStock: boolean | null;
  receivesOrders: boolean | null;
  isPrivate: boolean;
  isActive: boolean;
  presenceTypes: StorePresenceType[];
  productTypeKeys: string[];
  importCountryCodes: string[];
  contactChannels: EditableContactChannelInput[];
  addresses: EditableAddressInput[];
};

export type StoreGovernanceSummary = {
  reportCounts: Array<{ reason: StoreReportReason; count: number }>;
  totalReports: number;
  openReports: number;
  changeRequestCounts: Array<{ status: StoreChangeRequestStatus; count: number }>;
  totalChangeRequests: number;
  recentChangeRequests: Array<{
    id: string;
    status: StoreChangeRequestStatus;
    updatedAt: Date;
    changedFieldKeys: string[];
  }>;
};

export type StoreGovernanceViewerContext = {
  openReport: {
    id: string;
    reason: StoreReportReason;
    details: string | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  openChangeRequest: {
    id: string;
    changes: EditableStoreDiff;
    comment: string | null;
    updatedAt: Date;
  } | null;
};

export type EditableStoreDiff = Partial<{
  name: string;
  description: string | null;
  logoUrl: string | null;
  presenceTypes: StorePresenceType[];
  productTypeKeys: string[];
  hasStock: boolean | null;
  receivesOrders: boolean | null;
  isPrivate: boolean;
  isActive: boolean;
  contactChannels: EditableContactChannelInput[];
  addresses: EditableAddressInput[];
  importCountries: string[];
}>;

const REPORT_REASONS: StoreReportReason[] = ["SPAM", "DUPLICATE", "INCORRECT_INFO", "DOES_NOT_EXIST", "INAPPROPRIATE"];
const CHANGE_REQUEST_STATUSES: StoreChangeRequestStatus[] = ["PENDING", "APPROVED", "REJECTED", "SUPERSEDED"];

function mapStoreToEditableStore(store: {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  status: StoreStatus;
  sellerType: SellerType;
  countryCode: string;
  createdByUserId: string;
  hasStock: boolean | null;
  receivesOrders: boolean | null;
  isPrivate: boolean;
  isActive: boolean;
  presences: Array<{ presenceType: StorePresenceType }>;
  productTypeAssignments: Array<{ productTypeKey: string }>;
  importCountries: Array<{ countryCode: string }>;
  contactChannels: Array<{ type: StoreContactChannelType; value: string; label: string | null }>;
  addresses: Array<{ city: string | null; addressLine: string; reference: string | null }>;
}): EditableStore {
  return {
    id: store.id,
    slug: store.slug,
    name: store.name,
    description: store.description,
    logoUrl: store.logoUrl,
    status: store.status,
    sellerType: store.sellerType,
    countryCode: store.countryCode,
    createdByUserId: store.createdByUserId,
    hasStock: store.hasStock,
    receivesOrders: store.receivesOrders,
    isPrivate: store.isPrivate,
    isActive: store.isActive,
    presenceTypes: store.presences
      .map((presence) => presence.presenceType)
      .sort((left, right) => left.localeCompare(right)),
    productTypeKeys: store.productTypeAssignments
      .map((assignment) => assignment.productTypeKey)
      .sort((left, right) => left.localeCompare(right)),
    importCountryCodes: store.importCountries
      .map((country) => country.countryCode)
      .sort((left, right) => left.localeCompare(right)),
    contactChannels: store.contactChannels
      .map((channel) => ({
        type: channel.type,
        value: channel.value,
        label: channel.label,
      }))
      .sort((left, right) => {
        const typeCompare = left.type.localeCompare(right.type);
        if (typeCompare !== 0) return typeCompare;
        return left.value.localeCompare(right.value);
      }),
    addresses: store.addresses
      .map((address) => ({
        city: address.city,
        addressLine: address.addressLine,
        reference: address.reference,
      }))
      .sort((left, right) => {
        const cityCompare = (left.city ?? "").localeCompare(right.city ?? "");
        if (cityCompare !== 0) return cityCompare;
        return left.addressLine.localeCompare(right.addressLine);
      }),
  };
}

/**
 * Blanks the contact details a `PERSON` store never shows, so they do not travel to the browser as
 * edit form props. Saving is unaffected: the write path keeps the stored values of those fields.
 */
export function withoutHiddenContactInfo(store: EditableStore): EditableStore {
  if (store.sellerType !== "PERSON") return store;
  return { ...store, logoUrl: null, contactChannels: [], addresses: [] };
}

export function mergeEditableStoreWithChangeRequest(
  store: EditableStore,
  changeRequest: EditableStoreDiff | null | undefined,
): EditableStoreInput {
  // Only an absent key means "not proposed": `null` is a proposed removal, so `??` would discard it.
  const proposed = <K extends keyof EditableStoreDiff>(key: K, current: Exclude<EditableStoreDiff[K], undefined>) =>
    (changeRequest?.[key] === undefined ? current : changeRequest[key]) as Exclude<EditableStoreDiff[K], undefined>;

  return {
    name: proposed("name", store.name),
    description: proposed("description", store.description),
    logoUrl: proposed("logoUrl", store.logoUrl),
    presenceTypes: proposed("presenceTypes", store.presenceTypes),
    productTypeKeys: proposed("productTypeKeys", store.productTypeKeys),
    hasStock: proposed("hasStock", store.hasStock),
    receivesOrders: proposed("receivesOrders", store.receivesOrders),
    isPrivate: proposed("isPrivate", store.isPrivate),
    isActive: proposed("isActive", store.isActive),
    contactChannels: proposed("contactChannels", store.contactChannels),
    addresses: proposed("addresses", store.addresses),
    importCountries: proposed("importCountries", store.importCountryCodes),
  };
}

export async function getEditableStoreBySlug(slug: string): Promise<EditableStore | null> {
  const store = await prisma.store.findFirst({
    where: {
      slug,
      visibility: "PUBLIC",
      // Publicly visible statuses only (`REJECTED` excluded) so a reported store's detail still
      // renders and can be reported / change-requested; the tombstone stays hidden.
      status: { in: [...PUBLIC_VISIBLE_STORE_STATUSES] },
    },
    select: EDITABLE_STORE_SELECT,
  });

  return store ? mapStoreToEditableStore(store) : null;
}

/**
 * Loads the editable shape of a store by id through a supplied client (typically a transaction
 * client), with no visibility filter, so the change-request rebase and the cross-request supersede
 * sweep can re-derive diffs against the store's current state inside the same write transaction.
 * Admin-only surfaces reach it; callers must gate before invoking.
 */
export async function getEditableStoreForRebase(
  client: Prisma.TransactionClient,
  storeId: string,
): Promise<EditableStore | null> {
  const store = await client.store.findUnique({
    where: { id: storeId },
    select: EDITABLE_STORE_SELECT,
  });

  return store ? mapStoreToEditableStore(store) : null;
}

export async function getStoreGovernanceSummary(storeId: string): Promise<StoreGovernanceSummary> {
  const [
    reportCountsRows,
    totalReports,
    openReports,
    changeRequestCountsRows,
    totalChangeRequests,
    recentChangeRequests,
  ] = await Promise.all([
    prisma.storeReport.groupBy({
      by: ["reason"],
      where: { storeId },
      _count: { _all: true },
    }),
    prisma.storeReport.count({ where: { storeId } }),
    prisma.storeReport.count({ where: { storeId, status: "OPEN" } }),
    prisma.storeChangeRequest.groupBy({
      by: ["status"],
      where: { storeId },
      _count: { _all: true },
    }),
    prisma.storeChangeRequest.count({ where: { storeId } }),
    prisma.storeChangeRequest.findMany({
      where: { storeId },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      take: 5,
      select: {
        id: true,
        status: true,
        changes: true,
        updatedAt: true,
      },
    }),
  ]);

  const reportCountMap = new Map(reportCountsRows.map((row) => [row.reason, row._count._all]));
  const changeRequestCountMap = new Map(changeRequestCountsRows.map((row) => [row.status, row._count._all]));

  return {
    reportCounts: REPORT_REASONS.map((reason) => ({ reason, count: reportCountMap.get(reason) ?? 0 })),
    totalReports,
    openReports,
    changeRequestCounts: CHANGE_REQUEST_STATUSES.map((status) => ({
      status,
      count: changeRequestCountMap.get(status) ?? 0,
    })),
    totalChangeRequests,
    recentChangeRequests: recentChangeRequests.map((request) => ({
      id: request.id,
      status: request.status,
      updatedAt: request.updatedAt,
      changedFieldKeys: Object.keys((request.changes as EditableStoreDiff | null) ?? {}),
    })),
  };
}

export async function getStoreGovernanceViewerContext(
  storeId: string,
  userId: string,
): Promise<StoreGovernanceViewerContext> {
  const [openReport, openChangeRequest] = await Promise.all([
    prisma.storeReport.findFirst({
      where: {
        storeId,
        reportedById: userId,
        status: "OPEN",
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        reason: true,
        details: true,
        createdAt: true,
        updatedAt: true,
      },
    }),
    prisma.storeChangeRequest.findFirst({
      where: {
        storeId,
        requestedById: userId,
        status: "PENDING",
      },
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: {
        id: true,
        changes: true,
        comment: true,
        updatedAt: true,
      },
    }),
  ]);

  return {
    openReport,
    openChangeRequest: openChangeRequest
      ? {
          id: openChangeRequest.id,
          changes: (openChangeRequest.changes as EditableStoreDiff | null) ?? {},
          comment: openChangeRequest.comment,
          updatedAt: openChangeRequest.updatedAt,
        }
      : null,
  };
}
