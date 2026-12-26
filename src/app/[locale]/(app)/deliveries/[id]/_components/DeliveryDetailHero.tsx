"use client";

import { AlertTriangle, Ban, CheckCircle, PackageCheck, Truck } from "lucide-react";
import { useTranslations } from "next-intl";
import CodeCopyButton from "@/components/core/CodeCopyButton";
import Eyebrow from "@/components/core/Eyebrow";
import ProgressBar from "@/components/core/ProgressBar";
import StatusChip from "@/components/core/StatusChip";
import StoreAvatar from "@/components/core/StoreAvatar";
import StoreTombstoneNotice from "@/components/modules/StoreTombstoneNotice";
import type { StoreTombstone } from "@/lib/store/storeTombstone";
import { cn } from "@/lib/styles";
import { formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import { formatDomainDate } from "@/lib/domainDate";
import type { DeliveryStatus } from "../../../../../../../generated/prisma/client";
import { getDeliveryOverdueDays, hasKnownDispatchDate } from "../../_utils/deliveryDates";

type DeliveryDetailHeroProps = {
  delivery: {
    id: string;
    humanReadableId: string;
    storeName: string;
    storeLogoUrl: string | null;
    storeTombstone: StoreTombstone;
    deliveryDate: Date;
    expectedArrivalFrom: Date | null;
    expectedArrivalTo: Date | null;
    cost: number;
    currencyCode: string;
    exchangeRate: number | null;
    needsExchangeRateUpdate: boolean;
    productCount: number;
  };
  /** Live (optimistic) lifecycle state owned by the coordinator. */
  status: DeliveryStatus;
  receivedDate: Date | null;
  baseCurrencyCode: string | null;
  locale: string;
  /**
   * The collector's civil day at UTC midnight, resolved on the SERVER from `User.timezone`. The
   * expected-arrival endpoints it is compared against are calendar days stored at UTC midnight, so a
   * wall-clock `new Date()` read this hero as late from 19:00 in Lima. Deriving it here would also
   * desynchronise hydration.
   */
  today: Date;
};

const MS_PER_DAY = 86_400_000;

function formatDate(date: Date, locale: string) {
  return formatDomainDate(date, locale);
}

/**
 * "15 – 22 may 2026" / "25 abr – 2 may 2026" / "18 may 2026" — hero-sized window.
 * Same-month detection uses UTC getters so it matches the UTC-pinned display of dates
 * stored at midnight UTC.
 */
function formatHeroWindow(from: Date | null, to: Date | null, locale: string): string | null {
  if (from && to) {
    const sameMonth = from.getUTCMonth() === to.getUTCMonth() && from.getUTCFullYear() === to.getUTCFullYear();
    if (sameMonth) {
      const tail = formatDomainDate(to, locale, { month: "short", year: "numeric" });
      return `${from.getUTCDate()} – ${to.getUTCDate()} ${tail}`;
    }
    const fromPart = formatDomainDate(from, locale, { day: "numeric", month: "short" });
    return `${fromPart} – ${formatDate(to, locale)}`;
  }
  const single = from ?? to;
  return single ? formatDate(single, locale) : null;
}

export default function DeliveryDetailHero({
  delivery,
  status,
  receivedDate,
  baseCurrencyCode,
  locale,
  today,
}: DeliveryDetailHeroProps) {
  const t = useTranslations("deliveries");

  const isDelivered = status === "DELIVERED";
  const isCancelled = status === "CANCELLED";
  // A cancelled delivery that did arrive is an arrival the collector undid.
  const isUndone = isCancelled && receivedDate !== null;
  const showDispatchDate = hasKnownDispatchDate({ deliveryDate: delivery.deliveryDate, receivedDate });
  const hasCost = delivery.cost > 0;
  const overdueDays = status === "IN_TRANSIT" ? getDeliveryOverdueDays(delivery, today) : 0;

  // A stale FX flag (set when the base currency changed) suppresses the converted amount so we
  // never surface a conversion computed from an outdated rate — the collector reconciles it by
  // editing the delivery. The chip in the header explains the missing conversion.
  const fxPending = delivery.needsExchangeRateUpdate && delivery.currencyCode !== baseCurrencyCode;
  const costLabel = formatAmountWithSymbol(delivery.cost, delivery.currencyCode, locale);
  const showConversion =
    !fxPending &&
    delivery.exchangeRate != null &&
    baseCurrencyCode != null &&
    delivery.currencyCode !== baseCurrencyCode;
  // Same minor-unit scale on both sides: minor × rate = converted minor.
  const convertedLabel = showConversion
    ? formatAmountSymbolOnly(Math.round(delivery.cost * delivery.exchangeRate!), baseCurrencyCode!, locale)
    : null;
  const costCaption = convertedLabel
    ? t("detail.hero.costWithConversion", { cost: costLabel, converted: convertedLabel, base: baseCurrencyCode! })
    : fxPending
      ? t("detail.hero.costFxPending", { cost: costLabel })
      : t("detail.hero.cost", { cost: costLabel });

  // Temporal progress of the shipping window: shipped date → window end (S9-D1).
  const windowLabel = formatHeroWindow(delivery.expectedArrivalFrom, delivery.expectedArrivalTo, locale);
  let progressPct: number | null = null;
  let windowCaption: string | null = null;
  if (status === "IN_TRANSIT" && delivery.expectedArrivalTo) {
    const total = delivery.expectedArrivalTo.getTime() - delivery.deliveryDate.getTime();
    const elapsed = today.getTime() - delivery.deliveryDate.getTime();
    progressPct = total > 0 ? Math.min(100, Math.max(0, Math.round((elapsed / total) * 100))) : null;

    const from = delivery.expectedArrivalFrom;
    if (from && today < from) {
      const daysToWindow = Math.max(1, Math.ceil((from.getTime() - today.getTime()) / MS_PER_DAY));
      windowCaption = t("detail.hero.windowStartsIn", { days: daysToWindow });
    } else if (today <= delivery.expectedArrivalTo) {
      const daysToEnd = Math.max(1, Math.ceil((delivery.expectedArrivalTo.getTime() - today.getTime()) / MS_PER_DAY));
      windowCaption = t("detail.hero.windowEndsIn", { days: daysToEnd });
    } else {
      windowCaption = t("detail.hero.windowEndedAgo", { days: overdueDays });
    }
  }

  // Fading the whole head would take the removed-store message below AA, so its parts fade instead.
  const isDimmedAroundNotice = isCancelled && delivery.storeTombstone.isRemoved;
  const eyebrowLabel = t("detail.hero.eyebrow", { count: delivery.productCount });

  return (
    <div
      className={cn(
        "bg-surface-elevated border-border relative rounded-[18px] border p-[22px]",
        "[box-shadow:var(--elevation-2)]",
        // Cancelled drops the accent top-border for a neutral one (demo `…-cancelled`).
        isCancelled
          ? "[border-top:2px_solid_var(--border-strong)]"
          : "[border-top:2px_solid_color-mix(in_oklch,var(--accent)_55%,transparent)]",
      )}
      style={{ viewTransitionName: `dlv-${delivery.id}` }}
    >
      <div
        className={cn(
          "mb-[18px] flex flex-wrap items-center gap-3",
          isCancelled && !isDimmedAroundNotice && "opacity-80",
        )}
      >
        {delivery.storeLogoUrl ? (
          <StoreAvatar
            store={{ name: delivery.storeName, logo: { src: delivery.storeLogoUrl, aspect: "square" } }}
            size={56}
            className={cn(
              "shrink-0 [&]:rounded-[14px]",
              isCancelled && "[filter:grayscale(0.6)]",
              isDimmedAroundNotice && "opacity-80",
            )}
          />
        ) : (
          <StoreAvatar
            store={{ name: delivery.storeName }}
            size={56}
            className={cn(
              "shrink-0 [&]:rounded-[14px]",
              isCancelled && "[filter:grayscale(0.6)]",
              isDimmedAroundNotice && "opacity-80",
            )}
          />
        )}
        <div className={cn("min-w-0 flex-1", isDimmedAroundNotice && "[&>*:not([data-store-notice])]:opacity-80")}>
          <h1 className="text-text-title text-[17px] leading-tight [font-weight:var(--font-weight-title)]">
            {delivery.storeName}
          </h1>
          {delivery.storeTombstone.isRemoved && (
            <StoreTombstoneNotice tone={delivery.storeTombstone.tone} className="mt-1" />
          )}
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <CodeCopyButton
              code={delivery.humanReadableId}
              copyAriaLabel={t("detail.hero.copyCodeAria")}
              copiedAnnouncement={t("detail.hero.codeCopied")}
            />
            <StatusChip kind="deliveryStatus" value={status} overdueDays={overdueDays} />
            {fxPending && !isCancelled && (
              <span className="border-warning/35 bg-warning/15 text-warning inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs [font-weight:var(--font-weight-medium-body)]">
                <AlertTriangle className="size-3.5" aria-hidden />
                {t("detail.hero.chipFxPending")}
              </span>
            )}
          </div>
        </div>
      </div>

      <Eyebrow
        variant="chip"
        tone={isDelivered ? "success" : isCancelled ? "destructive" : "accent"}
        icon={isDelivered ? PackageCheck : isCancelled ? Ban : Truck}
        className={cn("mt-3", isCancelled && "opacity-85")}
      >
        {eyebrowLabel}
      </Eyebrow>

      <div className="mt-3">
        {isDelivered ? (
          <>
            <div className="text-success flex items-center gap-2.5 leading-none">
              <CheckCircle className="size-[26px] shrink-0" aria-hidden />
              <span className="text-[clamp(24px,4vw,30px)] [font-weight:var(--font-weight-display)] tracking-[0.02em] uppercase">
                {t("detail.hero.deliveredTitle")}
              </span>
            </div>
            <div className="text-text-secondary mt-1 text-[14px] tabular-nums">
              {receivedDate
                ? t(showDispatchDate ? "detail.hero.deliveredSub" : "detail.hero.deliveredOn", {
                    received: formatDate(receivedDate, locale),
                    shipped: formatDate(delivery.deliveryDate, locale),
                  })
                : t("detail.hero.shippedOn", { date: formatDate(delivery.deliveryDate, locale) })}
            </div>
            {hasCost && <div className="text-text-muted mt-1.5 text-[12px] leading-snug">{costCaption}</div>}
          </>
        ) : isCancelled ? (
          <>
            <div className="text-text-muted flex items-center gap-2.5 leading-none">
              <Ban className="size-[26px] shrink-0" aria-hidden />
              <span className="text-[clamp(24px,4vw,30px)] [font-weight:var(--font-weight-display)] tracking-[0.02em] uppercase">
                {t(isUndone ? "detail.hero.undoneTitle" : "detail.hero.cancelledTitle")}
              </span>
            </div>
            {showDispatchDate && (
              <div className="text-text-secondary mt-1 text-[14px] tabular-nums">
                {t("detail.hero.shippedOn", { date: formatDate(delivery.deliveryDate, locale) })}
              </div>
            )}
            <div className="text-text-muted mt-1.5 text-[12px] leading-snug">
              {t.rich(isUndone ? "detail.hero.undoneNote" : "detail.hero.cancelledNote", {
                count: delivery.productCount,
                strong: (chunks) => (
                  <strong className="text-text-secondary [font-weight:var(--font-weight-title)]">{chunks}</strong>
                ),
              })}
            </div>
          </>
        ) : (
          <>
            <div className="text-text-secondary text-[13px]">{t("detail.hero.arrivalLabel")}</div>
            <div className="text-text-title text-[clamp(26px,4.5vw,34px)] leading-tight [font-weight:var(--font-weight-display)] tracking-[-0.02em] tabular-nums">
              {windowLabel ?? t("detail.hero.noWindow")}
            </div>
            <div className="text-text-secondary mt-1 text-[14px] tabular-nums">
              {t("detail.hero.shippedOn", { date: formatDate(delivery.deliveryDate, locale) })}
            </div>
            {progressPct != null && (
              <ProgressBar
                value={progressPct}
                tone={overdueDays > 0 ? "warning" : "accent"}
                label={t("detail.hero.progressAria", { pct: progressPct })}
                valueText={t("detail.hero.progressValueText", { pct: progressPct })}
                className="mt-4 w-full"
              />
            )}
            <div
              className={cn(
                "text-text-muted flex flex-wrap items-baseline gap-x-2 text-[12px] leading-snug",
                progressPct != null ? "mt-1.5" : "mt-3",
              )}
            >
              {windowCaption && <span className="whitespace-nowrap">{windowCaption}</span>}
              {windowCaption && hasCost && <span aria-hidden>·</span>}
              {hasCost && <span className="whitespace-nowrap">{costCaption}</span>}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
