import { getOverdueDays } from "@/lib/arrivalWindow";

/**
 * Deliveries-local re-export. The formatting itself lives in `@/lib/arrivalWindow` since the
 * orders list renders the same window in the same row shape; this file stays so the deliveries
 * subtree keeps importing from its own `_utils` as `project-structure.mdc` expects.
 */
export { formatArrivalWindow, formatShortDate } from "@/lib/arrivalWindow";

type DeliveryDates = {
  deliveryDate: Date;
  receivedDate: Date | null;
};

/** Late from the day after the last expected one, or after the only one when there is a single day. */
export function getDeliveryOverdueDays(
  window: { expectedArrivalFrom: Date | null; expectedArrivalTo: Date | null },
  today: Date,
): number {
  return getOverdueDays(window.expectedArrivalTo ?? window.expectedArrivalFrom, today);
}

/**
 * An arrival is saved with the dispatch date equal to the arrival one, because nobody was asked for
 * it. Showing it would state something the collector never said.
 */
export function hasKnownDispatchDate({ deliveryDate, receivedDate }: DeliveryDates): boolean {
  return receivedDate?.getTime() !== deliveryDate.getTime();
}
