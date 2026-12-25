"use client";

import { useState } from "react";
import type { IntakeFill } from "@/lib/imageIntake/intakeFormFill";
import type { ItemRow } from "./OrderItemsGrid";

/** The parts of the form a reading can fill. The product rows are tracked one by one instead. */
export type IntakeField = "store" | "currency" | "date" | "window" | "total" | "paid";

export type FormReading = {
  fill: IntakeFill;
  usageId: string;
  photoCount: number;
  /** Fields whose value came from this reading. */
  filled: ReadonlySet<IntakeField>;
  /** The product rows exactly as this reading left them. */
  rows: ItemRow[];
  /** Rows typed by hand before this reading. The total the photos state does not include them. */
  keptRowIds: ReadonlySet<string>;
  /** Something the photos say was left aside, because the collector had already typed it. */
  hasKeptTyped: boolean;
};

const isSameRow = (left: ItemRow, right: ItemRow | undefined) =>
  right !== undefined &&
  left.name === right.name &&
  left.quantity === right.quantity &&
  left.unitPrice === right.unitPrice &&
  left.productTypeKey === right.productTypeKey;

/**
 * Remembers what the photos filled and what the collector typed, which is all it takes to read again
 * without losing work: a reading may fill an empty field or replace what a previous one brought, never
 * something typed from nothing.
 */
export function useIntakeDraft(initiallyTyped: IntakeField[]) {
  const [reading, setReading] = useState<FormReading | null>(null);
  const [typed, setTyped] = useState<ReadonlySet<IntakeField>>(() => new Set(initiallyTyped));

  function noteTyped(field: IntakeField) {
    setTyped((current) => (current.has(field) ? current : new Set(current).add(field)));
  }

  function record(next: FormReading) {
    setReading(next);
    setTyped((current) => new Set([...current].filter((field) => !next.filled.has(field))));
  }

  const isUntouched = (field: IntakeField) => Boolean(reading?.filled.has(field)) && !typed.has(field);
  const readRowIds: ReadonlySet<string> = new Set(reading?.rows.map(({ rowId }) => rowId));

  return {
    reading,
    readRowIds,
    noteTyped,
    record,
    forget: () => setReading(null),
    canFill: (field: IntakeField) => Boolean(reading?.filled.has(field)) || !typed.has(field),
    /** The field still shows what the photos said. */
    isUntouched,
    isTyped: (field: IntakeField) => typed.has(field),
    isRowUntouched: (row: ItemRow) => {
      const asRead = reading?.rows.find(({ rowId }) => rowId === row.rowId);
      return asRead !== undefined && isSameRow(asRead, row);
    },
    /** Another reading would replace something the collector corrected. */
    hasEdits: (rows: ItemRow[]) =>
      reading !== null &&
      ([...reading.filled].some((field) => typed.has(field)) ||
        reading.rows.some(
          (asRead) =>
            !isSameRow(
              asRead,
              rows.find(({ rowId }) => rowId === asRead.rowId),
            ),
        )),
  };
}
