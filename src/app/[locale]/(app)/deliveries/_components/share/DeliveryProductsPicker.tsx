"use client";

import { useMemo } from "react";
import { Check, CornerDownLeft, Info, Truck, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Input from "@/components/core/Input";
import StatusChip from "@/components/core/StatusChip";
import { getStoreProductTypeIcon } from "@/lib/catalog/storeProductTypeIcons";
import { formatDomainDate } from "@/lib/domainDate";
import { foldSearchText } from "@/lib/strings/foldSearchText";
import { cn } from "@/lib/styles";
import type { EligibleProduct, EligibleProductsGroup } from "@/lib/data/deliveries/deliveryQueries";

type DeliveryProductsPickerProps = {
  groups: EligibleProductsGroup[];
  selectedIds: string[];
  onToggleProduct: (productId: string) => void;
  query: string;
  onQueryChange: (next: string) => void;
  /**
   * Edit mode: ids currently linked to the delivery. Selected-current items show the
   * "En esta entrega" chip; deselected-current rows tint warning with the linked-product notice.
   */
  currentIds?: string[];
  /**
   * Set when correcting an arrival: the payment it recorded for each product, already formatted.
   * Taking a product out removes exactly that, so its row says so before anything is saved.
   */
  arrivalPaymentLabels?: Record<string, string>;
  /** Restores the initial selection (create-mode footer "Deshacer"). */
  onUndo?: () => void;
  /** DOM id for the search input (the `/` shortcut focuses it). */
  searchInputId?: string;
};

/**
 * Shared eligible-product selector for creating and editing a delivery. One checkbox
 * per product, accent-folded search and per-product state chips.
 */
export default function DeliveryProductsPicker({
  groups,
  selectedIds,
  onToggleProduct,
  query,
  onQueryChange,
  currentIds,
  arrivalPaymentLabels,
  onUndo,
  searchInputId,
}: DeliveryProductsPickerProps) {
  const t = useTranslations("deliveries");
  const locale = useLocale();
  const isEditMode = currentIds != null;
  const isArrival = arrivalPaymentLabels != null;
  const currentIdSet = useMemo(() => new Set(currentIds ?? []), [currentIds]);

  const foldedQuery = useMemo(() => foldSearchText(query), [query]);
  const visibleProducts = useMemo(
    () =>
      groups
        .flatMap((group) => group.products)
        .filter((product) => !foldedQuery || foldSearchText(product.orderItemName).includes(foldedQuery)),
    [groups, foldedQuery],
  );

  function formatDate(date: Date) {
    return formatDomainDate(date, locale, { day: "numeric", month: "short", year: "2-digit" });
  }

  return (
    <div className="space-y-3.5">
      <Input
        id={searchInputId}
        type="search"
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        placeholder={t("create.products.searchPlaceholder")}
        aria-label={t("create.products.searchAriaLabel")}
      />

      {visibleProducts.length === 0 && foldedQuery ? (
        <p className="text-[13px] [color:var(--text-muted)]">{t("create.products.noMatches", { query })}</p>
      ) : (
        <ul
          role="list"
          className="flex flex-col rounded-xl px-1.5 py-1 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]"
        >
          {visibleProducts.map((product) => {
            const isSelected = selectedIds.includes(product.orderItemId);
            const isCurrent = currentIdSet.has(product.orderItemId);
            const isBeingRemoved = isEditMode && isCurrent && !isSelected;
            const paymentLabel = arrivalPaymentLabels?.[product.orderItemId];
            const ItemIcon = getStoreProductTypeIcon(product.productTypeKey ?? "");

            return (
              <li key={product.orderItemId}>
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={isSelected}
                  onClick={() => onToggleProduct(product.orderItemId)}
                  className={cn(
                    "grid w-full [grid-template-columns:18px_32px_minmax(0,1fr)_44px] items-center gap-3 rounded-[10px] px-2 py-2 text-left transition-colors",
                    "hover:[background:color-mix(in_oklch,var(--text-primary)_3%,transparent)]",
                    isBeingRemoved && "[background:color-mix(in_oklch,var(--warning)_6%,transparent)]",
                  )}
                >
                  <CheckBox checked={isSelected} />
                  <span
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] [color:var(--accent-cool)] [background:color-mix(in_oklch,var(--accent-cool)_10%,transparent)]"
                    aria-hidden
                  >
                    <ItemIcon width={14} height={14} />
                  </span>
                  <span className="flex min-w-0 flex-col items-start gap-1">
                    <span className="w-full min-w-0 text-[13.5px] leading-snug break-words [color:var(--text-primary)]">
                      {product.orderItemName}
                    </span>
                    <span className="text-[12px] [color:var(--text-muted)]">
                      {t("detail.products.purchased", { date: formatDate(product.orderDate) })}
                    </span>
                    {isBeingRemoved ? (
                      <span className="flex items-start gap-1 text-[12px] [color:var(--warning)]">
                        <CornerDownLeft size={11} aria-hidden className="mt-1 shrink-0" />
                        <span>
                          {t.rich(
                            paymentLabel
                              ? "correct.products.removalNoticeWithPayment"
                              : isArrival
                                ? "correct.products.removalNotice"
                                : "edit.products.removalNotice",
                            {
                              amount: paymentLabel ?? "",
                              strong: (chunks) => (
                                <strong className="[font-weight:var(--font-weight-title)]">{chunks}</strong>
                              ),
                            },
                          )}
                        </span>
                      </span>
                    ) : isEditMode && isCurrent ? (
                      <StatusChip
                        kind="info"
                        icon={<Truck size={14} aria-hidden />}
                        label={t("edit.products.inThisDelivery")}
                        size="sm"
                      />
                    ) : (
                      <StatusChip
                        kind="itemDeliveryState"
                        value={product.deliveryState === "ARRIVED_AT_STORE" ? "ARRIVED_AT_STORE" : "NONE"}
                        size="sm"
                      />
                    )}
                  </span>
                  <span className="text-right text-[12.5px] [color:var(--text-secondary)] tabular-nums">
                    ×{product.quantity}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <p className="flex items-start gap-1.5 text-[12px] [color:var(--text-muted)]">
        <Info size={12} aria-hidden className="mt-0.5 shrink-0" />
        {t(isArrival ? "correct.products.note" : isEditMode ? "edit.products.note" : "create.products.note")}
      </p>

      <div className="flex items-center justify-between gap-3">
        <span className="text-[12.5px] [color:var(--text-muted)]" aria-live="polite">
          {t("create.products.selectedCount", { count: selectedIds.length })}
        </span>
        {onUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="inline-flex items-center gap-1.5 text-[12.5px] [font-weight:var(--font-weight-medium-body)] [color:var(--accent)] hover:underline"
          >
            <Undo2 size={13} aria-hidden />
            {t("create.products.undo")}
          </button>
        )}
      </div>
    </div>
  );
}

/** Demo `.check` — 18px rounded square that fills with the accent when checked. */
function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex size-[18px] shrink-0 items-center justify-center rounded-[5px] transition-colors",
        checked
          ? "[color:var(--text-on-accent)] [background:var(--accent)]"
          : "[background:transparent] [border:1.5px_solid_var(--border-strong)]",
      )}
    >
      {checked && <Check size={12} strokeWidth={3} aria-hidden />}
    </span>
  );
}

export type { EligibleProduct };
