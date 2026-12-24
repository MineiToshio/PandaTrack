import { z } from "zod";
import { formatCentsForInput, isWholeMajorAmount, isZeroDecimalCurrency } from "@/lib/currency";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { MAX_PAYMENT_AMOUNT } from "@/lib/orders/orderValidation";
import { manualDraftSchema, type ImageIntakeDraft } from "./draftSchema";
import { resolveTodayUtcIso } from "./intakeBreakdown";
import { intakeBreakdownSchema } from "./intakeBreakdownContract";

/**
 * Hands the intake review screen's draft, as the collector left it, to the manual order form when
 * they choose "complete by hand" instead of saving straight from the review screen.
 *
 * sessionStorage, not a query param and not a server-side stash: the draft can carry another
 * store's product names and prices, and a URL is copied into browser history, address bars, and
 * server access logs the moment it is used for navigation. A `sessionStorage` entry never leaves
 * the browser, is invisible to the server that renders the manual form, and disappears with the
 * tab even if nothing ever reads it back. It is also never the draft's system of record: the draft
 * itself is a client-only, unsaved concept the moment it exists, and this stash is just the
 * hand-off between two screens that already share that same client, not a second place the draft
 * is kept.
 */
const MANUAL_PREFILL_STORAGE_KEY = "pandatrack:imageIntake:manualPrefill";

/**
 * How long a stashed draft stays claimable. Short on purpose: this only bridges the single
 * navigation from the review screen to the manual form, so a value measured in minutes is already
 * generous. Anything left unclaimed past it is more likely a stale entry from an abandoned tab
 * than a real hand-off still in flight, and reviving it would hand the manual form data the
 * collector never asked to see again.
 */
const MANUAL_PREFILL_TTL_MS = 15 * 60 * 1000;

const reviewSchema = z.object({
  exchangeRate: z.number().positive().nullable(),
  breakdown: intakeBreakdownSchema.optional(),
  fixedTotal: z.boolean().optional(),
  originalTotalMinor: z.number().int().nonnegative().optional(),
  pricesChanged: z.boolean().optional(),
});
export type ManualReview = z.infer<typeof reviewSchema>;

/** Keep a fractional extraction visible for correction even in a whole-unit currency. */
export function formatPhotoAmount(minor: number, currency: string): string {
  return formatCentsForInput(minor, isWholeMajorAmount(minor) ? currency : "");
}

/** Reformat exact amounts on currency changes, keeping unsupported fractions available for correction. */
export function reformatPhotoInput(raw: string, currency: string): string {
  const minor = parseDecimalToMinorUnits(raw);
  return minor === null ? raw : formatPhotoAmount(minor, currency);
}

const manualPrefillEnvelopeSchema = z.object({
  userId: z.string().min(1),
  createdAt: z.number(),
  draft: z.unknown(),
  review: reviewSchema.optional(),
  usageId: z.unknown().optional(),
});

export function clearManualPrefillStash(): void {
  try {
    window.sessionStorage.removeItem(MANUAL_PREFILL_STORAGE_KEY);
  } catch {
    // Storage is best-effort. The owner check still applies on read.
  }
}

/**
 * Stashes the confirmed draft for the manual form's next mount. Best-effort: a write that fails
 * (private browsing, storage disabled, quota exceeded) just means the manual form opens empty,
 * the same outcome as before this hand-off existed, so nothing here needs to surface as an error.
 */
export function writeManualPrefillStash(
  userId: string,
  draft: ImageIntakeDraft,
  usageId?: string,
  review?: ManualReview,
): void {
  try {
    const envelope = { userId, createdAt: Date.now(), draft, usageId, review };
    window.sessionStorage.setItem(MANUAL_PREFILL_STORAGE_KEY, JSON.stringify(envelope));
  } catch {
    // See above: a failed write degrades to "no prefill", never a thrown error on the review screen.
  }
}

/**
 * Reads the stash left by the review screen, if any, and removes it immediately, before the
 * validation below even runs: a second mount of the manual form (back button, a bookmark, a form
 * reset) must never resurface a hand-off that was already consumed, whether or not it turns out to
 * be valid. Nothing here is trusted: the JSON shape, its age, and the draft it carries are all
 * re-validated against the draft contract, allowing product names still to be completed.
 * An expired or malformed envelope never seeds the form.
 */
