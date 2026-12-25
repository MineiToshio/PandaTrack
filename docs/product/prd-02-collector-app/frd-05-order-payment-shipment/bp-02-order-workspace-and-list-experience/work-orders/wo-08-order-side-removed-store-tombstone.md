---
id: WO-08
type: WORK_ORDER
slug: order-side-removed-store-tombstone
title: Order-Side Removed-Store Tombstone
status: ACTIVE
parent: BP-02
source_features: []
source_issue: 136
implementation_status: IMPLEMENTED
last_updated: 2026-12-25
---

# WO-08 Order-Side Removed-Store Tombstone

## Summary

**Current behavior.** Pedidos keeps listing the purchases of a removed (`REJECTED`) store. The store name stays plain text and the message is always visible text with an icon, in two places: a line of its own in the store group header, closed or open, and the first line of the product detail window. The message is neutral by default ("Esta tienda ya no está disponible.") and uses sanction wording only when the store's `removalReason` is the abuse category. **Ver tienda** is not offered for a removed store, because its public page answers not found. Nothing is hidden and paying, receiving and cancelling keep working.

The message was lost when the per-order list and detail were replaced by the store view and the product window, and was restored on 2026-12-25. The per-order surfaces this work order first shipped on (`OrderCard`, `OrdersTable`, `OrderDetailHero`) no longer exist.

This slice is the order-domain half of a cross-FRD requirement. The store-side moderation lifecycle, the `REJECTED` state, and the `Store.removalReason` enum are owned by [FRD-04 · BP-01 · WO-09](../../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md), which is already implemented. This slice only consumes them to render the tombstone; it introduces no new store-side state and never re-classifies removal reasons.

## In Scope

- Carry the referenced store's moderation `status` and `removalReason` in the read models that feed the two surfaces: `getPendingProductsByStore` (pending and history rows) and the product detail.
- Keep the store name visible as plain text and add the message where Pedidos surfaces a store with `store.status === "REJECTED"`: the store group header and the product detail window.
- Do not offer **Ver tienda** for a removed store.
- Use the sanction wording only when `isSanctionRemovalReason(store.removalReason)` is true (the abuse category); all other reasons use the neutral message.
- Add the tombstone strings to `src/i18n/locales/{es,en}/stores.json` under a dedicated `orderTombstone` group (see UX Notes for why `stores.json` and not `orders.json`).
- Keep every non-removed store unchanged: same name, same **Ver tienda** link, same layout.

## Out of Scope

- The store-side moderation actions, the `REJECTED` transition, the `Store.removalReason` column and `StoreRemovalReason` enum, and `isSanctionRemovalReason`: all owned by [FRD-04 · BP-01 · WO-09](../../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md).
- The public store surfaces (listing, search, store detail): a `REJECTED` store already 404s there by design; this slice touches only order surfaces.
- The Pay Products window. It is only an action on a store the collector already chose; the group header and the product detail that lead to it carry the message, and `FR-04-42` asks for it where an order surfaces its store.
- Delivery and dashboard surfaces that also render a store name (`DeliveryCard`, `DeliveriesTable`, `DeliveryDetailHero`, `DeliverySummaryCard`, `DashboardActivityRow` / `DashboardActivityZone`, `DashboardCollectionZone`). `FR-04-42` is scoped to collector orders; those other surfaces would show a stale store name for a removed store and are a documented sibling follow-up that will reuse the same `resolveStoreTombstone` helper and the same `stores.json` copy. See Dependencies and the Cross-domain notes in [FRD-04](../../../frd-04-store-domain/frd-04-store-domain.md) and [FRD-05](../../frd-05-order-payment-shipment.md).
- Links that still lead to not-found for a removed store: the one on the Deliveries card and the one in the dashboard top-stores list.
- The product edit page: it shows the store name without the message.
- Any change to order lifecycle, payments, deliveries, or filters.

## Requirements

- `FR-04-42` (owned by FRD-04, delivered here): collector orders referencing a `REJECTED` store keep rendering, with a neutral tombstone message by default and sanction wording only for an abuse `removalReason`.

Relevant business rule:

- `BR-04-23` (order-side portion): the persisted `removalReason` drives the message shown on referencing orders; neutral by default, sanction wording only for the abuse category.

Relevant acceptance criteria:

- `AC-04-22`: an order that references a removed store still renders; its store surface shows the neutral tombstone message by default and the sanction wording when the `removalReason` is an abuse category.

## Assumptions

- The store-side dependency is already satisfied. `Store.removalReason` (enum `StoreRemovalReason`: `DUPLICATE`, `CLOSED_OR_INACTIVE`, `FALSE_INFO`, `ABUSE`), the `REJECTED` status, and `isSanctionRemovalReason` (in `src/lib/store/removalReason.ts`, where only `ABUSE` is a sanction) all exist and are consumed as-is.
- The store group offers **Ver tienda** (`StoreGroupActions`). Its target 404s for a `REJECTED` store, so the link is not rendered there. The product detail window has no store link.
- The store row is retained by the tombstone (never hard-deleted), so `store.name` is still returned by the query. This slice preserves that historical name on the order surface rather than erasing it.

## UX Notes

Per-surface presentation (accompany the name, do not replace it):

