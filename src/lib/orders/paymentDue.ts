import { resolveOrderArrivalDueDate } from "./orderDerivedState";

/** The product's own expected window. The parcel's dates never move when the money is needed. */
export type PaymentDueInput = { expectedDeliveryFrom: Date | null; expectedDeliveryTo: Date | null };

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
 * The one rule behind every monthly debt figure and the list it links to. A window belongs to the
 * month of its first day, so it never counts in two months. The current month also takes every
 * earlier one; any other month takes only the windows that start in it.
 */
export function matchesPaymentDue(payment: PaymentDueInput, dueMonth: string, todayStart: Date): boolean {
  const start = resolvePaymentStartDate(payment);
  if (start === null) return false;
  const month = monthOf(start);
  return dueMonth === monthOf(todayStart) ? month <= dueMonth : month === dueMonth;
}

/** Whether the `due` link parameter is a real month; anything else means no filter. */
export function isPaymentDueMonth(value: string): boolean {
  return MONTH_PATTERN.test(value);
}
