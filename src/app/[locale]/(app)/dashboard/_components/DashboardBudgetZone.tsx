import { getTranslations } from "next-intl/server";
import { CircleAlert, CircleCheck, Gauge, SlidersHorizontal, Target, TriangleAlert } from "lucide-react";
import Button from "@/components/core/Button/Button";
import Chip, { type ChipVariant } from "@/components/core/Chip";
import type { ReactNode } from "react";
import { POSTHOG_EVENTS, ROUTES, SETTINGS_TAB_PARAM, type SETTINGS_TABS } from "@/lib/constants";
import type { BudgetStatus, DashboardData } from "@/lib/data/dashboard/dashboardTypes";
import { formatDomainShortDate } from "@/lib/domainDate";
import { paidRangeHref } from "../_utils/dashboardLinks";
import { formatDashboardMoney } from "../_utils/dashboardMoney";
import DashboardBudgetMeter from "./DashboardBudgetMeter";
import DashboardFigureLink from "./DashboardFigureLink";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneLink from "./DashboardZoneLink";
import DashboardZoneView from "./DashboardZoneView";

export type DashboardBudgetZoneProps = {
  data: DashboardData;
  locale: string;
};

const BUDGET_TITLE_ID = "dashboard-budget-title";

/** The budget lives in the Preferences pane, so both budget links open settings there. */
const BUDGET_SETTINGS_TAB: (typeof SETTINGS_TABS)[number] = "preferences";

/** Each band pairs its color with an icon, so the state never rests on color alone. */
const STATUS_CHIP: Record<BudgetStatus, { variant: ChipVariant; icon: typeof CircleCheck }> = {
  under: { variant: "success", icon: CircleCheck },
  warning: { variant: "warning", icon: CircleAlert },
  over: { variant: "destructive", icon: TriangleAlert },
};

/** The pacing figure is the line's protagonist, so it carries the primary ink. */
function renderStrong(chunks: ReactNode) {
  return (
    <strong className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
      {chunks}
    </strong>
  );
}

/**
 * Foot of the budget card, pinned to the bottom (`mt-auto`) so it lines up with the rank card's
 * foot beside it instead of floating mid-card. Same divider and spacing as that foot.
 */
function BudgetCardFoot({ children }: { children: ReactNode }) {
  return (
    <div className="mt-auto pt-4">
      <div className="flex flex-col items-start gap-2.5 pt-3.5 [border-top:1px_solid_var(--border)]">{children}</div>
    </div>
  );
}