- `StoreGroupHeader`: a full-width line under the row, aligned with the store name. It is not placed beside the name, where a phone leaves about 130px and the sentence would truncate, and it is not a tooltip: the whole header is one button, which cannot hold another control, and a phone has no hover.
- `ProductDetailModal`: the first line of the detail body, right under the header that carries the store name. The cancel, reopen and unassigned-money modes do not repeat it.

Neutral vs sanction:

- The two variants use distinct lucide icons (`Ban`, `ShieldAlert`) and distinct sentences, so the difference is never conveyed by color alone. Neutral uses `--text-secondary` and sanction uses `--warning-chip-text`.

Copy placement (`stores.json`, not `orders.json`):

- The copy is semantically about a store. A single `orderTombstone` group in `stores.json` is read by every order surface via `useTranslations("stores")` and by the future delivery and dashboard follow-ups.
- Keys: `orderTombstone.neutral` and `orderTombstone.sanction`.
  - `neutral` (es): `"Esta tienda ya no está disponible."` / (en): `"This store is no longer available."` (reuses the existing store-side wording).
  - `sanction` (es): `"Esta tienda fue retirada por incumplir nuestras políticas."` / (en): `"This store was removed for violating our policies."` The exact sanction wording is subject to copywriting review; the two-variant structure is fixed. The sanction copy never exposes the reporter identity or any report free text.

## Technical Notes

- Read models: `productInclude` (`productQueries.ts`) and `historySelect` (`productHistoryQueries.ts`) select `status` and `removalReason`; `getPendingProductsByStore` and `toProductDetail` pass both on.
- Types: `PendingProductsByStoreGroup["store"]`, `HistoryStoreSummary` and `ProductDetail["store"]` require both fields, so a client path that rebuilds the store without them does not compile.
- Variant helper: a pure function `resolveStoreTombstone(store)` in `src/lib/store/` (next to `removalReason.ts`) that returns whether the store is removed and which variant (`neutral` | `sanction`) applies, reusing `isSanctionRemovalReason`. It must never re-derive the abuse classification; it only reads the `removalReason` value that WO-09 persisted. This keeps the neutral-vs-sanction decision in one tested place shared by all surfaces.
- Shared presentation component: the route-level `StoreTombstoneNotice` in `src/app/[locale]/(app)/orders/_components/share/`, which takes the resolved `tone`. It is listed in `docs/design/components.md` under the route-scoped composites. If the delivery and dashboard follow-ups adopt it, it is promoted to `src/components/modules` at that point.
- Data boundary: the fields are read in the data layer, never queried from the components, per `.agents/rules/prisma-data-layer.mdc`.

## Accessibility Notes

- The tombstone is not signaled by color alone: the message is real, visible text and its icon is decorative (`.agents/rules/role-accessibility.mdc`, ADR 0006).
- In the store group header the message is also the accessible description of the button that opens the group, so a collector tabbing from store to store hears it.

## Observability Notes

- No analytics. The tombstone is a passive render with no clickable interaction, so it does not meet the `posthog-events.mdc` "meaningful clickable interaction" bar. No `POSTHOG_EVENTS` entry is added.

## Dependencies

- [FRD-04 · BP-01 · WO-09](../../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md) is already implemented: it introduced the `REJECTED` status, the `Store.removalReason` enum, and the `isSanctionRemovalReason` helper that this slice reads. The dependency is satisfied, so this slice can be implemented now.
- Sibling follow-up (not blocking): the delivery and dashboard surfaces that render a store name should later show the same tombstone marker, reusing `resolveStoreTombstone` and the `stores.json` copy this slice introduces. Tracked as a documented gap, not part of this slice.

## Affected Surfaces

- store group header: `StoreGroupHeader`
- store group actions: `StoreGroupActions` (no **Ver tienda**)
- product detail window: `ProductDetailModal`
- the read models in `src/lib/data/orders/` that feed them

## Testing

- Unit (required): `resolveStoreTombstone` variant selection across a non-removed store, each neutral reason (`DUPLICATE`, `CLOSED_OR_INACTIVE`, `FALSE_INFO`), and the sanction reason (`ABUSE`).
- Component (required): `StoreGroupHeader` and `ProductDetailModal` show the matching message for a `REJECTED` store, neutral and sanction, and nothing for an available one; a removed store has no **Ver tienda** and keeps its payment action.
- Read models (required): both product reads select the two fields, and the list and the detail projection pass them on.
- E2E (deferred, documented): a full cross-domain scenario (create an order, remove its store as an admin, then view the order as the collector) is disproportionate for a passive render that does not depend on routing, redirects, or form submission. `e2e/store-moderation.spec.ts` and `signInAsAdmin` exist but the moderation spec does not create orders, so the scenario would need a new seeded order-plus-store fixture. Coverage is provided at the unit and component level for this slice; the end-to-end path is a documented follow-up to add alongside the delivery and dashboard tombstone work.

## Notes

- This work order was created as the split-off follow-up of [FRD-04 · BP-01 · WO-09](../../../frd-04-store-domain/bp-01-store-public-trust-system/work-orders/wo-09-store-approval-and-removal.md) and enriched to implementation-ready in its own pass.
- Cross-domain reference: see the FRD-04 Cross-domain notes entry for the order-side tombstone and the matching design record in [FDD-05](../../fdd-05-order-payment-shipment.md).