export function readAndClearManualPrefillStash(
  userId: string,
): { draft: ImageIntakeDraft; usageId?: string; review?: ManualReview } | null {
  try {
    const raw = window.sessionStorage.getItem(MANUAL_PREFILL_STORAGE_KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(MANUAL_PREFILL_STORAGE_KEY);

    const parsed = manualPrefillEnvelopeSchema.safeParse(JSON.parse(raw));
    if (!parsed.success || parsed.data.userId !== userId) return null;
    if (Date.now() - parsed.data.createdAt > MANUAL_PREFILL_TTL_MS) return null;

    const { draft, review } = parsed.data;
    // Older clients stashed the owned draft before payments were part of the contract.
    const result = manualDraftSchema.safeParse(
      draft && typeof draft === "object" && !Array.isArray(draft) && !("payments" in draft)
        ? { ...draft, payments: [] }
        : draft,
    );
    if (!result.success) return null;

    const usageId = z.cuid().safeParse(parsed.data.usageId);
    return { draft: result.data, usageId: usageId.data, review };
  } catch {
    return null;
  }
}

/** One flattened product ready to seed a manual order-form row: quantity is always 1, see below. */
export type ManualPrefillItem = {
  name: string;
  /** Minor units (×100), or `null` when the chat never priced this product individually. */
  unitPriceMinorUnits: number | null;
  /**
   * Catalog category as the collector left it on the review screen, or `null`. Carried across
   * because the manual form has this exact control: dropping it here would make "complete by hand"
   * quietly undo a category the collector had already accepted or corrected. It is safe to carry
   * because the review screen only ever holds keys the live catalog backs.
   */
  productTypeKey: string | null;
};

/** The subset of a confirmed draft the manual order form knows how to prefill. */
export type ManualFormPrefill = {
  /** Only set when the draft's matched store is one of the collector's own orderable stores. */
  storeId: string | null;
  /** ISO calendar day (`YYYY-MM-DD`), or `null` when the draft never resolved one. */
  orderDateIso: string | null;
  currencyCode: string | null;
  totalCostMinorUnits: number | null;
  payment: {
    amountMinor: number | null;
    uncombined?: string;
    dateIso: string | null;
    count: number;
    invalidDate: boolean;
  } | null;
  pricesChanged?: boolean;
  items: ManualPrefillItem[];
};

/**
 * Shapes a confirmed draft into the fields the manual order form actually has controls for.
 * The form records one payment. Keep the full amount and the latest known day, and pass the
 * count so the form explains the consolidation before saving.
 *
 * `availableStoreIds` gates the store hand-off: the draft's `matchedStoreId` is only honoured when
 * it names a store the manual form's own `stores` prop actually lists, so a stale match against a
 * store that was archived (or belongs to a different collector's session) never gets silently
 * selected.
 */
export function deriveManualFormPrefill(
  draft: ImageIntakeDraft,
  availableStoreIds: readonly string[],
): ManualFormPrefill {
  const storeId =
    draft.store.matchedStoreId !== null && availableStoreIds.includes(draft.store.matchedStoreId)
      ? draft.store.matchedStoreId
      : null;

  // Every product in a confirmed draft already carries quantity 1: the breakdown engine expands a
  // lot phrase into one row per unit upstream, so flattening groups here needs no re-aggregation.
  const items: ManualPrefillItem[] = draft.groups.flatMap((group) =>
    group.products.map((product) => ({
      name: product.name,
      unitPriceMinorUnits: product.unitPrice,
      productTypeKey: product.suggestedProductTypeKey,
    })),
  );

  const { payments } = draft;
  const orderDateIso = z.iso.date().safeParse(draft.orderDate.value).data ?? null;
  const today = resolveTodayUtcIso();
  const currency = draft.currency.value ?? "";
  // Older handoffs bypassed review validation. Never let one row hide another's bad day or fraction.
  const dates = payments.flatMap(({ paidAt }) => paidAt.value ?? []);
  const invalidDate = dates.some(
    (day) => !z.iso.date().safeParse(day).success || day > today || (orderDateIso !== null && day < orderDateIso),
  );
  const amounts = payments.map(({ amount }) => amount.value);
  const canCombine = amounts.every(
    (amount): amount is number =>
      amount !== null &&
      amount > 0 &&
      amount <= MAX_PAYMENT_AMOUNT &&
      (!isZeroDecimalCurrency(currency) || isWholeMajorAmount(amount)),
  );
  const amountMinor =
    amounts.length === 1 ? amounts[0] : canCombine ? amounts.reduce((sum, amount) => sum + amount, 0) : null;
  return {
    storeId,
    payment: payments.length
      ? {
          amountMinor,
          uncombined:
            amountMinor === null && amounts.length > 1
              ? amounts.map((amount) => (amount === null ? "?" : formatPhotoAmount(amount, currency))).join(" + ")
              : undefined,
          dateIso: invalidDate ? null : (dates.sort().at(-1) ?? null),
          count: payments.length,
          invalidDate,
        }
      : null,
    orderDateIso,
    currencyCode: draft.currency.value,
    totalCostMinorUnits: draft.totalCost.value,
    items,
  };
}
