---
id: WO-06
type: WORK_ORDER
slug: deliveries-list
title: Deliveries List
status: ACTIVE
parent: BP-01
source_features:
  - FEAT-0015
source_issue: 102
last_updated: 2026-12-11
implementation_status: IMPLEMENTED
---

# WO-06 Deliveries List

> **Update 2026-12-24.** Without a status filter the list hides cancelled deliveries and shows cost only when known. Current behavior: [FRD-08 · Arrivals](../../frd-08-delivery-management.md#arrivals-shorter-capture-correction-and-undo-2026-12-24).

## Summary

Implement the deliveries workspace list with expandable cards, summary metadata (store, shipping date, expected arrival range, status, received date when delivered), pagination, and Newest first by default. Expanded cards show a flat product list for that delivery. No filters in this slice; filters land in [`WO-07`](wo-07-deliveries-list-filters.md).

## Prerequisites

- [`WO-01`](wo-01-delivery-foundation.md) — delivery data-access module
- [`WO-02`](wo-02-delivery-create.md) supplied the delivery persistence now used by arrivals.

## In Scope

- deliveries list route under `src/app/[locale]/(app)/deliveries`
- initial empty state links to Orders to log an arrival
- paginated list query for deliveries with their product rows
- expandable delivery cards, patterned after orders for visual parity
- summary metadata per card: store, shipping date, expected arrival range, status, received date when delivered
- expansion surface per card showing the products included in that delivery as one flat list
- default sort: in transit first by newest shipping date, delivered next by newest arrival date, then cancelled by newest shipping date. Shipping date descending breaks arrival-date ties, and ID ascending breaks remaining ties
- empty, loading, and error states
- link from each card into the delivery detail view (`WO-03`)
- `Expand all` / `Collapse all` toggle above the list, driving a shared multi-open expansion set (desktop table included) for the current page + filter
- PostHog analytics events for list view and card expansion
- automated tests covering the list path (at minimum one E2E that lists existing deliveries, expands a card to show its products, and opens the delivery detail view)

## Out of Scope

- filters (covered in [`WO-07`](wo-07-deliveries-list-filters.md))
- arrival capture is owned by `FR-08-36` and `FR-08-38`
- edit flow (covered in [`WO-05`](wo-05-delivery-edit.md))
- detail view and actions (covered in `WO-03`, `WO-04`)
- dashboard aggregation

## Requirements

- `FR-08-29`, `FR-08-30`, `FR-08-31`
- `FR-08-32` (`FR-08-33` retired 2026-12-11)

## Blueprints

- [`BP-01`](../bp-01-delivery-management.md) — expandable-card decision, deliveries-list contract

## UX Notes

- The toolbar exposes search, filtering, and sort.
- Card expansion prioritizes scannability over traceability in this slice: products render as a flat list, without grouping or secondary source-order metadata.
- Multiple cards may be expanded simultaneously; the desktop table shares the same multi-open expansion set as the mobile cards, consistent with the orders list.
- An `Expand all` / `Collapse all` toggle (`src/components/core/ExpandAllToggle.tsx`) sits in a thin right-aligned row above the list, below the filter chips, shown only when the current page + filter has at least two rows. Its label shows the next action — `Expandir todo` / `Expand all` until every row on the current page + filter is expanded, then `Colapsar todo` / `Collapse all`; a partially-expanded list still reads `Expandir todo`. `aria-pressed` carries the tri-state (`true`/`false`/`mixed`) for assistive tech. Toggling fires `deliveries_list_expanded_all` / `deliveries_list_collapsed_all` (see Analytics).

## Technical Notes

- The list should follow the same pagination pattern already used by the collector workspace order and store listings rather than rendering one unbounded feed. **Updated (2026-07-23, owner-approved):** that shared pattern is now the `ListPagination` component with a user-selectable page size (10/25/50/100, default 25) — see [ADR 0018](../../../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md).
- The list query should return the minimal card payload needed for the collapsed view plus the flat product rows used by expansion.
- The detail link from each card is part of this slice's acceptance path, not an optional later enhancement.

## E2E Acceptance Tests

- The deliveries list opens with the In transit filter and sorts by most recent receipt.
- The empty list directs collectors to Orders to record their first arrival.
- Each delivery card shows store, shipping date, expected arrival range, and status. Delivered cards also show received date.
- A card expands to show the products included in that delivery as one flat list.
- The list paginates with the same collector-workspace interaction pattern used by orders and stores.
- Clicking into a delivery opens the detail view from [`WO-03`](wo-03-delivery-detail-read-only.md).

## Analytics

- PostHog event when the deliveries list view is opened
- PostHog event when a list card is expanded or collapsed
- PostHog event when the `Expand all` toggle expands every row (`deliveries_list_expanded_all`) or collapses every row (`deliveries_list_collapsed_all`)
