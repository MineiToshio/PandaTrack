import { z } from "zod";
import { formatCentsForInput, isWholeMajorAmount, isZeroDecimalCurrency } from "@/lib/currency";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { MAX_PAYMENT_AMOUNT } from "@/lib/orders/orderValidation";
import type { ExtractedGroup, ImageIntakeDraft, StoreCandidate } from "./draftSchema";
import { sortDraftProductsNaturally } from "./naturalSort";
import { findProductsNeedingReferenceSheet, formatReferenceHost } from "./referenceProductNaming";

/** One product ready to seed a form row. Its quantity is always 1: the reading already expands lots. */
export type IntakeFillItem = {
  name: string;
  /** `null` when the photos never priced this product on its own. */
  unitPriceMinor: number | null;
  productTypeKey: string | null;
};

export type IntakeFillPayment = {
  amountMinor: number;
  /** `null` when the photos give no day: it counts as paid on the purchase day. */
  dateIso: string | null;
};

export type IntakeFillPaid =
  | {
      kind: "single";
      /** `null` when an amount could not be read or cannot be added up. See `unreadable`. */
      amountMinor: number | null;
      /** The amounts as read, when they do not make one payment on their own. */
      unreadable?: string;
      dateIso: string | null;
      /** A read day falls outside the purchase, so the collector has to give one. */
      isDateInvalid: boolean;
      /** How many payments of the photos this one adds up. */
      count: number;
    }
  | { kind: "dated"; payments: IntakeFillPayment[] };

/** Something the reading was not sure about, told next to the products. */
export type IntakeNotice =
  | { kind: "doubtful" | "notNameable" | "openRange"; phrase: string }
  | { kind: "evenSplit"; phrase: string; totalMinor: number }
  | { kind: "reference"; host: string; url: string; name: string; isHostOnly: boolean };

/** A draft as the order form can show it. */
export type IntakeFill = {
  store: { matchedStoreId: string | null; name: string | null; phone: string | null; candidates: StoreCandidate[] };
  currency: { code: string | null; isAssumed: boolean };
  /** `null` when the photos give no usable day. */
  orderDate: { iso: string | null; isAssumed: boolean };
  window: { fromIso: string | null; toIso: string | null };
  totalMinor: number | null;
  /** The read total is not the sum of the prices, so it stands on its own. */
  isTotalFixed: boolean;
  shippingMinor: number | null;
  items: IntakeFillItem[];
  paid: IntakeFillPaid | null;
  notices: IntakeNotice[];
};

const readIsoDay = (value: string | null | undefined): string | null => z.iso.date().safeParse(value).data ?? null;

/** Keeps a fractional reading visible for correction even in a whole-unit currency. */
export function formatPhotoAmount(minor: number, currency: string): string {
  return formatCentsForInput(minor, isWholeMajorAmount(minor) ? currency : "");
}

/** Reformats an amount for another currency, keeping unsupported fractions available for correction. */
export function reformatPhotoInput(raw: string, currency: string): string {
  const minor = parseDecimalToMinorUnits(raw);
  return minor === null ? raw : formatPhotoAmount(minor, currency);
}

/**
 * Payments of one same day are one payment. Payments of different days stay apart, because adding them
 * up would lose when each was made. One bad day or amount sends them all to review as a single one: no
 * payment may hide another's problem.
 */
function readPaid(draft: ImageIntakeDraft, orderDateIso: string | null, todayIso: string): IntakeFillPaid | null {
  const { payments } = draft;
  if (!payments.length) return null;
  const currency = draft.currency.value ?? "";
  const days = payments.flatMap(({ paidAt }) => paidAt.value ?? []);
  const isDateInvalid = days.some(
    (day) => readIsoDay(day) === null || day > todayIso || (orderDateIso !== null && day < orderDateIso),
  );
  const amounts = payments.map(({ amount }) => amount.value);
  const canAddUp = amounts.every(
    (amount) =>
      amount !== null &&
      amount > 0 &&
      amount <= MAX_PAYMENT_AMOUNT &&
      (!isZeroDecimalCurrency(currency) || isWholeMajorAmount(amount)),
  );
  const resolvedDays = new Set(payments.map(({ paidAt }) => paidAt.value ?? orderDateIso));
  if (canAddUp && !isDateInvalid && resolvedDays.size > 1)
    return {
      kind: "dated",
      payments: payments.map(({ amount, paidAt }) => ({ amountMinor: amount.value ?? 0, dateIso: paidAt.value })),
    };
  const amountMinor =
    amounts.length === 1 ? amounts[0] : canAddUp ? amounts.reduce<number>((sum, a) => sum + (a ?? 0), 0) : null;
  return {
    kind: "single",
    amountMinor,
    unreadable:
      amountMinor === null
        ? amounts.map((amount) => (amount === null ? "?" : formatPhotoAmount(amount, currency))).join(" + ")
        : undefined,
    dateIso: isDateInvalid ? null : (days.sort().at(-1) ?? null),
    isDateInvalid,
    count: payments.length,
  };
}

