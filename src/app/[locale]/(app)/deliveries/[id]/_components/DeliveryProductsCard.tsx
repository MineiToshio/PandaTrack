"use client";

import Link from "next/link";
import { Boxes } from "lucide-react";
import { useTranslations } from "next-intl";
import CollapsibleSubcard from "@/components/modules/CollapsibleSubcard";
import Eyebrow from "@/components/core/Eyebrow";
import StatusChip from "@/components/core/StatusChip";
import { getStoreProductTypeIcon } from "@/lib/catalog/storeProductTypeIcons";
import { formatDomainDate } from "@/lib/domainDate";
import { ROUTES } from "@/lib/constants";
import type { DeliveryStatus } from "../../../../../../../generated/prisma/client";
import type { DeliveryDetailSourceOrderGroup } from "@/lib/data/deliveries/deliveryQueries";

type DeliveryProductsCardProps = {
  sourceOrders: DeliveryDetailSourceOrderGroup[];
  /** Live (optimistic) delivery status — drives every per-item state chip. */
  status: DeliveryStatus;
  productCount: number;
  locale: string;
};

/** Per-item state mirrors the delivery lifecycle (spec §3). */
function itemStateForStatus(status: DeliveryStatus): "IN_TRANSIT" | "DELIVERED" | "ARRIVED_AT_STORE" {
  if (status === "DELIVERED") return "DELIVERED";
  if (status === "CANCELLED") return "ARRIVED_AT_STORE";
  return "IN_TRANSIT";
}

export default function DeliveryProductsCard({
  sourceOrders,
  status,
  productCount,
  locale,
}: DeliveryProductsCardProps) {
  const t = useTranslations("deliveries");
  const itemState = itemStateForStatus(status);

  return (
    <CollapsibleSubcard
      eyebrow={
        <Eyebrow variant="chip" tone="cool" icon={Boxes}>
          {t("detail.products.title")}
        </Eyebrow>
      }
      meta={productCount}
      topAccent="cool"
      defaultOpen
    >
      <ul role="list" className="flex flex-col">
        {sourceOrders.flatMap((group) =>
          group.items.map((item) => {
            const ItemIcon = getStoreProductTypeIcon(item.productTypeKey ?? "");
            return (
              <li
                key={item.id}
                className="grid [grid-template-columns:32px_minmax(0,1fr)_50px] items-center gap-3 py-2 [border-bottom:1px_solid_var(--border)] last:border-b-0"
              >
                <span
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] [color:var(--accent-cool)] [background:color-mix(in_oklch,var(--accent-cool)_10%,transparent)]"
                  aria-hidden
                >
                  <ItemIcon width={14} height={14} />
                </span>
                <div className="flex min-w-0 flex-col items-start gap-1">
                  <Link
                    href={`/${locale}${ROUTES.orders}/${group.orderId}`}
                    className="max-w-full min-w-0 [font-size:var(--text-body)] break-words [color:var(--text-primary)] hover:underline"
                  >
                    {item.name}
                  </Link>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <StatusChip kind="itemDeliveryState" value={itemState} size="sm" />
                    <span className="[font-size:var(--text-caption)] [color:var(--text-muted)]">
                      {t("detail.products.purchased", { date: formatDomainDate(group.orderDate, locale) })}
                    </span>
                  </span>
                </div>
                <span className="text-right [font-size:var(--text-caption)] [color:var(--text-secondary)] tabular-nums">
                  {t("list.card.itemQuantity", { quantity: item.quantity })}
                </span>
              </li>
            );
          }),
        )}
      </ul>
    </CollapsibleSubcard>
  );
}
