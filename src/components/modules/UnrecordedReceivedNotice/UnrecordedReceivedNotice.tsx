"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import posthog from "posthog-js";
import Button from "@/components/core/Button/Button";
import { buttonVariants } from "@/components/core/Button/buttonVariants";
import { usePayProducts } from "@/components/modules/PayProducts";
import { getPosthogDataAttributes } from "@/lib/analytics/posthogDataAttributes";
import { POSTHOG_EVENTS, ROUTES } from "@/lib/constants";
import { formatAmountSymbolOnly, formatAmountWithSymbol } from "@/lib/currency";
import type { UnrecordedReceivedStore } from "@/lib/data/orders/unrecordedReceivedQueries";

export type UnrecordedReceivedNoticeProps = {
  stores: UnrecordedReceivedStore[];
  locale: string;
  surface: "orders" | "dashboard" | "store";
};

const RECEIVED_WITH_BALANCE_QUERY = "view=received&balance=true";

/** One amount per currency across every store. The code is only needed when there are several. */
function formatTotals(stores: UnrecordedReceivedStore[], locale: string): string {
  const byCurrency = new Map<string, number>();
  for (const { currencyCode, amountMinor } of stores.flatMap((store) => store.totals)) {
    byCurrency.set(currencyCode, (byCurrency.get(currencyCode) ?? 0) + amountMinor);
  }
  const format = byCurrency.size > 1 ? formatAmountWithSymbol : formatAmountSymbolOnly;
  const amounts = [...byCurrency].map(([currencyCode, minor]) => format(minor, currencyCode, locale));
  return new Intl.ListFormat(locale, { type: "conjunction" }).format(amounts);
}

/**
 * Products already received whose payment was never recorded. It is not debt, so it stands apart
 * from every debt figure and offers the one thing to do about it: record the payment.
 */
export default function UnrecordedReceivedNotice({ stores, locale, surface }: UnrecordedReceivedNoticeProps) {
  const t = useTranslations("cashStrip.notice");
  const searchParams = useSearchParams();
  const { openPayment } = usePayProducts();

  if (stores.length === 0) return null;

  const [store] = stores;
  const isSingleStore = stores.length === 1;
  // On the very list the button would open, each store already offers its own payment.
  const isOnItsList =
    surface === "orders" && searchParams.getAll("view").join() === "received" && searchParams.get("balance") === "true";
  const eventProps = { surface, store_count: stores.length };

  const handleRegister = () => {
    posthog.capture(POSTHOG_EVENTS.ORDER.UNRECORDED_NOTICE_CLICKED, eventProps);
    openPayment({
      storeId: store.storeId,
      storeName: store.storeName,
      source: "notice",
      products: store.products,
    });
  };

  return (
    <section
      aria-label={t("label")}
      className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[var(--radius-md)] px-3 py-2 [background:var(--surface-elevated)] [border:1px_solid_var(--border)]"
    >
      <p className="min-w-0 flex-1 basis-[190px] [font-size:13px] [line-height:1.35] [color:var(--text-secondary)]">
        {t.rich("body", {
          amount: formatTotals(stores, locale),
          strong: (chunks) => (
            <strong className="[font-weight:var(--font-weight-title)] [color:var(--text-primary)] tabular-nums">
              {chunks}
            </strong>
          ),
        })}
        {surface === "dashboard" && ` ${t("notDebt")}`}
        {!isSingleStore && isOnItsList && ` ${t("chooseStore")}`}
      </p>
      {isSingleStore ? (
        <Button type="button" variant="tonal" size="md" className="shrink-0" onClick={handleRegister}>
          {t("register")}
        </Button>
      ) : (
        !isOnItsList && (
          <Link
            href={`/${locale}${ROUTES.orders}?${RECEIVED_WITH_BALANCE_QUERY}`}
            className={buttonVariants({ variant: "tonal", size: "md", className: "shrink-0" })}
            {...getPosthogDataAttributes(POSTHOG_EVENTS.ORDER.UNRECORDED_NOTICE_CLICKED, eventProps)}
          >
            {t("register")}
          </Link>
        )
      )}
    </section>
  );
}