/** Budget consumption for the current cycle, versus the configured monthly budget. */
export default async function DashboardBudgetZone({ data, locale }: DashboardBudgetZoneProps) {
  const t = await getTranslations({ locale, namespace: "dashboard" });
  const { budget, baseCurrencyCode, collection } = data;
  const money = (minor: number): string => formatDashboardMoney(minor, baseCurrencyCode, locale);
  const budgetSettingsHref = `/${locale}${ROUTES.settings}?${SETTINGS_TAB_PARAM}=${BUDGET_SETTINGS_TAB}`;

  const cardBase = {
    titleId: BUDGET_TITLE_ID,
    eyebrow: t("budget.eyebrow"),
    eyebrowIcon: Gauge,
    tone: "cool" as const,
  };

  // No budget configured: show a configure affordance instead of a meaningless percentage.
  if (!budget.isConfigured || budget.budgetAmountMinor === null) {
    const body = collection.totalOrders === 0 ? t("budget.firstRunBody") : t("budget.notConfiguredBody");
    return (
      <>
        <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.BUDGET_ZONE_VIEWED} props={{ state: "not_configured" }} />
        <DashboardZoneCard {...cardBase} title={t("budget.titleUnset")}>
          <div className="flex flex-1 flex-col">
            <div className="flex flex-col items-start gap-2.5 pt-1.5">
              <span
                aria-hidden
                className="grid size-12 place-items-center rounded-[14px] [color:var(--accent-cool)] [background:color-mix(in_oklch,var(--accent-cool)_12%,transparent)]"
              >
                <Target className="size-6" />
              </span>
              <p className="[font-size:13.5px] [line-height:1.55] [color:var(--text-secondary)]">{body}</p>
            </div>
            {/* The configure action sits at the foot, where a configured card keeps its own link. */}
            <div className="mt-auto pt-4">
              <Button
                as="a"
                href={budgetSettingsHref}
                variant="primary"
                size="md"
                leadingIcon={<SlidersHorizontal className="size-4" aria-hidden="true" />}
                data-ph-event={POSTHOG_EVENTS.DASHBOARD.CONFIGURE_BUDGET_CTA_CLICKED}
              >
                {t("budget.configureCta")}
              </Button>
            </div>
          </div>
        </DashboardZoneCard>
      </>
    );
  }

  const budgetAmountMinor = budget.budgetAmountMinor;
  const percent = budget.percentage ?? 0;
  const status = budget.status ?? "under";
  const isOver = status === "over";
  const chip = STATUS_CHIP[status];
  const ChipIcon = chip.icon;
  const chipLabel =
    status === "over"
      ? t("budget.chipOver", { percent })
      : status === "warning"
        ? t("budget.chipWarning", { percent })
        : t("budget.chipUnder", { percent });

  const remainderMinor = isOver ? budget.consumedMinor - budgetAmountMinor : budgetAmountMinor - budget.consumedMinor;
  const remainderLabel = isOver
    ? t("budget.overAmount", { amount: money(remainderMinor) })
    : t("budget.remaining", { amount: money(remainderMinor) });

  // The foot names the real next reset date (the cycle end, a domain date, already clamped to a
  // short month), so the helper above no longer repeats the configured reset day.
  const daysLeft = budget.daysLeftInCycle;
  const resetDate = formatDomainShortDate(budget.cycleEnd, locale);
  const isLastDay = daysLeft === 1;
  const budgetLabel = money(budgetAmountMinor);
  let footLead: ReactNode;
  let footDetail: string | null;
  if (isLastDay) {
    // One day left: a per-day pace would just repeat "Quedan", so say the cycle ends instead.
    footLead = t("budget.lastDay");
    footDetail = t("budget.lastDayRestart", { amount: budgetLabel });
  } else if (budget.consumedIsPartial) {
    // Spend still waiting on an FX rate may already have used up what looks left, so no pace is
    // offered (the aggregation withholds it too); the partial note above says why.
    footLead = t("budget.resetsOn", { date: resetDate, days: daysLeft });
    footDetail = null;
  } else if (budget.dailyAllowanceMinor !== null) {
    footLead = t.rich("budget.pace", { amount: money(budget.dailyAllowanceMinor), strong: renderStrong });
    footDetail = t("budget.resetsOn", { date: resetDate, days: daysLeft });
  } else {
    // Over budget, or spent exactly: there is no pace to give, only when the slate is wiped.
    footLead = t("budget.overResetsOn", { date: resetDate, days: daysLeft });
    footDetail = t("budget.overRestart", { amount: budgetLabel });
  }

  return (
    <>
      <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.BUDGET_ZONE_VIEWED} props={{ state: status }} />
      <DashboardZoneCard {...cardBase} title={t("budget.title")}>
        <div className="flex flex-1 flex-col">
          <p className="[font-size:clamp(28px,4.4vw,38px)] [line-height:1] [font-weight:var(--font-weight-display)] [letter-spacing:-0.03em] [color:var(--text-primary)] tabular-nums">
            {/*
              Spelled out rather than a "/" separator: the sol renders as "S/", so "S/ 0.00 / S/
              1,000.00" puts three slashes in one line and reads as a formatting glitch before it
              reads as a ratio. A word carries the relationship in every currency, including the
              ones whose symbol has no slash.

              Both halves are `nowrap` so a long pair breaks *between* the amounts instead of inside
              one. Without it the line wraps mid-amount and strands the symbol on the previous row
              ("… de S/" / "200,000.00"), which is worse than the slash it replaced.
            */}
            <span className="whitespace-nowrap">
              {budget.consumedMinor > 0 ? (
                <DashboardFigureLink
                  href={paidRangeHref(locale, { start: budget.cycleStart, end: budget.cycleEnd })}
                  figure="budget_consumed"
                  label={t("links.budget", { amount: money(budget.consumedMinor) })}
                >
                  {money(budget.consumedMinor)}
                </DashboardFigureLink>
              ) : (
                money(budget.consumedMinor)
              )}
            </span>{" "}
            <span className="[font-size:18px] [font-weight:var(--font-weight-title)] whitespace-nowrap [color:var(--text-muted)]">
              {t("budget.ofGoal", { amount: money(budgetAmountMinor) })}
            </span>
          </p>
          <p className="mt-1.5 [font-size:var(--text-body)] [color:var(--text-secondary)]">{t("budget.cycleHelper")}</p>

          <div className="mt-4">
            <DashboardBudgetMeter
              status={status}
              percent={percent}
              ariaLabel={isOver ? t("budget.meterAriaOver", { percent }) : t("budget.meterAriaOk", { percent })}
            />
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 [font-size:13px] [color:var(--text-secondary)]">
              <Chip variant={chip.variant} size="sm" icon={<ChipIcon width={12} height={12} aria-hidden="true" />}>
                {chipLabel}
              </Chip>
              <span className="tabular-nums" style={isOver ? { color: "var(--destructive)" } : undefined}>
                {remainderLabel}
              </span>
            </div>
          </div>

          {isOver && (
            <p className="mt-3.5 [font-size:12px] [line-height:1.5] [color:var(--text-muted)]">
              {t("budget.overHatchCaption")}
            </p>
          )}

          {budget.consumedIsPartial && (
            <p className="mt-2.5 [font-size:12px] [line-height:1.5] [color:var(--text-muted)]">
              {t("budget.partialNote")}
            </p>
          )}

          <BudgetCardFoot>
            <div className="flex flex-col gap-0.5">
              <p className="[font-size:13.5px] [line-height:1.5] [color:var(--text-secondary)]">{footLead}</p>
              {footDetail && (
                <p className="[font-size:12.5px] [line-height:1.5] [color:var(--text-muted)]">{footDetail}</p>
              )}
            </div>
            <DashboardZoneLink
              href={budgetSettingsHref}
              label={t("budget.adjustLink")}
              posthogEvent={POSTHOG_EVENTS.DASHBOARD.ADJUST_BUDGET_LINK_CLICKED}
              posthogProps={{ state: status }}
            />
          </BudgetCardFoot>
        </div>
      </DashboardZoneCard>
    </>
  );
}
