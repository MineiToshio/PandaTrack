"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import posthog from "posthog-js";
import { AlertTriangle, Camera, CheckCircle2, ChevronDown, Info, ScanText, Share2 } from "lucide-react";
import Button from "@/components/core/Button/Button";
import Card from "@/components/core/Card";
import AlertBanner from "@/components/modules/AlertBanner";
import SectionTitleWithAccent from "@/components/modules/SectionTitleWithAccent";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { formatAmountSymbolOnly } from "@/lib/currency";
import { DAILY_PHOTO_CAP } from "@/lib/imageIntake/constants";
import type { IntakeFill, IntakeNotice } from "@/lib/imageIntake/intakeFormFill";
import type { ImageIntakeQuotaSnapshot } from "@/lib/imageIntake/quota";
import { cn } from "@/lib/styles";
import IntakeProcessingPanel from "./IntakeProcessingPanel";
import IntakeUploadPanel from "./IntakeUploadPanel";
import { usePhotoReading, type PhotoReading } from "./usePhotoReading";

const TITLE_ID = "product-form-photos";
const PHOTOS_ID = "product-form-photos-list";
const LINK_CLASS =
  "inline-flex min-h-11 items-center self-start rounded-sm text-[13px] [font-weight:var(--font-weight-medium-body)] [color:var(--accent)] underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)] lg:min-h-0";

type ReadingProps = {
  userId: string;
  quota: ImageIntakeQuotaSnapshot;
  /** What the last reading brought, or `null` while nothing has been read. */
  fill: IntakeFill | null;
  photoCount: number;
  /** The reading left aside something already typed by hand. */
  hasKeptTyped: boolean;
  /** Something a reading filled was changed by hand: another reading would replace it. */
  hasEditedRead: boolean;
  onRead: (reading: PhotoReading) => void;
  onReadingChange: (isReading: boolean) => void;
  onClear: () => void;
};

/**
 * First block of a new purchase: attach photos and fill the form below with them. Whatever goes wrong
 * here is told here, and the form stays usable throughout.
 */
export default function PhotoIntakePanel({
  quota,
  ...props
}: Omit<ReadingProps, "quota"> & {
  /** `null` without a base currency, which a reading needs to assume one the photos do not say. */
  quota: ImageIntakeQuotaSnapshot | null;
}) {
  const t = useTranslations("imageIntake");
  const locale = useLocale();
  const format = useFormatter();
  const exhaustedLimit = quota?.remaining === 0 ? quota.limit : null;

  useEffect(() => {
    if (exhaustedLimit === null) return;
    posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.QUOTA_EXHAUSTED_SHOWN, { photo_limit: exhaustedLimit });
  }, [exhaustedLimit]);

  if (!quota)
    return (
      <PhotoCard aside={<OptionalTag />}>
        <AlertBanner
          tone="info"
          icon={<Info size={16} />}
          title={t("currencyGate.title")}
          action={
            <Button as="a" href={`/${locale}${ROUTES.settings}`} variant="secondary" size="sm">
              {t("currencyGate.cta")}
            </Button>
          }
        >
          {t("currencyGate.description")}
        </AlertBanner>
      </PhotoCard>
    );
  if (exhaustedLimit !== null)
    return (
      <PhotoCard aside={<OptionalTag />}>
        <AlertBanner tone="info" icon={<Info size={16} />} title={t("quota.exhaustedTitle", { limit: exhaustedLimit })}>
          {t("quota.exhausted", {
            renewalDate: format.dateTime(new Date(quota.renewalAtIso), { day: "numeric", month: "long" }),
          })}
        </AlertBanner>
      </PhotoCard>
    );
  return <PhotoReadingBlock quota={quota} {...props} />;
}

function OptionalTag() {
  const t = useTranslations("imageIntake.form");
  return <span className="text-[12px] [color:var(--text-muted)]">{t("optional")}</span>;
}

function PhotoCard({ aside, children }: { aside: ReactNode; children: ReactNode }) {
  const t = useTranslations("imageIntake.form");
  return (
    <Card as="section" variant="outlined" padding="none" aria-labelledby={TITLE_ID}>
      <header className="border-border flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-4 py-4 md:px-5">
        <SectionTitleWithAccent as="h2" id={TITLE_ID} icon={Camera} iconClassName="text-accent">
          {t("title")}
        </SectionTitleWithAccent>
        {aside}
      </header>
      <div className="flex min-w-0 flex-col gap-4 p-4 md:p-5">{children}</div>
    </Card>
  );
}

