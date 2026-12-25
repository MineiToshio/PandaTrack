"use client";

import { Pencil, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import FieldErrorMsg from "@/components/core/FieldErrorMsg";
import { cn } from "@/lib/styles";
import { getStoreProductTypeIcon } from "@/lib/catalog/storeProductTypeIcons";
import { parseDecimalToMinorUnits } from "@/lib/money/parseDecimalToMinorUnits";
import { formatAmount } from "@/lib/currency";
import { type ItemRow, type ItemRowErrors, type PaidCells, createEmptyRow } from "./OrderItemsGrid";
import OrderAddProductSheet, { type PaidSheetConfig, type ProductFormValue } from "./OrderAddProductSheet";

type Props = {
  rows: ItemRow[];
  onChange: (next: ItemRow[]) => void;
  currencyCode: string;
  productTypeKeys: string[];
  tProductTypes: (key: string) => string;
  nextRowId: () => string;
  /** Forwarded to the edit sheet; see `OrderAddProductSheet`. */
  showQuantity?: boolean;
  /** Forwarded to the sheet; see `OrderAddProductSheet`. */
  priceRequired?: boolean;
  /** Same shape as `OrderItemsGrid`. The compact row names its money errors, the ones a list can point at. */
  itemErrors?: Record<string, ItemRowErrors>;
  /** Shows what was paid on each row and lets the sheet change it. */
  paid?: PaidCells & Pick<PaidSheetConfig, "helper" | "follow">;
  /** Compact intake composition; manual forms keep their card rows and add button. */
  compact?: boolean;
  showAddButton?: boolean;
  /** Intake removes empty groups instead of retaining a hidden placeholder after deletion. */
  keepEmptyRow?: boolean;
  onCategoryPicked?: (rowId: string) => void;
  renderRowAction?: (row: ItemRow) => ReactNode;
  /** Opt-in review rows own the full outline, including their trailing actions. */
  containRowActions?: boolean;
  formatPrice?: (minorUnits: number) => string;
};

export default function OrderItemsMobileList({
  rows,
  onChange,
  currencyCode,
  productTypeKeys,
  tProductTypes,
  nextRowId,
  showQuantity = true,
  priceRequired = false,
  itemErrors = {},
  paid,
  compact = false,
  showAddButton = true,
  keepEmptyRow = true,
  onCategoryPicked,
  renderRowAction,
  containRowActions = false,
  formatPrice,
}: Props) {
  const t = useTranslations("orders.create");
  const tAdd = useTranslations("orders.create.addProduct");

  const [sheet, setSheet] = useState<{ open: boolean; rowId: string | null }>({ open: false, rowId: null });

  // A blank form starts with a placeholder. Every imported row is an actual product.
  const placeholder = keepEmptyRow ? rows.find((row) => !row.name.trim() && !row.unitPrice.trim()) : undefined;
  const visibleRows = rows.filter((row) => row !== placeholder);

  const handleAdd = (val: ProductFormValue) => {
    const newRow: ItemRow = {
      rowId: nextRowId(),
      name: val.name,
      quantity: val.quantity,
      unitPrice: val.unitPrice,
      productTypeKey: val.productTypeKey,
    };
    onChange(
      placeholder
        ? rows.map((row) => (row === placeholder ? { ...newRow, rowId: row.rowId } : row))
        : [...rows, newRow],
    );
    if (val.paid !== undefined) paid?.onChange(placeholder?.rowId ?? newRow.rowId, val.paid);
  };

  const handleEdit = (rowId: string, val: ProductFormValue) => {
    onChange(
      rows.map((r) =>
        r.rowId === rowId
          ? {
              ...r,
              name: val.name,
              quantity: val.quantity,
              unitPrice: val.unitPrice,
              productTypeKey: val.productTypeKey,
            }
          : r,
      ),
    );
    if (val.paid !== undefined) paid?.onChange(rowId, val.paid);
  };

  const handleDelete = (rowId: string) => {
    const next = rows.filter((r) => r.rowId !== rowId);
    if (next.length === 0 && keepEmptyRow) {
      onChange([createEmptyRow(nextRowId())]);
    } else {
      onChange(next);
    }
  };

  const editingRow = sheet.rowId ? rows.find((r) => r.rowId === sheet.rowId) : null;
  const initialForSheet: ProductFormValue | undefined = editingRow
    ? {
        name: editingRow.name,
        quantity: editingRow.quantity,
        unitPrice: editingRow.unitPrice,
        productTypeKey: editingRow.productTypeKey,
      }
    : undefined;

  return (
    <div className="space-y-2.5">
      {visibleRows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {visibleRows.map((row) => {
            const Icon = row.productTypeKey ? getStoreProductTypeIcon(row.productTypeKey) : null;
            const qty = parseInt(row.quantity, 10) || 1;
            const priceCents = parseDecimalToMinorUnits(row.unitPrice, currencyCode);
            const priceLabel =
              priceCents != null ? (formatPrice?.(priceCents) ?? formatAmount(priceCents, currencyCode)) : null;
            const priceError = itemErrors[row.rowId]?.unitPrice ?? itemErrors[row.rowId]?.paid;
            const paidCents = paid ? parseDecimalToMinorUnits(paid.values[row.rowId] ?? "", currencyCode) : null;
            const paidShare = paid?.shares[row.rowId];
            const priceErrorId = `item-price-error-${row.rowId}`;
            const rowBody = (
              <>
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px]",
                    "[color:var(--text-muted)] [background:color-mix(in_oklch,var(--text-primary)_5%,transparent)]",
                    "[&_svg]:h-[14px] [&_svg]:w-[14px]",
                  )}
                >
                  {Icon ? <Icon /> : null}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--text-primary)]">
                    {row.name.trim() || (compact ? tAdd("namePlaceholder") : tAdd("unnamed"))}
                  </span>
                  <span className="text-[11px] [color:var(--text-muted)]">
                    {/* "×1" on every row is noise where quantity is fixed at one by construction. */}
                    {showQuantity ? `×${qty}${priceLabel ? ` · ${priceLabel}` : ""}` : (priceLabel ?? "")}
                    {paidCents
                      ? ` · ${tAdd("paidMeta", { amount: formatAmount(paidCents, currencyCode) })}${paidShare ? ` (${paidShare})` : ""}`
                      : ""}
                  </span>
                </span>
              </>
            );

            return (
              <li
                key={row.rowId}
                className={cn(
                  "flex flex-wrap items-stretch gap-1.5",
                  containRowActions && "items-center rounded-[var(--radius-lg)] border pr-1",
                  containRowActions && (priceError ? "border-destructive" : "border-border"),
                )}
              >
                <button
                  type="button"
                  onClick={() => setSheet({ open: true, rowId: row.rowId })}
                  aria-describedby={priceError ? priceErrorId : undefined}
                  data-invalid={priceError ? "true" : undefined}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-2.5 py-2.5 text-left",
                    containRowActions
                      ? "min-h-11"
                      : compact
                        ? "[border-bottom:1px_solid_var(--border)]"
                        : cn(
                            "[background:var(--surface)]",
                            priceError ? "[border:1px_solid_var(--destructive)]" : "[border:1px_solid_var(--border)]",
                          ),
                    "hover:[background:color-mix(in_oklch,var(--text-primary)_3%,transparent)]",
                    "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
                  )}
                >
                  {rowBody}
                  <Pencil size={14} className="shrink-0 [color:var(--text-muted)]" aria-label={tAdd("editAria")} />
                </button>
                {renderRowAction?.(row)}
                {priceError && (
                  <FieldErrorMsg id={priceErrorId} className={cn("basis-full px-2.5", containRowActions && "pb-2")}>
                    {priceError}
                  </FieldErrorMsg>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {showAddButton && (
        <Button
          type="button"
          variant="tonal"
          size="sm"
          fullWidth
          leadingIcon={<Plus size={14} aria-hidden />}
          onClick={() => setSheet({ open: true, rowId: null })}
        >
          {t("addProductButton")}
        </Button>
      )}

      <OrderAddProductSheet
        showQuantity={showQuantity}
        priceRequired={priceRequired}
        open={sheet.open}
        onOpenChange={(o) => setSheet({ open: o, rowId: o ? sheet.rowId : null })}
        mode={editingRow ? "edit" : "create"}
        initial={initialForSheet}
        productTypeKeys={productTypeKeys}
        tProductTypes={tProductTypes}
        currencyCode={currencyCode}
        paid={
          paid && !paid.readOnly
            ? {
                value: editingRow ? (paid.values[editingRow.rowId] ?? "") : "",
                helper: paid.helper,
                follow: paid.follow,
              }
            : undefined
        }
        onCategoryConfirmed={editingRow ? () => onCategoryPicked?.(editingRow.rowId) : undefined}
        onSubmit={(val) => {
          if (editingRow) handleEdit(editingRow.rowId, val);
          else handleAdd(val);
        }}
        onDelete={editingRow ? () => handleDelete(editingRow.rowId) : undefined}
      />
    </div>
  );
}
