import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";
import Link from "next/link";
import { FolderOpen } from "lucide-react";
import StoreAvatar from "@/components/core/StoreAvatar";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import {
  buildAuthoredStoreProductTypeNameMap,
  resolveStoreProductTypeName,
} from "@/lib/catalog/resolveStoreProductTypeName";
import { POSTHOG_EVENTS } from "@/lib/constants";
import { listAuthoredStoreProductTypeNamesCached } from "@/lib/data/catalog/storeProductTypeQueries";
import type { DashboardData, StoreCashRow } from "@/lib/data/dashboard/dashboardTypes";
import { cn } from "@/lib/styles";
import { BOUGHT_VIEWS, dashboardListHref, figureLinkAnalytics } from "../_utils/dashboardLinks";
import { formatDashboardMoney } from "../_utils/dashboardMoney";
import DashboardZoneCard from "./DashboardZoneCard";
import DashboardZoneView from "./DashboardZoneView";

export type DashboardByStoreZoneProps = {
  data: DashboardData;
  locale: string;
};

const BY_STORE_TITLE_ID = "dashboard-by-store-title";
const STORE_ROWS = 6;
const CATEGORY_ROWS = 6;
const NO_AMOUNT = "—";
const ROW_CLASS = "flex items-center gap-2.5 px-1 py-2";
const HOVER_ROW_CLASS =
  "-mx-1 rounded-[var(--radius-md)] transition-colors hover:[background:color-mix(in_oklab,var(--text-primary)_4%,transparent)]";
const LINK_ROW_CLASS = cn(
  HOVER_ROW_CLASS,
  "flex min-h-11 items-center gap-2.5 px-1 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:[outline-color:var(--focus-ring)]",
);
/** A store row is a link stretched over the row, with the debt as a second link above it. */
const STRETCHED_LINK_CLASS =
  "after:absolute after:inset-0 after:rounded-[var(--radius-md)] after:content-[''] focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:[outline-color:var(--focus-ring)]";

type RankedRowProps = {
  name: ReactNode;
  /** Full text of a truncated name. */
  title: string;
  value: string;
  /** Share of the largest row, 0 to 1. */
  share: number;
  color: string;
  note?: ReactNode;
};

function RankedRow({ name, title, value, share, color, note }: RankedRowProps) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1.5">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="min-w-0 truncate [font-size:13px] [color:var(--text-primary)]" title={title}>
          {name}
        </span>
        <span className="ml-auto [font-size:12.5px] [font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
          {value}
        </span>
      </span>
      <span className="flex items-center gap-3">
        <span
          aria-hidden
          className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full [background:color-mix(in_oklab,var(--text-primary)_8%,transparent)]"
        >
          <span className="block h-full rounded-full" style={{ background: color, width: `${share * 100}%` }} />
        </span>
        {note && <span className="shrink-0 [font-size:12px] [color:var(--text-secondary)] tabular-nums">{note}</span>}
      </span>
    </span>
  );
}

function RankedList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <p className="mb-2 [font-size:12px] [letter-spacing:0.06em] [color:var(--text-muted)] uppercase">{title}</p>
      <ul role="list" className="flex flex-col">
        {children}
      </ul>
    </section>
  );
}

