import { parseAmountInput } from "@/lib/decimalInput";
import { MINOR_UNITS_PER_MAJOR } from "@/lib/currency";

/** Full-string conversion in the currency's input precision, always stored at ×100. */
export function parseDecimalToMinorUnits(value: string | null, currencyCode?: string): number | null {
  if (value === null) return null;
  const minor = Math.round(parseAmountInput(value.trim(), currencyCode) * MINOR_UNITS_PER_MAJOR);
  return Number.isSafeInteger(minor) ? minor : null;
}
