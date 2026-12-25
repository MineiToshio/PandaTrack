"use client";

import { Ban, Info, PackageCheck, Pencil, RotateCcw, Trash2, Zap } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import Eyebrow from "@/components/core/Eyebrow";
import type { DeliveryStatus } from "../../../../../../../generated/prisma/client";

type DeliveryActionsCardProps = {
  /** Live (optimistic) lifecycle state — the action matrix follows it. */
  status: DeliveryStatus;
  /** A cancelled delivery that is really an arrival the collector undid. */
  isUndoneArrival: boolean;
  editHref: string;
  isReopening: boolean;
  onMarkDelivered: () => void;
  onReopen: () => void;
  onUndoArrival: () => void;
  onCancel: () => void;
  onDelete: () => void;
};

/**
 * Aside actions card, one action matrix per delivery status:
 *   IN_TRANSIT     → Marcar como llegada (primary) · Editar · Cancelar · Eliminar
 *   DELIVERED      → Corregir llegada (primary) · Deshacer llegada + helper
 *   CANCELLED      → Reabrir (primary) · Eliminar + helper
 *   undone arrival → Eliminar + helper: it never was on its way, so there is nothing to reopen
 * Undo and reopen run without a modal: the coordinator answers with a toast that takes them back.
 */
export default function DeliveryActionsCard({
  status,
  isUndoneArrival,
  editHref,
  isReopening,
  onMarkDelivered,
  onReopen,
  onUndoArrival,
  onCancel,
  onDelete,
}: DeliveryActionsCardProps) {
  const t = useTranslations("deliveries");

  const isInTransit = status === "IN_TRANSIT";
  const isDelivered = status === "DELIVERED";
  const isCancelled = status === "CANCELLED";

  return (
    <section
      aria-labelledby="delivery-actions-heading"
      className="bg-surface-elevated border-border rounded-2xl border p-[18px] [box-shadow:var(--elevation-2)] [border-top:2px_solid_color-mix(in_oklch,var(--accent)_55%,transparent)] sm:p-[22px]"
    >
      <Eyebrow as="h2" variant="chip" tone="accent" icon={Zap} id="delivery-actions-heading">
        {t("detail.actions.title")}
      </Eyebrow>

      <div className="mt-3 flex flex-col gap-2">
        {isInTransit ? (
          <>
            <Button
              type="button"
              variant="primary"
              size="md"
              fullWidth
              onClick={onMarkDelivered}
              leadingIcon={<PackageCheck size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.markDelivered")}
            </Button>
            <Button
              as="a"
              href={editHref}
              variant="ghost"
              size="md"
              fullWidth
              leadingIcon={<Pencil size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.edit")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              fullWidth
              onClick={onCancel}
              leadingIcon={<Ban size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive-ghost"
              size="md"
              fullWidth
              onClick={onDelete}
              leadingIcon={<Trash2 size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.delete")}
            </Button>
          </>
        ) : isDelivered ? (
          <>
            <Button
              as="a"
              href={editHref}
              variant="primary"
              size="md"
              fullWidth
              leadingIcon={<Pencil size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.correctArrival")}
            </Button>
            <Button
              type="button"
              variant="destructive-ghost"
              size="md"
              fullWidth
              onClick={onUndoArrival}
              disabled={isReopening}
              loading={isReopening}
              leadingIcon={<RotateCcw size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.undoArrival")}
            </Button>
          </>
        ) : (
          <>
            {!isUndoneArrival && (
              <Button
                type="button"
                variant="primary"
                size="md"
                fullWidth
                onClick={onReopen}
                disabled={isReopening}
                loading={isReopening}
                leadingIcon={<RotateCcw size={16} aria-hidden />}
                className="justify-start"
              >
                {t("detail.actions.reopen")}
              </Button>
            )}
            <Button
              type="button"
              variant="destructive-ghost"
              size="md"
              fullWidth
              onClick={onDelete}
              leadingIcon={<Trash2 size={16} aria-hidden />}
              className="justify-start"
            >
              {t("detail.actions.delete")}
            </Button>
          </>
        )}
      </div>

      {isDelivered && (
        <p className="text-text-muted mt-2.5 flex items-start gap-1.5 text-[12px] leading-snug">
          <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
          {t("detail.actions.deliveredHelper")}
        </p>
      )}
      {isCancelled && (
        <p className="text-text-muted mt-2.5 flex items-start gap-1.5 text-[12px] leading-snug">
          <Info className="mt-0.5 size-3 shrink-0" aria-hidden />
          {t.rich(isUndoneArrival ? "detail.actions.undoneHelper" : "detail.actions.cancelledHelper", {
            strong: (chunks) => (
              <strong className="text-text-secondary [font-weight:var(--font-weight-title)]">{chunks}</strong>
            ),
          })}
        </p>
      )}
    </section>
  );
}