function PhotoReadingBlock({
  userId,
  quota,
  fill,
  photoCount,
  hasKeptTyped,
  hasEditedRead,
  onRead,
  onReadingChange,
  onClear,
}: ReadingProps) {
  const t = useTranslations("imageIntake");
  const reading = usePhotoReading({ userId, quota, onRead });
  const [arePhotosOpen, setArePhotosOpen] = useState(true);
  const progressRef = useRef<HTMLDivElement>(null);
  const { attachments, isReading, error, photoIssues, needsReading, dailyExcess, remainingToday } = reading;
  const count = attachments.length;
  const isFilled = fill !== null && !isReading;
  const canCollapse = isFilled && count > 0 && !needsReading;
  const showsPhotos = !canCollapse || arePhotosOpen;

  // Both the progress and its result land above the photos, out of sight on a phone.
  const wasReadingRef = useRef(false);
  useEffect(() => {
    if (isReading !== wasReadingRef.current) progressRef.current?.scrollIntoView?.({ block: "nearest" });
    wasReadingRef.current = isReading;
    onReadingChange(isReading);
  }, [isReading, onReadingChange]);

  function handleClear() {
    reading.clear();
    setArePhotosOpen(true);
    onClear();
  }

  return (
    <PhotoCard
      aside={
        canCollapse ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={arePhotosOpen}
            aria-controls={PHOTOS_ID}
            onClick={() => setArePhotosOpen((open) => !open)}
            trailingIcon={
              <ChevronDown
                size={14}
                aria-hidden
                className={cn("transition-transform", arePhotosOpen && "rotate-180")}
              />
            }
          >
            {arePhotosOpen ? t("form.hidePhotos") : t("form.showPhotos", { count })}
          </Button>
        ) : (
          <OptionalTag />
        )
      }
    >
      <div ref={progressRef} className="scroll-my-24 empty:hidden">
        {isReading && reading.step && <IntakeProcessingPanel activeStep={reading.step} />}
        {isFilled && <ReadingResult fill={fill} photoCount={photoCount} hasKeptTyped={hasKeptTyped} />}
      </div>

      {!fill && !count && (
        <div className="space-y-2 text-[13px] leading-snug [color:var(--text-secondary)]">
          <p>{t.rich("form.whatToUpload", { strong: renderStrong })}</p>
          <p>{t.rich("form.whatWeFill", { strong: renderStrong })}</p>
          <p>{t("form.reviewBeforeSaving")}</p>
        </div>
      )}

      {reading.shareNotice && !error && (
        <AlertBanner
          tone={reading.shareNotice === "failed" ? "destructive" : "info"}
          icon={reading.shareNotice === "failed" ? <AlertTriangle size={16} /> : <Share2 size={16} />}
        >
          {t(`share.${reading.shareNotice}`)}
        </AlertBanner>
      )}

      <div id={PHOTOS_ID} hidden={!showsPhotos} inert={isReading} className={cn(isReading && "opacity-60")}>
        <IntakeUploadPanel
          attachments={attachments}
          onFilesAdded={reading.addFiles}
          onUnsupportedFiles={reading.reportUnsupported}
          onRemove={reading.remove}
          onReorder={reading.reorder}
        />
      </div>

      {!fill && !count && <p className="text-[13px] leading-snug [color:var(--text-primary)]">{t("form.noPhotos")}</p>}

      {(error || photoIssues.length > 0) && (
        <AlertBanner tone="destructive" role="alert" icon={<AlertTriangle size={16} />} title={t("errors.title")}>
          <span className="block">
            {error
              ? t(`errors.${error.messageKey}`, error.values)
              : t("errors.photosRejected", { count: photoIssues.length })}
          </span>
          {photoIssues.length > 0 && (
            <ul className="mt-1 flex list-disc flex-col gap-1 pl-[var(--space-4)]">
              {photoIssues.map(({ messageKey, values }) => (
                <li key={`${messageKey}-${values.photo}`}>{t(`errors.${messageKey}`, values)}</li>
              ))}
            </ul>
          )}
          {error && count > 0 && <span className="mt-1 block">{t("errors.attachmentsKept")}</span>}
          {error?.reference !== undefined && (
            <span className="mt-1 block text-[11.5px] [color:var(--text-muted)]">
              {t("errors.reference", { reference: error.reference })}
            </span>
          )}
        </AlertBanner>
      )}

      {!isReading && needsReading && reading.overflowExcess !== null && reading.remainingPhotos !== null && (
        <AlertBanner tone="warning" role="status" icon={<AlertTriangle size={16} />}>
          {t("quota.overflow", {
            attached: count,
            remaining: reading.remainingPhotos,
            excess: reading.overflowExcess,
          })}
        </AlertBanner>
      )}
      {!isReading && needsReading && reading.overflowExcess === null && dailyExcess > 0 && (
        <AlertBanner tone="warning" role="status" icon={<AlertTriangle size={16} />}>
          {remainingToday > 0
            ? t("form.dailyOverflow", { count: remainingToday, excess: dailyExcess })
            : t("form.dailySpent", { cap: DAILY_PHOTO_CAP })}
        </AlertBanner>
      )}
      {!isReading && needsReading && hasEditedRead && (
        <AlertBanner tone="warning" role="status" icon={<AlertTriangle size={16} />}>
          {t("form.rereadReplaces")}
        </AlertBanner>
      )}

      {(showsPhotos || needsReading) && (
        <div className="flex flex-col-reverse gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
          <p className="text-[11.5px] leading-snug [color:var(--text-muted)]">
            {t("form.limits", { cap: DAILY_PHOTO_CAP })}
            {reading.remainingPhotos !== null && ` ${t("form.remaining", { count: reading.remainingPhotos })}`}
          </p>
          {needsReading && !isReading && (
            <Button
              type="button"
              variant="tonal"
              size="md"
              onClick={() => void reading.read()}
              disabled={reading.overflowExcess !== null || dailyExcess > 0 || reading.hasUnreadablePhotos}
              leadingIcon={<ScanText size={16} aria-hidden />}
              className="shrink-0 justify-center"
            >
              {t(reading.hasRead ? "form.readAgain" : "form.read", { count })}
            </Button>
          )}
        </div>
      )}

      {isFilled && (
        <button type="button" onClick={handleClear} className={LINK_CLASS}>
          {t("form.clear")}
        </button>
      )}
    </PhotoCard>
  );
}

