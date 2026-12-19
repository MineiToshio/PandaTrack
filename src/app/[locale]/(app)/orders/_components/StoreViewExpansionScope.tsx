import type { ReactNode } from "react";
import { ListExpandAllToggle, ListExpansionProvider } from "@/hooks/useListExpansion";
import { POSTHOG_EVENTS } from "@/lib/constants";

/** Wires the shared expand/collapse-all state to the store view's analytics events. */
const STORE_GROUP_EXPANSION_EVENTS = {
  cardExpanded: POSTHOG_EVENTS.ORDER.LIST_STORE_GROUP_EXPANDED,
  cardCollapsed: POSTHOG_EVENTS.ORDER.LIST_STORE_GROUP_COLLAPSED,
  expandedAll: POSTHOG_EVENTS.ORDER.LIST_EXPANDED_ALL,
  collapsedAll: POSTHOG_EVENTS.ORDER.LIST_COLLAPSED_ALL,
  idProp: "store_id",
};

type StoreViewExpansionScopeProps = {
  /** The applied-filter chips, sharing one row with the toggle. */
  chips: ReactNode;
  /** The data region (its Suspense boundary included), which renders `StoreGroupedView`. */
  children: ReactNode;
};

/**
 * The store view's chips row plus the one expansion set its "expand/collapse all" toggle and every
 * store group share. The provider wraps the row AND the data region, so the toggle, outside the
 * list's Suspense boundary, stays mounted while the list re-suspends on a filter change.
 */
export default function StoreViewExpansionScope({ chips, children }: StoreViewExpansionScopeProps) {
  return (
    <ListExpansionProvider events={STORE_GROUP_EXPANSION_EVENTS}>
      {/* Chips left, toggle pinned right. `empty:hidden` drops the row when there are neither chips
          nor a toggle. `flex-wrap`: chips never truncate, so at 375px a long one would push the
          toggle out of the viewport; it drops below the chips instead, still right-aligned. */}
      <div className="flex flex-wrap items-center gap-3 empty:hidden">
        {chips}
        <ListExpandAllToggle className="ml-auto shrink-0" />
      </div>
      {children}
    </ListExpansionProvider>
  );
}
