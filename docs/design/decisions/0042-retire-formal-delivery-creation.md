---
title: "ADR 0042 - Record deliveries on receipt"
date: 2026-12-11
status: accepted
---

# 0042: Record deliveries on receipt

> [ADR 0044](0044-direct-product-allocations.md) supersedes order-level delivery membership. The original decision below is historical for that scope.
>
> [ADR 0048](0048-correct-and-undo-an-arrival.md) replaces reopening a received delivery, and `FRD-08 · FR-08-55` replaces the `status=IN_TRANSIT` default: the list opens on every delivery except cancelled ones.

## Context

The owner approved retiring formal creation. The decision uses the report’s post-capture cohort. All 14 production deliveries with an arrival event used an arrival flow, 13 from By store and one from an individual order. The wizard had zero recorded production use. Seven earlier rows were consistent with the development-to-production transfer. This evidence comes from one active collector.

## Decision

- Record deliveries through Quick Arrival or By store once products reach the collector. A partial receipt can create its own delivery. There is no dedicated entry for a partial shipment still in transit.
- Keep the list, detail, and correction cycle. Reopening moves a delivery back to In transit so its products, dates, and cost can be corrected before recording receipt again.
- Open the menu and bare list at the explicit `status=IN_TRANSIT` default, with latest received date first as the default sort. Clearing the status opens `status=all`, including historical and cancelled deliveries.

## Alternatives considered

Keeping the wizard would retain pre-receipt tracking at the cost of maintaining a second creation flow with zero recorded production use. Opening on Received would show the same recent history for the observed collector and would hide cancelled or reopened records until the filter changed.

## Consequences

Existing delivery records require no migration. The retirement ends emission of the formal wizard's three analytics events. The detail page's mark-delivered action and the open question about settlement there remain in scope.

## References

- [Delivery Management FRD](../../product/prd-02-collector-app/frd-08-delivery-management/frd-08-delivery-management.md)
- [Delivery Management design](../../product/prd-02-collector-app/frd-08-delivery-management/fdd-08-delivery-management.md)

## Update 2026-12-24

Since 2026-12-24, Quick Arrival no longer asks for delivery cost, currency, exchange rate or dispatch date: the server sets cost zero and dispatch equal to arrival. A received delivery is corrected or undone rather than reopened ([ADR 0048](0048-correct-and-undo-an-arrival.md)), and the menu and the bare list open all non-cancelled deliveries.
