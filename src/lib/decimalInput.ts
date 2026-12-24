import { getCurrencyDecimals } from "@/lib/currency";

const DEFAULT_DECIMAL_PLACES = 2;
const RATE_DECIMAL_PLACES = 6;

/**
 * Keep unfinished or invalid text visible. While typing, "1,2" can still become "1,234.50".
 * Grouping is unambiguous only with a decimal point and complete groups of three.
 */
function normalizeDecimal(value: string, decimals: number, typing = false): string {
  if (decimals === 0) return value;
  const grouped = new RegExp(`^\\d{1,3}(,\\d{3})+\\.\\d{1,${decimals}}$`);
  if (grouped.test(value)) return value.replaceAll(",", "");
  if (!typing && new RegExp(`^\\d+,\\d{1,${decimals}}$`).test(value)) return value.replace(",", ".");
  return value;
}

function parseDecimal(value: string, decimals: number): number {
  const normalized = normalizeDecimal(value, decimals);
  const pattern = decimals === 0 ? /^\d+$/ : new RegExp(`^\\d+(\\.\\d{1,${decimals}})?$`);
  return pattern.test(normalized) && Number.isFinite(Number(normalized)) ? Number(normalized) : NaN;
}

export function sanitizeDecimalInput(value: string, currencyCode?: string): string {
  return normalizeDecimal(value, currencyCode ? getCurrencyDecimals(currencyCode) : DEFAULT_DECIMAL_PLACES, true);
}

export function sanitizeRateInput(value: string): string {
  return normalizeDecimal(value, RATE_DECIMAL_PLACES, true);
}

export function parseAmountInput(value: string, currencyCode?: string): number {
  return parseDecimal(value.trim(), currencyCode ? getCurrencyDecimals(currencyCode) : DEFAULT_DECIMAL_PLACES);
}

export function isValidPositiveDecimal(value: string, currencyCode?: string): boolean {
  return parseAmountInput(value, currencyCode) > 0;
}

export function isValidNonNegativeDecimal(value: string, currencyCode?: string): boolean {
  return parseAmountInput(value, currencyCode) >= 0;
}

/** NaN deliberately fails numeric schemas, unlike null which means an optional rate was omitted. */
export function parseRateInput(value: string): number {
  // Rates historically allow a leading or trailing point and exact trailing zeros.
  const raw = value
    .trim()
    .replace(/^\.(?=\d)/, "0.")
    .replace(/^(\d+)\.$/, "$1");
  return parseDecimal(raw.replace(/([.,]\d{6})0+$/, "$1"), RATE_DECIMAL_PLACES);
}

export function isValidRate(value: string): boolean {
  return parseRateInput(value) > 0;
}
