"use client";

import { useTranslations } from "next-intl";
import { Store } from "lucide-react";
import EmptyState from "@/components/modules/EmptyState";
import type { ProductView } from "@/lib/data/orders/pendingProductsByStoreQueries";
import StoreProductGroup, { type ProductGroup } from "./StoreProductGroup";

type Props = {
  groups: ProductGroup[];
  view: ProductView;
  matching: boolean;
  returnTo: string;
  locale: string;
  today: Date;
  baseCurrencyCode: string | null;
};

export default function StoreGroupedView({ groups, matching, ...props }: Props) {
  const t = useTranslations("orders.products");
  if (!groups.length) {
    return (
      <EmptyState
        appearance="card"
        headingAs="h2"
        icon={<Store aria-hidden />}
        title={t(matching ? "noResults" : "empty")}
      />
    );
  }
  return (
    <div className="space-y-3">
      {groups.map((group) => (
        <StoreProductGroup key={group.store.id} group={group} initialOpen={matching} {...props} />
      ))}
    </div>
  );
}
