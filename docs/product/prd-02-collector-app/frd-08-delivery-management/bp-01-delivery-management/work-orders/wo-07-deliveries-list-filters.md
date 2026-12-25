---
id: WO-07
type: WORK_ORDER
slug: deliveries-list-filters
title: Deliveries List Filters
status: ACTIVE
parent: BP-01
source_features:
  - FEAT-0015
source_issue: 103
last_updated: 2026-12-11
implementation_status: IMPLEMENTED
---

# WO-07 Deliveries List Filters

> **Update 2026-12-24.** The bare route and the menu open `?status=all`, not `IN_TRANSIT`, and a first search no longer changes the status. The overdue filter uses the first expected day when there is no last one. Current behavior: [FRD-08 · Arrivals](../../frd-08-delivery-management.md#arrivals-shorter-capture-correction-and-undo-2026-12-24).

## Summary

Add URL-backed filters to the deliveries list with a default view of registered, non-cancelled deliveries using Newest first, preserved return context, and two distinct date-filter blocks. The collector can narrow deliveries by status, one store, product-name free text, shipping-date range, and expected-arrival range or preset. Active filters render as removable chips using the same collector-workspace interaction pattern as `Stores`.

This slice is separate from the list because the filter behavior now includes URL-backed defaults, status-aware preset logic, two date dimensions, chip management, and back-navigation preservation — enough complexity to be an independent vertical slice rather than a folded-in concern of the list.

## Prerequisites

- [`WO-06`](wo-06-deliveries-list.md) — the list the filters operate on

## In Scope

- filter sidebar patterned after `Stores`
- `status=all` and the `recent` sort by default
- optional status filter, including `IN_TRANSIT`
- store filter with single selection only
- product-name free-text filter applied inside the filter sidebar rather than as a separate top-level search
- product-name matching against any product included in the delivery using substring, case-insensitive, accent-insensitive search
- shipping-date range filter (`from` / `to`, backed by `Delivery.deliveryDate`)
- `expectedArrival` range filter (`from` / `to`) using interval-overlap semantics rather than full containment
- `expectedArrival` presets: `Overdue`, `Due today`, `Next 7 days`, `Next 14 days`, `This month`
- preset/manual synchronization for the expected-arrival block: choosing a preset updates the visible calendar range; editing the calendar manually clears the preset
- URL persistence of active filters (canonical URL state, back/forward behavior preserved)
- invalid URL-param handling: ignore invalid values, keep valid ones, and canonicalize the resulting URL
- removable chips for each active filter, following the `Stores` interaction pattern
- preserved `returnTo` navigation so detail → list returns the collector to the same filtered deliveries URL
- empty-filter state messaging
- PostHog analytics events for filter interactions
- automated tests covering the filter path (at minimum one E2E that applies filters, verifies the URL reflects the state, removes a chip, and observes the list updating, plus coverage for the explicit `all` default and clearing a selected status and expected-arrival presets)

## Out of Scope

- list rendering itself (covered in [`WO-06`](wo-06-deliveries-list.md))
- dashboard filters

## Requirements

- `FR-08-28`, `FR-08-29`

## Blueprints

- [`BP-01`](../bp-01-delivery-management.md) — list filter contract, chip pattern decision

## Route and URL Contract

The deliveries list route remains `/{locale}/deliveries`.

### Supported query params

> Implementation note (S16 sync): the param names below reflect what the route actually parses in `deliveryListingParams.ts`. Earlier drafts of this WO used `shippingDateFrom/To`, `expectedArrivalFrom/To`, and a single `expectedArrivalPreset` param; the shipped contract differs and is authoritative.

- `q` — free-text search over the delivery identifier and included product names
- `status` is repeatable. The default is `status=all`, which includes received and legacy in-transit records. Add `status=CANCELLED` explicitly to include cancelled or undone records in a status selection.
- `store` — single store id
- `product` — product-name-only free text
- `overdue` — boolean (`true` / `1`); the only persisted expected-arrival preset
- `arrivalFrom` / `arrivalTo` — manual expected-arrival range (interval overlap)
- `shippedFrom` / `shippedTo` — shipping-date range (backed by `Delivery.deliveryDate`)
- `sort` accepts `recent` (default, omitted), `oldest`, `eta-asc`, `store-asc`, or `store-desc`.
- `page`

The non-overdue expected-arrival presets (`Due today`, `Next 7 days`, `Next 14 days`, `This month`) do not persist as their own param: choosing one populates `arrivalFrom` / `arrivalTo`, and editing that range manually clears the preset selection in the UI.

### Default route behavior

The menu and the bare route open `?status=all`. A search keeps the chosen status. Clearing statuses returns to `all`. The overdue filter selects `IN_TRANSIT` and clears the expected-arrival range.

## Assumptions

- `WO-06` already owns the base list route, pagination, and card rendering. This slice extends that route instead of introducing a parallel filtered page.
- `Delivery.status` values already exist through [`WO-01`](wo-01-delivery-foundation.md) and include `IN_TRANSIT`, `DELIVERED`, and `CANCELLED`.

## UX Notes

- The filter sidebar follows the same drawer mental model already used by the collector workspace listings: the collector opens filters, changes selections, applies them, and sees the chip shell above the results update immediately.
- The default shows recorded arrivals as well as legacy in-transit deliveries.
- Store uses single selection only. This keeps the filter aligned with the one-delivery-one-store domain rule and avoids widening the slice into multi-store comparison behavior.
- Product-name search is scoped to products included in each delivery, not to store name.
- The date UI is split into two blocks because the two date concepts answer different collector questions:
  - `Shipping date` answers when the delivery was sent or registered as shipped.
  - `Expected arrival` answers when the collector expects the package to arrive.
- Chips for `Shipping date` and `Expected arrival` render separately so the collector can see which timeline dimension is currently narrowing the list.
- When filters produce no results, keep the active chips visible, show a reset affordance, and present a clear empty-state message that explains no deliveries matched the current filters.

## Technical Notes

### Filter semantics

- `status` supports direct filtering by persisted `Delivery.status`.
- `store` is one selected store id at a time.
- `q` matches any delivery whose included products contain a product name with the submitted query as a substring.
- Product-name matching must be case-insensitive and accent-insensitive.
- A delivery appears once even when multiple included products match the same `q` value.

### `Expected arrival` range semantics

Manual `expectedArrival` range filtering uses interval overlap, not full containment.

A delivery matches the submitted filter range when its expected-arrival range shares at least one day with the user-selected filter range.

Equivalent logic:

- delivery matches if `expectedArrivalFrom <= filterTo` and `expectedArrivalTo >= filterFrom`

Examples for filter range `2026-05-01` to `2026-05-15`:

- `2026-04-01` to `2026-06-15` → matches
- `2026-05-03` to `2026-05-20` → matches
- `2026-01-01` to `2026-05-05` → matches
- `2026-04-01` to `2026-04-30` → does not match
- `2026-05-16` to `2026-06-01` → does not match

Deliveries without a complete expected-arrival range do not match manual expected-arrival range filters or expected-arrival presets in this slice.

### Expected-arrival presets

Supported presets:

- `OVERDUE`
- `DUE_TODAY`
- `NEXT_7_DAYS`
- `NEXT_14_DAYS`
- `THIS_MONTH`

Preset behavior:

- choosing a preset populates the expected-arrival calendar UI with the corresponding derived range
- the preset remains visibly selected while that derived range is still intact
- manually editing the expected-arrival calendar clears the preset and the manual range becomes the source of truth
- preset selection and manual range are mutually exclusive within the expected-arrival block

`OVERDUE` is an active-follow-up shortcut, not a historical reporting shortcut. It must constrain the result set to active deliveries that are still in progress and should also update the visible status-filter state so the collector can see that active-delivery narrowing is part of the current filter combination.

### URL canonicalization

- Invalid filter values are ignored rather than causing a hard error.
- Valid filter values from the same URL are preserved.
- Generated filter URLs encode the status explicitly, including all statuses, and omit the default sort.
- Hydrating from a shared filtered URL should restore the same effective sidebar state and chip shell after parsing.

### Back navigation preservation

When a collector opens a delivery detail page from the filtered list, the detail link should carry the full current list URL through a `?returnTo=` parameter so the delivery detail back navigation can restore the same filtered deliveries view, including search text and pagination. Edit and return from edit carry the same list target. Clearing filters resets to page 1 and preserves the selected page size.

## Accessibility Notes

- The filter drawer must preserve keyboard focus, expose a proper dialog title, and support close via keyboard and overlay dismissal, matching the existing collector listing pattern.
- Status, preset, and chip controls must remain keyboard-operable and visibly focused.
- Changes that narrow the list to zero results should continue to expose meaningful empty-state messaging and a clear reset action for assistive-technology users.

## E2E Acceptance Tests

- Opening `/{locale}/deliveries` redirects to `?status=all` and shows registered non-cancelled deliveries. A chosen status survives reload and search. Clearing it restores `all`.
- Applying a store filter, a product-name text filter, a shipping-date range, or an expected-arrival range narrows the list and reflects the filter state in the URL.
- Reloading the page with a filtered URL restores the same filter state in the sidebar and chips.
- Removing a chip clears the corresponding filter and updates both the list and the URL.
- Multiple filters combine correctly (for example store + product-name + shipping-date range).
- Product-name search matches deliveries when at least one included product contains the query as a substring, regardless of casing or accent differences.
- Choosing an expected-arrival preset updates the visible calendar range to the derived dates for that preset.
- Manually editing the expected-arrival range after choosing a preset clears the preset selection and uses the manual range instead.
- An expected-arrival manual range matches deliveries by interval overlap rather than by full containment.
- Choosing `Overdue` selects `IN_TRANSIT` in the drawer and in the query. Direct links require `status=IN_TRANSIT` with `overdue=true` and clear the arrival range. Changing the status selection turns off `Overdue`.
- Invalid status values are dropped during canonicalization and valid repeated statuses are retained. Selecting all three explicit statuses keeps them in the URL and includes cancelled records.
- Opening a delivery from the filtered list and then returning from detail restores the same filtered deliveries URL and visible list state.

## Analytics

- `deliveries_list_filter_drawer_opened` records the applied chip count when the drawer opens.
- `deliveries_list_searched` records query presence and the resulting chip count when search is submitted.
- PostHog event per filter apply action, including active filter groups and `filter_count` equal to the applied chip count
- PostHog event when a chip is removed