/** What was bought from and is owed to each store, and the same by category, each with its list. */
export default async function DashboardByStoreZone({ data, locale }: DashboardByStoreZoneProps) {
  const [t, tTypes, authoredNames] = await Promise.all([
    getTranslations({ locale, namespace: "dashboard" }),
    getTranslations({ locale, namespace: "storeProductTypes" }),
    listAuthoredStoreProductTypeNamesCached(),
  ]);
  const { stores, collection, baseCurrencyCode } = data;
  const authoredNameMap = buildAuthoredStoreProductTypeNameMap(authoredNames);
  const money = (minor: number): string =>
    baseCurrencyCode ? formatDashboardMoney(minor, baseCurrencyCode, locale) : NO_AMOUNT;
  const cardProps = {
    titleId: BY_STORE_TITLE_ID,
    eyebrow: t("byStore.eyebrow"),
    eyebrowIcon: FolderOpen,
    title: t("byStore.title"),
    tone: "success" as const,
  };

  if (collection.totalOrders === 0) {
    return (
      <>
        <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.COLLECTION_ZONE_VIEWED} props={{ state: "empty" }} />
        <DashboardZoneCard {...cardProps}>
          <p className="flex flex-1 items-center [font-size:var(--text-body)] [color:var(--text-muted)]">
            {t("byStore.empty")}
          </p>
        </DashboardZoneCard>
      </>
    );
  }

  // Without a base currency nobody can tell who is owed, so no row claims either way.
  const debtNote = (rows: StoreCashRow[], amountMinor: number, isPartial: boolean, store: string): ReactNode => {
    if (!baseCurrencyCode) return undefined;
    if (amountMinor === 0 && !isPartial) return t("byStore.noDebt");
    const debt =
      amountMinor > 0
        ? t(isPartial ? "byStore.owesAtLeast" : "byStore.owes", { amount: money(amountMinor) })
        : t("byStore.owesUnconverted");
    return (
      <Link
        href={dashboardListHref(locale, { stores: rows.map((row) => row.storeId), balance: true })}
        aria-label={t("byStore.debtLink", { debt, store })}
        {...figureLinkAnalytics("store_debt")}
        className="relative z-10 inline-flex min-h-11 items-center underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:[outline-color:var(--focus-ring)] md:min-h-0"
      >
        {debt}
      </Link>
    );
  };
  const boughtLabel = (amountMinor: number, isPartial: boolean): string => {
    if (!baseCurrencyCode) return NO_AMOUNT;
    if (!isPartial) return money(amountMinor);
    return amountMinor > 0 ? t("byStore.atLeast", { amount: money(amountMinor) }) : t("byStore.unconverted");
  };
  const boughtHref = (rows: StoreCashRow[]) =>
    dashboardListHref(locale, { views: [...BOUGHT_VIEWS], stores: rows.map((row) => row.storeId) });

  const shownStores = stores.slice(0, STORE_ROWS);
  const otherStores = stores.slice(STORE_ROWS);
  const otherName = t("byStore.otherStores", { count: otherStores.length });
  const otherTotalMinor = otherStores.reduce((sum, row) => sum + row.totalMinor, 0);
  const otherDebtMinor = otherStores.reduce((sum, row) => sum + row.outstandingMinor, 0);
  const largestTotal = Math.max(1, otherTotalMinor, ...shownStores.map((row) => row.totalMinor));

  const spendByKey = new Map(collection.spendByType.map((entry) => [entry.productTypeKey, entry.committedMinor]));
  const categories = collection.productCountByType
    .map(({ productTypeKey, quantity }) => ({
      key: productTypeKey,
      quantity,
      valueMinor: spendByKey.get(productTypeKey) ?? 0,
    }))
    .sort((a, b) => b.valueMinor - a.valueMinor || b.quantity - a.quantity);
  const shownCategories = categories.slice(0, CATEGORY_ROWS);
  const otherCategories = categories.slice(CATEGORY_ROWS);
  const otherValueMinor = otherCategories.reduce((sum, entry) => sum + entry.valueMinor, 0);
  const otherQuantity = otherCategories.reduce((sum, entry) => sum + entry.quantity, 0);
  const largestValue = Math.max(1, otherValueMinor, ...shownCategories.map((entry) => entry.valueMinor));
  const categoryName = (key: string | null): string =>
    key
      ? resolveStoreProductTypeName(authoredNameMap[key], tTypes(key as "figures"), locale)
      : t("byStore.uncategorized");

  return (
    <>
      <DashboardZoneView event={POSTHOG_EVENTS.DASHBOARD.COLLECTION_ZONE_VIEWED} props={{ state: "populated" }} />
      <DashboardZoneCard {...cardProps}>
        <div className="flex flex-col gap-5">
          <RankedList title={t("byStore.storesLabel")}>
            {shownStores.map((row) => (
              <li key={row.storeId} className={cn(HOVER_ROW_CLASS, "relative flex items-center gap-2.5 px-1 py-2")}>
                {row.storeLogoUrl ? (
                  <StoreAvatar
                    store={{ name: row.storeName, logo: { src: row.storeLogoUrl, aspect: "square" } }}
                    size={24}
                  />
                ) : (
                  <StoreAvatar store={{ name: row.storeName }} size={24} />
                )}
                <RankedRow
                  name={
                    <Link
                      href={boughtHref([row])}
                      aria-label={t("byStore.storeLink", {
                        store: row.storeName,
                        total: boughtLabel(row.totalMinor, row.totalIsPartial),
                      })}
                      {...getPosthogDataAttributes(POSTHOG_EVENTS.DASHBOARD.TOP_STORE_CTA_CLICKED, {
                        source: "by_store",
                        store_id: row.storeId,
                      })}
                      className={STRETCHED_LINK_CLASS}
                    >
                      {row.storeName}
                    </Link>
                  }
                  title={row.storeName}
                  value={boughtLabel(row.totalMinor, row.totalIsPartial)}
                  share={row.totalMinor / largestTotal}
                  color="var(--accent-cool)"
                  note={debtNote([row], row.outstandingMinor, row.isPartial, row.storeName)}
                />
              </li>
            ))}
            {otherStores.length > 0 && (
              <li className={cn(HOVER_ROW_CLASS, "relative flex items-center gap-2.5 px-1 py-2")}>
                <RankedRow
                  name={
                    <Link href={boughtHref(otherStores)} className={STRETCHED_LINK_CLASS}>
                      {otherName}
                    </Link>
                  }
                  title={otherName}
                  value={boughtLabel(
                    otherTotalMinor,
                    otherStores.some((row) => row.totalIsPartial),
                  )}
                  share={otherTotalMinor / largestTotal}
                  color="var(--accent-cool)"
                  note={debtNote(
                    otherStores,
                    otherDebtMinor,
                    otherStores.some((row) => row.isPartial),
                    otherName,
                  )}
                />
              </li>
            )}
          </RankedList>

          <RankedList title={t("byStore.categoriesLabel")}>
            {shownCategories.map((entry) => {
              const row = (
                <RankedRow
                  name={categoryName(entry.key)}
                  title={categoryName(entry.key)}
                  value={money(entry.valueMinor)}
                  share={entry.valueMinor / largestValue}
                  color="var(--accent)"
                  note={t("byStore.units", { count: entry.quantity })}
                />
              );
              return (
                <li key={entry.key ?? "uncategorized"}>
                  {/* The list has no "without category" filter, so that row has nowhere to go. */}
                  {entry.key ? (
                    <Link
                      href={dashboardListHref(locale, { views: [...BOUGHT_VIEWS], productTypes: [entry.key] })}
                      {...getPosthogDataAttributes(POSTHOG_EVENTS.DASHBOARD.PRODUCT_TYPE_SEGMENT_CLICKED, {
                        product_type: entry.key,
                      })}
                      className={LINK_ROW_CLASS}
                    >
                      {row}
                    </Link>
                  ) : (
                    <span className={ROW_CLASS}>{row}</span>
                  )}
                </li>
              );
            })}
            {otherCategories.length > 0 && (
              <li className={ROW_CLASS}>
                <RankedRow
                  name={t("byStore.otherCategories")}
                  title={t("byStore.otherCategories")}
                  value={money(otherValueMinor)}
                  share={otherValueMinor / largestValue}
                  color="var(--accent)"
                  note={t("byStore.units", { count: otherQuantity })}
                />
              </li>
            )}
          </RankedList>

          {(collection.spendByTypeIsPartial || stores.some((row) => row.totalIsPartial)) && (
            <p className="[font-size:12px] [line-height:1.5] [color:var(--text-muted)]">{t("byStore.partialNote")}</p>
          )}
        </div>
      </DashboardZoneCard>
    </>
  );
}
