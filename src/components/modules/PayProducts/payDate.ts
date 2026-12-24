import { formatDomainDate, formatDomainShortDate, utcDomainDateToLocal } from "@/lib/domainDate";

/** A civil day as the server sends it (`yyyy-mm-dd`), pinned to UTC midnight like every domain date. */
export function civilDayToDomainDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

/** The same day for the calendar, which works in local midnights. */
export function civilDayToPickerDate(day: string): Date {
  return utcDomainDateToLocal(civilDayToDomainDate(day));
}

/** "23 dic", with the year only when it is not the current one. */
export function formatPaymentDay(day: string, today: string, locale: string): string {
  const date = civilDayToDomainDate(day);
  return day.slice(0, 4) === today.slice(0, 4) ? formatDomainShortDate(date, locale) : formatDomainDate(date, locale);
}