function renderStrong(chunks: ReactNode): ReactNode {
  return <strong className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)]">{chunks}</strong>;
}

/** Says what the photos gave, what they did not, and what the reading was unsure about. */
function ReadingResult({
  fill,
  photoCount,
  hasKeptTyped,
}: Pick<ReadingProps, "photoCount" | "hasKeptTyped"> & { fill: IntakeFill }) {
  const t = useTranslations("imageIntake.form");
  const locale = useLocale();
  const money = (minor: number) => formatAmountSymbolOnly(minor, fill.currency.code ?? "", locale);
  const list = new Intl.ListFormat(locale, { type: "conjunction" });

  const { items, paid } = fill;
  const hasStore = fill.store.matchedStoreId !== null || fill.store.name !== null || fill.store.candidates.length > 0;
  const unpricedCount = items.filter(({ unitPriceMinor }) => unitPriceMinor === null).length;
  const paidMinor =
    paid?.kind === "dated"
      ? paid.payments.reduce((sum, { amountMinor }) => sum + amountMinor, 0)
      : (paid?.amountMinor ?? null);
  const hasWindow = fill.window.fromIso !== null || fill.window.toIso !== null;
  const found = [
    hasStore && t("found.store"),
    items.length > 0 && t(unpricedCount ? "found.products" : "found.pricedProducts", { count: items.length }),
    paidMinor !== null && t("found.paid", { amount: money(paidMinor) }),
    hasWindow && t("found.window"),
  ].filter((part) => part !== false);
  const missing = [
    !hasStore && t("missing.store"),
    !items.length && t("missing.products"),
    unpricedCount > 0 && t("missing.prices", { count: unpricedCount }),
    !paid && t("missing.paid"),
    !hasWindow && t("missing.window"),
  ].filter((part) => part !== false);

  return (
    <div className="space-y-2">
      <div role="status" className="space-y-1.5">
        <p className="flex items-start gap-1.5 text-[14px] [font-weight:var(--font-weight-title)] [color:var(--text-primary)]">
          <CheckCircle2 size={17} className="mt-0.5 shrink-0 [color:var(--success-chip-text)]" aria-hidden />
          {t("filled", { count: photoCount })}
        </p>
        <p className="text-[13px] leading-snug [color:var(--text-secondary)]">
          {found.length > 0 && `${t("foundList", { list: list.format(found) })} `}
          {missing.length > 0 && `${t("missingList", { list: list.format(missing) })} `}
          {hasKeptTyped && `${t("keptTyped")} `}
          {t("reviewAndSave")}
        </p>
      </div>
      {(fill.notices.length > 0 || fill.shippingMinor !== null) && (
        <ul className="list-disc space-y-1 pl-5 text-[12.5px] leading-snug [color:var(--text-secondary)]">
          {fill.notices.map((notice, index) => (
            <li key={index}>
              <NoticeText notice={notice} money={money} />
            </li>
          ))}
          {fill.shippingMinor !== null && <li>{t("notice.shipping", { amount: money(fill.shippingMinor) })}</li>}
        </ul>
      )}
    </div>
  );
}

function NoticeText({ notice, money }: { notice: IntakeNotice; money: (minor: number) => string }) {
  const t = useTranslations("imageIntake.form.notice");
  if (notice.kind === "evenSplit") return t("evenSplit", { phrase: notice.phrase, amount: money(notice.totalMinor) });
  if (notice.kind !== "reference") return t(notice.kind, { phrase: notice.phrase });
  return (
    <>
      {notice.isHostOnly ? t("referenceUnnamed") : t("referenceDoubtful", { name: notice.name })}{" "}
      <a
        href={notice.url}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={t("referenceLink", { host: notice.host })}
        onClick={() => posthog.capture(POSTHOG_EVENTS.IMAGE_INTAKE.REFERENCE_LINK_OPENED)}
        className="rounded-sm [color:var(--accent)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]"
      >
        {notice.host}
      </a>
    </>
  );
}