function readNotices(draft: ImageIntakeDraft): IntakeNotice[] {
  const unevenPhrases = new Set(
    draft.warnings.filter(({ code }) => code === "price-split-uneven").map(({ detail }) => detail),
  );
  const groupNotice = (group: ExtractedGroup): IntakeNotice[] => {
    const phrase = group.sourcePhrase;
    const notices: IntakeNotice[] = [];
    if (group.reason === "not-nameable") notices.push({ kind: "notNameable", phrase });
    else if (group.doubtful) notices.push({ kind: "doubtful", phrase });
    else if (group.reason === "open-range") notices.push({ kind: "openRange", phrase });
    if (unevenPhrases.has(phrase))
      notices.push({
        kind: "evenSplit",
        phrase,
        totalMinor: group.products.reduce((sum, { unitPrice }) => sum + (unitPrice ?? 0), 0),
      });
    return notices;
  };
  return [
    ...draft.groups.flatMap(groupNotice),
    ...findProductsNeedingReferenceSheet(draft.groups).map(({ referenceUrl, name, reason }): IntakeNotice => ({
      kind: "reference",
      host: formatReferenceHost(referenceUrl),
      url: referenceUrl,
      name,
      isHostOnly: reason === "host-only-name",
    })),
  ];
}

/**
 * Turns a reading into what the order form shows.
 *
 * `photoCount` decides the order of the products: one photo keeps its own, several are sorted by name,
 * because the same list spread over many captures arrives shuffled. A product known only by the address
 * of its link comes without a name, so saving asks for one instead of storing a web address.
 */
export function deriveIntakeFill(
  rawDraft: ImageIntakeDraft,
  { photoCount, todayIso }: { photoCount: number; todayIso: string },
): IntakeFill {
  const draft = photoCount > 1 ? sortDraftProductsNaturally(rawDraft) : rawDraft;
  const hostOnly = new Set(
    findProductsNeedingReferenceSheet(draft.groups)
      .filter(({ reason }) => reason === "host-only-name")
      .map(({ groupIndex, productIndex }) => `${groupIndex}:${productIndex}`),
  );
  const items = draft.groups.flatMap((group, groupIndex) =>
    group.products.map((product, productIndex) => ({
      name: hostOnly.has(`${groupIndex}:${productIndex}`) ? "" : product.name,
      unitPriceMinor: product.unitPrice,
      productTypeKey: product.suggestedProductTypeKey,
    })),
  );
  const totalMinor = draft.totalCost.value;
  const orderDateIso = readIsoDay(draft.orderDate.value);
  return {
    store: {
      matchedStoreId: draft.store.matchedStoreId,
      name: draft.store.name.value?.trim() || null,
      phone: draft.store.phone.value?.trim() || null,
      candidates: draft.store.candidates,
    },
    currency: { code: draft.currency.value, isAssumed: draft.currency.source !== "read" },
    orderDate: { iso: orderDateIso, isAssumed: orderDateIso === null || draft.orderDate.source !== "read" },
    window: {
      fromIso: readIsoDay(draft.delivery?.expectedFrom.value),
      toIso: readIsoDay(draft.delivery?.expectedTo.value),
    },
    totalMinor,
    isTotalFixed:
      totalMinor !== null &&
      (items.some(({ unitPriceMinor }) => unitPriceMinor === null) ||
        items.reduce((sum, { unitPriceMinor }) => sum + (unitPriceMinor ?? 0), 0) !== totalMinor),
    shippingMinor: draft.delivery?.cost.value || null,
    items,
    paid: readPaid(draft, orderDateIso, todayIso),
    notices: readNotices(draft),
  };
}
