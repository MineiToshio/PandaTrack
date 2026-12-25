---
id: BP-02
type: BLUEPRINT
slug: order-workspace-and-list-experience
title: Order Workspace and List Experience
status: ACTIVE
parent: FRD-05
children:
  - WO-04
  - WO-05
  - WO-06
  - WO-07
  - WO-08
last_updated: 2026-12-22
implementation_status: PARTIALLY_IMPLEMENTED
---

# BP-02 Order Workspace and List Experience

> **Update 2026-12-24.** One add form (`ProductForm` with `PaidAmountField`, `usePaidColumn`, `useIntakeDraft`, `OrderStoreField` and `photoIntake/`) replaces the method chooser and the photo review; the list gains the cash strip (`getCashSummary`), the received-without-payment notice and the `ready` and `due` filters backed by `src/lib/orders/paymentDue.ts` and `productArrivalWindow.ts`. Current behavior: [FRD-05 · Adding a purchase and reading the list](../frd-05-order-payment-shipment.md#adding-a-purchase-and-reading-the-list-2026-12-24).

> Current contract under ADR 0044. An assignment always funds one product with positive minor units. An intake can distribute money over several products. Unassigned cash stays at the store, and received balances stay separate from pending obligations. Manual paid marks, header remainders and account write-offs are retired. This takes precedence over the original order workflow below.

> ADR 0043 replaces the earlier order workspace and payment controls. Use the current requirements in the owning FRD for implementation. This blueprint records the prior delivery scope.

## Purpose

Pedidos is the signed-in home at `/orders?view=pending`. The cash strip and its shortcuts are account-wide. The shared form saves to pending Orders. Product details open over the list; edits return to their originating scope.

Define how collectors create, inspect, edit, filter, and act on orders across the private workspace.

## Runtime Components

Legacy per-order components listed below are historical. Current modules include `StoreGroupedView`, `CashStrip`, `ProductDetailProvider` and `ProductForm` under `src/app/[locale]/(app)/orders/_components/`.

- order routes under `src/app/[locale]/(app)/orders`
- order detail route and route-level components
- shared searchable select for store input
- spreadsheet-style item-entry component
- private note component patterned after `Stores`
- expandable order cards and filter sidebar components

## Architecture Decisions

- Orders should use expandable cards rather than a rigid table so the same surface can carry status chips, overdue signals, payment progress, and mobile-friendly expansion.
- The order create/edit form should place the item spreadsheet last so the user establishes the order context before entering many line items.
- The order detail view should keep the private note editable outside full edit mode, matching the mental model already established in `Stores`, including clearing the note by saving an empty trimmed value.
- Action overload should be reduced by using one primary action and one secondary affordance. When edit is the clearly dominant secondary task, that affordance should be a split pattern: visible `Edit` plus a small adjacent overflow trigger for the remaining actions.
- The detail-view action bar must adapt to the order status so collectors always see a meaningful primary action:
  - `OPEN`, `PARTIALLY_IN_TRANSIT`, `IN_TRANSIT`, `PARTIALLY_DELIVERED`: primary `It arrived` when at least one product is eligible · visible `Edit` · overflow with `View store`, `Cancel`, and `Delete`.
  - `COMPLETED`: same visible layout as above; overflow still includes `View store`, while `Cancel` and `Delete` remain visible but disabled with a tooltip that explains the eligibility rule.
  - `CANCELLED`: primary `Reactivate` · `More` with `View store` and `Delete` only (edit is not offered on cancelled orders; reactivate first if the collector needs to mutate data).
- The detail view uses a two-column layout on `lg` and above: **left (main)** column — `OrderDetailHero`, then the **items** subcard, then the **read-only order history** as a `CollapsibleSubcard` matching the items subcard. **Right** column (sticky) — **payment summary + payment list/add form** (`OrderPaymentsAsideCard`), then the actions card, then the **private note**. On smaller breakpoints the grid stacks: **hero → items → payments → note → actions** (no sticky rail; the sticky action bar owns the primary CTA), and **history is not rendered below `lg`**. See [`WO-05`](work-orders/wo-05-order-detail-view-private-note-payments-panel-and-action-menu.md).
- Product-name search belongs inside the filter sidebar as one free-text filter rather than a global omnibox.
- The orders list applies a default status filter of active orders (`OPEN`, `PARTIALLY_IN_TRANSIT`, `IN_TRANSIT`, `PARTIALLY_DELIVERED`) when no filter state is present in the URL. This keeps the collector focused on orders that need attention without requiring manual setup on every visit. The route canonicalizes to an explicit query string with those four `status` params, the filter UI shows a grouped `Solo activas` chip, and the status options inside the filter sidebar remain checked to match the visible results. The `Restablecer` button returns to that explicit default active-orders URL and appears only when at least one filter beyond the default active view is currently applied.
- The back link from the order detail page to the orders list uses a `?returnTo=` query parameter carrying the encoded previous list URL. This preserves the collector's filter and pagination state across the list → detail → list navigation cycle, consistent with the `?returnTo=order-create` redirect contract already used in the order create flow.
- The order detail page exposes `View store` inside the `More` menu. That link passes the full current order-detail URL through `?returnTo=` to the store detail route so the store page back link can return the collector to the same order detail context.

## Contracts

- order form contract:
  - input: order foundation data plus item rows
  - output: validated create or edit payload
  - store field is the first input so the collector discovers a missing store before filling other data
- store-creation redirect contract:
  - when the collector triggers "Create store" from the store selector, the redirect carries `?returnTo=order-create` so the store creation flow can return the user to order create instead of the default store list
  - if the collector typed a store name that yielded no results, the redirect also carries `&name={value}` to prefill the store name field
  - after the store is saved, the collector is redirected to `/orders/new?store={id}` with the new store preselected
- detail action contract:
  - input: current order state, payment records, delivery associations, and product eligibility
  - output: availability and disabled-state reasons for `It arrived`, `Edit`, `View store`, `Cancel`, `Delete`, and `Reactivate` so the UI can render each affordance enabled, disabled with tooltip, or hidden according to the status-driven action bar above
  - shared eligibility rule: `Cancel` and `Delete` share the same block condition — at least one item linked to a non-cancelled delivery — and must surface the same unlink-first tooltip when disabled
- list filter contract:
  - input: date range, store, product type, status, free-text product query, `fxPending` reconciliation flag
  - output: URL-canonical filter state plus result chips
  - `fxPending=true` maps to the derived FX-pending predicate (currency ≠ base currency AND the stored rate cannot convert into that base — missing, `<= 0`, or tagged with a different `exchangeRateBaseCode` — AND status ≠ `CANCELLED`). Handled by `parseOrderListingParams` in `src/app/[locale]/(app)/orders/_utils/orderListingParams.ts` and `buildFxPendingWhere` in `src/lib/data/orders/orderQueries.ts`, which composes the shared `buildNeedsFxReconciliationWhere` fragment from `src/lib/fx/reconciliation.ts` so the filter, its count, the modal rows and the dashboard rollup share one definition (ADR 0024)
  - `FxReconciliationModal` at `src/app/[locale]/(app)/orders/_components/FxReconciliationModal.tsx` is the reconciliation entry point (triggered from the orders list banner via `FxAnnouncer`); applying a rate there stores it together with the base currency it converts into, which is what takes the order out of the pending set. The Settings currency-change writes nothing to orders; it only moves the base the derivation compares against and offers an optional shortcut here to reconcile
- read-model store shape:
  - the list (`getOrdersList`) and detail (`getOrderDetail`) read models expose the referenced store as `{ id, name, slug, status, removalReason }`. The added `status` and `removalReason` fields let the order surfaces render the removed-store tombstone (`FR-04-42`) without a second query, consuming the values persisted by [FRD-04 · BP-01 · WO-09](../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md); see [`WO-08`](work-orders/wo-08-order-side-removed-store-tombstone.md)

## Operational Priorities

- fast keyboard entry
- clear action hierarchy
- compact but readable status signals
- URL-driven list state
- mobile-safe expansion patterns

## Dependencies

- `BP-01` order persistence and summary contracts
- store selection and catalog data from [`FRD-04`](../../frd-04-store-domain/frd-04-store-domain.md)
- base-currency preference defaults from [`FRD-07`](../../frd-07-user-settings/frd-07-user-settings.md)

## Risks

- spreadsheet keyboard support can become fragile if the component also takes on too many visual responsibilities
- a crowded detail header can regress clarity if action hierarchy is not enforced strictly
- free-text product search can be misleading if matching rules are not documented consistently

## Extension Points

- richer saved views for orders
- dashboard deep links back into filtered order lists
- bulk order actions in a later admin-like workflow

## Implementation Plan

```mermaid
flowchart LR
  WO04["WO-04 Order Create and Edit Form With Spreadsheet-Style Item Entry"]
  WO05["WO-05 Order Detail View, Private Note, Payments Panel, and Action Menu"]
  WO06["WO-06 Orders List, Filters, Expansion Rows, and Overdue Payment Signals"]
  WO07["WO-07 Currency Reconciliation Filter (planned — depends on FRD-07)"]

  WO04 --> WO05
  WO04 --> WO06
  WO06 -.-> WO07
```

- `WO-04` must happen first because the detail and list experiences both depend on the finalized form inputs and item-entry behavior.
- After `WO-04`, `WO-05` and `WO-06` can progress in parallel.
- `WO-05` should still reuse payment contracts from `BP-01 / WO-03` once they land.
- `WO-07` covers `FR-05-36` through `FR-05-38` (the `Needs currency update` filter and bulk FX reconciliation flow). It is explicitly out of scope for `WO-06` and depends on FRD-07 WO-05 being complete.

## Linked Work Orders

- `work-orders/wo-04-order-create-and-edit-form-with-spreadsheet-style-item-entry.md`
- `work-orders/wo-05-order-detail-view-private-note-payments-panel-and-action-menu.md`
- `work-orders/wo-06-orders-list-filters-expansion-rows-and-overdue-payment-signals.md`
- `work-orders/wo-07-currency-reconciliation-filter-and-bulk-fx-reconciliation.md`
- `work-orders/wo-08-order-side-removed-store-tombstone.md` (planned cross-FRD follow-up: renders the order-side tombstone for a removed store; consumes `Store.removalReason` and the `REJECTED` status from [FRD-04 · BP-01 · WO-09](../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md))
