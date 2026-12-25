import type { CSSProperties } from "react";
import { getTranslations } from "next-intl/server";
import { Clock } from "lucide-react";
import { ROUTES } from "@/lib/constants";
import type { DashboardData } from "@/lib/data/dashboard/dashboardTypes";
import DashboardDonut from "./DashboardDonut";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneInfoTooltip from "./DashboardZoneInfoTooltip";
import DashboardZoneLink from "./DashboardZoneLink";

export type DashboardPunctualityZoneProps = {
  data: DashboardData;
  locale: string;
};

const PUNCTUALITY_TITLE_ID = "dashboard-punctuality-title";

/** Ring size below `lg`, where the card stacks on its own and the donut does not flex. */
const DONUT_FIXED_SIZE_PX = 170;
/** Smallest ring the desktop row may shrink it to: the centered value and label still fit. */
const DONUT_MIN_SIZE_PX = 120;
/** Largest ring on the desktop row, so a very tall Caja does not blow the donut up to poster size. */
const DONUT_MAX_SIZE_PX = 220;

/** Exposed as card-scoped custom properties so the Tailwind classes below can read them. */
const DONUT_SIZE_VARS = {
  "--punctuality-donut-fixed": `${DONUT_FIXED_SIZE_PX}px`,
  "--punctuality-donut-min": `${DONUT_MIN_SIZE_PX}px`,
  "--punctuality-donut-max": `${DONUT_MAX_SIZE_PX}px`,
} as CSSProperties;

/** "Puntualidad de llegadas": share of judged arrivals that landed inside their window. */
export default async function DashboardPunctualityZone({ data, locale }: DashboardPunctualityZoneProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const { onTimeCount, lateCount, unknownCount } = data.activity.punctuality;
  const judgedCount = onTimeCount + lateCount;

  const cardProps = {
    titleId: PUNCTUALITY_TITLE_ID,
    eyebrow: t("punctuality.eyebrow"),
    eyebrowIcon: Clock,
    title: t("punctuality.title"),
    tone: "success" as const,
  };

  if (judgedCount === 0) {
    return (
      <DashboardZoneCard {...cardProps}>
        <p className="flex flex-1 items-center [font-size:var(--text-body)] [color:var(--text-muted)]">
          {t("punctuality.empty")}
        </p>
      </DashboardZoneCard>
    );
  }

  const onTimePercent = Math.round((onTimeCount / judgedCount) * 100);
  const latePercent = 100 - onTimePercent;

  return (
    <DashboardZoneCard
      {...cardProps}
      trailing={
        <DashboardZoneInfoTooltip label={t("punctuality.methodNoteLabel")} content={t("punctuality.methodNote")} />
      }
    >
      <div className="flex flex-1 flex-col items-center gap-3.5">
        {/*
          Below `lg` the donut keeps a fixed size. On the desktop row this card shares its height
          with Caja, whose height moves with the data, so the donut is the element that absorbs the
          difference: the slot takes the leftover height (never less than the floor) and the ring,
          positioned out of flow so it cannot push the row taller, fills it as a square up to a cap.
        */}
        <div
          className="flex w-full justify-center lg:relative lg:min-h-[var(--punctuality-donut-min)] lg:flex-1"
          style={DONUT_SIZE_VARS}
        >
          <div className="contents lg:absolute lg:inset-0 lg:flex lg:items-center lg:justify-center">
            <DashboardDonut
              className="w-full max-w-[var(--punctuality-donut-fixed)] lg:h-full lg:max-h-[var(--punctuality-donut-max)] lg:w-auto lg:max-w-full lg:min-w-0"
              slices={[
                { key: "onTime", color: "var(--success)", percent: onTimePercent },
                { key: "late", color: "var(--warning)", percent: latePercent },
              ]}
              centerValue={`${onTimePercent}%`}
              centerLabel={t("punctuality.centerLabel")}
              ariaLabel={t("punctuality.aria", { onTime: onTimePercent, late: latePercent })}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 [font-size:12.5px] [color:var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] [background:var(--success)]" />
            {t("punctuality.onTime")}
            <span className="[color:var(--text-primary)] tabular-nums">{onTimePercent}%</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[3px] [background:var(--warning)]" />
            {t("punctuality.late")}
            <span className="[color:var(--text-primary)] tabular-nums">{latePercent}%</span>
          </span>
        </div>

        <DashboardZoneLink href={`/${locale}${ROUTES.deliveriesAll}`} label={t("punctuality.seeDeliveries")} />

        {unknownCount > 0 && (
          <p className="text-center [font-size:12px] [line-height:1.5] [color:var(--text-muted)]">
            {t("punctuality.unknownNote", { count: unknownCount })}
          </p>
        )}
      </div>
    </DashboardZoneCard>
  );
}
