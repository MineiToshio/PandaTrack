"use client";

import { HandCoins } from "lucide-react";
import { useTranslations } from "next-intl";
import Button from "@/components/core/Button/Button";
import ViewTransitionLink from "@/components/core/ViewTransitionLink";
import { ROUTES } from "@/lib/constants";
import { hasProductsToPay } from "@/lib/orders/storePaymentPresentation";
import { resolveStoreTombstone } from "@/lib/store/storeTombstone";
import type { PendingProductsByStoreGroup } from "@/lib/data/orders/pendingProductsByStoreQueries";

type StoreGroupActionsProps = {
  store: PendingProductsByStoreGroup["store"];
  debts: PendingProductsByStoreGroup["debts"];
  locale: string;
  onRegisterPayment?: () => void;
  className?: string;
};

export default function StoreGroupActions({
  store,
  debts,
  locale,
  onRegisterPayment,
  className,
}: StoreGroupActionsProps) {
  const t = useTranslations("orderListing");
  const canRegisterPayment = Boolean(onRegisterPayment) && hasProductsToPay(debts);
  // The public page of a removed store answers not found.
  const hasPublicPage = !resolveStoreTombstone(store).isRemoved;
  const storeHref = `/${locale}${ROUTES.stores}/${store.slug}`;

  return (
    <div className={className}>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        leadingIcon={<HandCoins size={14} aria-hidden />}
        onClick={onRegisterPayment}
        disabled={!canRegisterPayment}
        title={canRegisterPayment ? undefined : t("storeView.registerPaymentDisabledHint")}
        aria-label={canRegisterPayment ? undefined : t("storeView.registerPaymentDisabledHint")}
      >
        {t("storeView.registerPayment")}
      </Button>

      {hasPublicPage && (
        <ViewTransitionLink
          href={storeHref}
          viewTransitionEntity="store"
          // `min-h-11` rather than a `::before`: this cluster's neighbours are other controls at
          // `gap-2`, and two pseudo-expansions closer than their insets hand the whole contested
          // band to the later one in the DOM (`interface-patterns.md` §12). A real 44px box cannot
          // mis-target. Dropped back to the compact height from `md` up, where the pointer is
          // precise and the row is denser.
          className="inline-flex min-h-11 items-center gap-1 rounded-[var(--radius-md)] px-2 [font-size:var(--text-caption)] [color:var(--text-secondary)] hover:[color:var(--text-primary)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:[outline-color:var(--focus-ring)] md:min-h-9"
        >
          {t("storeView.viewStore")}
        </ViewTransitionLink>
      )}
    </div>
  );
}
