import { getTodayStart } from "@/lib/data/dashboard/dashboardPeriods";

/**
 * Whether a civil day the server sent is still the collector's today, by the zone of their profile.
 * It only confirms the server's day, never replaces it: a device with a wrong clock says no.
 */
export function isCollectorToday(day: Date, timeZone: string | null): boolean {
  return getTodayStart(new Date(), timeZone).getTime() === day.getTime();
}
