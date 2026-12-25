import { resolveOrderArrivalDueDate } from "./orderDerivedState";

/** The product's own expected window. The parcel's dates never move when the money is needed. */
export type PaymentDueInput = { expectedDeliveryFrom: Date | null; expectedDeliveryTo: Date | null };

/** `month` is `YYYY-MM`. `after` takes every window that starts in a later month. */
export type PaymentDueFilter =
  | { kind: "overdue" }
  | { kind: "none" }
  | { kind: "month"; month: string }
  | { kind: "after"; month: string };

const AFTER_PREFIX = "after-";

const MONTH_PATTERN = /^\d{4}-(?:0[1-9]|1[0-2])$/;

/** First day of the window: when the money should be ready. One date alone is that single day. */
export function resolvePaymentStartDate(payment: PaymentDueInput): Date | null {
  return payment.expectedDeliveryFrom ?? payment.expectedDeliveryTo;
}

/** The window's last day is before today: on the last day itself nothing is overdue yet. */
export function isPaymentOverdue(payment: PaymentDueInput, todayStart: Date): boolean {
  const lastDay = resolveOrderArrivalDueDate(payment);
  return lastDay !== null && lastDay < todayStart;
}

/** `YYYY-MM` for a calendar month (`month` is 1-12), the shape the `due` link parameter takes. */
export function formatPaymentDueMonth({ year, month }: { year: number; month: number }): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`;
}

function monthOf(day: Date): string {
  return formatPaymentDueMonth({ year: day.getUTCFullYear(), month: day.getUTCMonth() + 1 });
}

/**
 * The one rule behind every dated debt figure and the list it links to. A window belongs to the
 * month of its first day, so it never counts in two months. The current month also takes every
 * earlier one; any other month takes only the windows that start in it.
 */
export function matchesPaymentDue(payment: PaymentDueInput, filter: PaymentDueFilter, todayStart: Date): boolean {
  if (filter.kind === "overdue") return isPaymentOverdue(payment, todayStart);
  const start = resolvePaymentStartDate(payment);
  if (filter.kind === "none") return start === null;
  if (start === null) return false;
  const month = monthOf(start);
  if (filter.kind === "after") return month > filter.month;
  return filter.month === monthOf(todayStart) ? month <= filter.month : month === filter.month;
}

/** The `due` link parameter for everything that starts after a month. */
export function formatPaymentDueAfter(month: { year: number; month: number }): string {
  return `${AFTER_PREFIX}${formatPaymentDueMonth(month)}`;
}

/** Reads the `due` link parameter; anything unknown is `null`, which means no filter. */
export function parsePaymentDue(value: string): PaymentDueFilter | null {
  if (value === "overdue" || value === "none") return { kind: value };
  if (value.startsWith(AFTER_PREFIX)) {
    const month = value.slice(AFTER_PREFIX.length);
    return MONTH_PATTERN.test(month) ? { kind: "after", month } : null;
  }
  return MONTH_PATTERN.test(value) ? { kind: "month", month: value } : null;
}
