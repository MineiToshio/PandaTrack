"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { formatAmountSymbolOnly, formatCentsForInput } from "@/lib/currency";
import { reformatPhotoInput } from "@/lib/imageIntake/intakeFormFill";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import type { SplitProduct } from "../../_utils/initialPaymentSplit";
import {
  fillPaidColumn,
  isPaidColumnExact,
  paidShare,
  parsePaidPercent,
  resolvePaidRows,
  resolvePaidTarget,
  splitDatedPayments,
  type DatedPayment,
  type PaidChoice,
} from "../../_utils/paidColumn";

/** What the collector last did to say how much they paid. */
export type PaidEntry =
  | { kind: "preset"; percent: number }
  | { kind: "free"; unit: "percent" | "amount"; text: string }
  | { kind: "custom"; cells: Record<string, string> }
  | { kind: "dated"; payments: DatedPayment[] };

export const NOTHING_PAID: PaidEntry = { kind: "preset", percent: 0 };

type PaidLine = { id: string; amountMinor: number };

/**
 * The Paid column of a new purchase. Its cells are derived from the choice, so they follow every price,
 * quantity and row without anything to keep in step. The first cell typed by hand freezes what is on
 * screen and from then on nothing else moves it.
 */
export function usePaidColumn({
  products,
  rowIds,
  totalMinor,
  currency,
}: {
  products: SplitProduct[];
  /** Every row on screen, also the blank ones that are not products yet. */
  rowIds: string[];
  totalMinor: number;
  currency: string;
}) {
  const t = useTranslations("orders.products.form");
  const tValidation = useTranslations("orders.validation");
  const locale = useLocale();
  const [entry, setEntry] = useState<PaidEntry>(NOTHING_PAID);

  const money = (minor: number) => (currency ? formatAmountSymbolOnly(minor, currency, locale) : String(minor / 100));
  const rows = resolvePaidRows(products, totalMinor, currency);
  const capacity = new Map(rows.map(({ id, lineTotalMinor }) => [id, lineTotalMinor]));
  const capacityTotal = rows.reduce((sum, { lineTotalMinor }) => sum + lineTotalMinor, 0);

  const isFreeBlank = entry.kind === "free" && !entry.text.trim();
  const freeValue =
    entry.kind !== "free" || isFreeBlank
      ? null
      : entry.unit === "percent"
        ? parsePaidPercent(entry.text)
        : parseDecimalToMinorUnits(entry.text, currency);
  let choice: PaidChoice = { kind: "percent", value: 0 };
  if (entry.kind === "preset") choice = { kind: "percent", value: entry.percent };
  else if (entry.kind === "custom") choice = { kind: "custom" };
  else if (entry.kind === "free" && freeValue !== null)
    choice =
      entry.unit === "percent" ? { kind: "percent", value: freeValue } : { kind: "amount", amountMinor: freeValue };

  const dated = entry.kind === "dated" ? splitDatedPayments(entry.payments, rows, currency) : null;
  const filled = dated?.cells ?? fillPaidColumn(rows, choice, currency);
  const cells: Record<string, string> = {};
  const amounts: Record<string, number | null> = {};
  for (const { id } of rows) {
    if (entry.kind === "custom") {
      cells[id] = entry.cells[id] ?? "";
      amounts[id] = cells[id].trim() ? parseDecimalToMinorUnits(cells[id], currency) : 0;
    } else {
      amounts[id] = filled[id] ?? 0;
      cells[id] = amounts[id] ? formatCentsForInput(amounts[id], currency) : "";
    }
  }

  const percentFormat = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const shares: Record<string, string> = {};
  const rowErrors: Record<string, string> = {};
  for (const { id, lineTotalMinor } of rows) {
    const share = paidShare(amounts[id] ?? 0, lineTotalMinor);
    if (share !== null) shares[id] = percentFormat.format(share / 100);
    if (entry.kind !== "custom") continue;
    const amount = amounts[id];
    if (amount === null) rowErrors[id] = tValidation("paidInvalid");
    else if (amount > (capacity.get(id) ?? 0)) {
      const hasPrice = products.some(({ key, unitPrice }) => key === id && unitPrice !== null);
      rowErrors[id] =
        lineTotalMinor > 0 || hasPrice
          ? tValidation("paidOverPrice", { amount: money(lineTotalMinor) })
          : tValidation("paidNeedsPrice");
    }
  }

  // A payment typed on a row that is still blank stays in sight: saving would drop it with the row.
  if (entry.kind === "custom")
    for (const id of rowIds) {
      if (capacity.has(id)) continue;
      cells[id] = entry.cells[id] ?? "";
      if (!cells[id].trim()) continue;
      const amount = parseDecimalToMinorUnits(cells[id], currency);
      if (amount === null) rowErrors[id] = tValidation("paidInvalid");
      else if (amount > 0) rowErrors[id] = tValidation("paidNeedsPrice");
    }

  const datedTotal = entry.kind === "dated" ? entry.payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0) : 0;
  const paidMinor =
    entry.kind === "dated"
      ? datedTotal
      : (resolvePaidTarget(choice, capacityTotal, currency) ??
        Object.values(amounts).reduce<number>((sum, amount) => sum + (amount ?? 0), 0));

  let error: string | undefined;
  if (entry.kind === "free" && !isFreeBlank && freeValue === null)
    error = entry.unit === "percent" ? tValidation("paidPercentInvalid") : tValidation("paidInvalid");
  else if ((choice.kind === "amount" || entry.kind === "dated") && paidMinor > capacityTotal)
    error = tValidation("paidOverTotal", { amount: money(capacityTotal) });
  // Another currency can leave the dated amounts without a valid split, such as cents in yen.
  else if (entry.kind === "dated" && !dated) error = tValidation("paidInvalid");

  const lines: PaidLine[] = rows.flatMap(({ id }) => {
    const amountMinor = amounts[id] ?? 0;
    return amountMinor > 0 ? [{ id, amountMinor }] : [];
  });
  /** Several dated payments state their split only when, together, they pay for everything. */
  const isExact =
    entry.kind === "dated"
      ? isPaidColumnExact({ kind: "amount", amountMinor: datedTotal }, rows, datedTotal)
      : isPaidColumnExact(choice, rows, paidMinor);

  function changeCell(rowId: string, value: string) {
    const next = { ...cells, [rowId]: value };
    setEntry(Object.values(next).some((cell) => cell.trim()) ? { kind: "custom", cells: next } : NOTHING_PAID);
  }

  function changeCurrency(next: string) {
    if (entry.kind === "free" && entry.unit === "amount")
      setEntry({ ...entry, text: reformatPhotoInput(entry.text, next) });
    else if (entry.kind === "custom")
      setEntry({
        kind: "custom",
        cells: Object.fromEntries(Object.entries(entry.cells).map(([id, raw]) => [id, reformatPhotoInput(raw, next)])),
      });
  }

  const isPercent = choice.kind === "percent" && choice.value > 0;
  const sheetHelper = isPercent
    ? t("paidFromPercent", { percent: percentFormat.format(choice.kind === "percent" ? choice.value / 100 : 0) })
    : choice.kind === "amount" && choice.amountMinor > 0
      ? t("paidFromAmount", { amount: money(choice.amountMinor) })
      : t("paidHelper");
  const followPrice = (lineTotalMinor: number) => {
    const share = resolvePaidTarget(choice, lineTotalMinor, currency);
    return share ? formatCentsForInput(share, currency) : "";
  };

  return {
    entry,
    setEntry,
    changeCell,
    changeCurrency,
    cells,
    shares,
    rowErrors,
    error,
    paidMinor: error ? 0 : paidMinor,
    lines,
    datedLines: dated?.lines ?? null,
    isExact,
    sheetHelper,
    /** Only a percentage follows the price inside the product sheet; an amount depends on every row. */
    followPrice: isPercent ? followPrice : undefined,
  };
}
