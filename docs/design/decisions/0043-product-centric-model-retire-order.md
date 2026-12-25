---
title: "ADR 0043 - Product-centric model, retire Order"
date: 2026-12-12
status: accepted
session: "Collector model simplification"
owner: "PandaTrack product owner"
trigger: "Collectors track products at a store and receive them independently."
updates: "prisma/schema.prisma, docs/development/database-schema.md"
extends: "0024, 0025, 0032, 0033, 0042"
---

# 0043: Product-centric model, retire Order

> [ADR 0044](0044-direct-product-allocations.md) supersedes the transitional split representation and rollout. The original decision below is historical for that scope.

## Context

A single transfer may cover products entered at different times. A delivery can mix batches, and
products entered together may arrive separately. The order header makes dates, settlement and
cancellation depend on siblings. The owner approved removing it before launch. The original transition preserved the old schema while consumers moved to products.

## Decision

Adopt reduced C. Each `PurchasedProduct` belongs directly to a collector and store. Keep item IDs,
quantity, category, position, price and timestamps. Copy order date, arrival window, note, currency,
FX rate and rate base. An immutable `batchId` inherits the order ID for traceability, one creation
credit per intake and split-arrival medals. It has no parent row. A new intake requires at least
one product. One product remains an indivisible delivery unit regardless of quantity.

`lineTotal` includes the product's share of charges. Keep nullable `unitPrice` as entered. Flag
missing prices, price differences and inferred multi-product payments with `isEstimated`.
Pending, received and cancelled are product scopes. The Orders workspace uses the former Por tienda layout as its only view and defaults to pending products. Keep store readiness independent.
Derive transit and receipt from the sole non-cancelled delivery link and retain cancelled links.
Keep delivery cost, currency and FX once on the parcel, including parcels without products.

Keep `StorePayment` as the cash record. A final `PaymentAllocation` has one required product and
an amount. Free credit equals cash less all assigned money. Cancellation keeps the reason and
latest cancellation event timestamp (an import timestamp for historical records). Retained money
is lost. Leave disposition unknown when no allocation survives. Never infer a refund. Future
cancellation requires confirming estimates, refusing live delivery links and choosing whether to
retain the product's allocations or release them as credit.

## Alternatives considered

- **A, change only the store view.** Cheap and reversible. Shared dates and hidden order-level debt
  still constrain product actions.
- **B, keep an optional purchase header.** Preserves shared charges but requires two paths for dates,
  payment limits, totals and cancellation.
- **Full C, replace the header with obligations, common charges or a persistent origin, retaining
  manual settlement and account adjustments.** More expressive, but recreates shared ownership of
  debt. Keep historical declarations in the source archive. Account adjustments still block migration.

## Historical import rationale (completed)

1. Work in integer minor units. CLP, JPY and KRW use steps of 100 in the common storage scale.
   Allocate the declared total by unit price times quantity. Divide equally when all weights are
   missing or zero. In a mixed batch keep known line amounts and divide a positive remainder equally
   among unpriced lines. If the known amounts exhaust the total, divide the entire batch equally
   as an estimate and require owner review. Never fill in a missing unit price.
2. Floor exact shares, then assign leftover steps by descending fractional remainder and ascending
   position. Reserve every explicit allocation before processing shared ones in payment date,
   allocation creation time and ID order. Weight each by remaining line capacity and subtract each
   share before the next payment. Reject excess, foreign destinations, incompatible dates and empty
   batches. Never move a received product's debt to a pending sibling.
3. Compare open balances on pending products separately from unrecorded payments on received ones.
   Received balances and unassigned credit can coexist. Never clamp negative balances.
4. Keep each source's FX context. For dashboard spend group by original batch and reporting period
   using the transfer date, round the source sum once as in `dashboardRollup.ts`, then distribute
   the rounded result by nominal amounts. Preserve missing or stale FX for reconciliation.
   Count each store transfer once.

## Final storage and recovery

The initial import is complete. Manual marks contributed no cash. The approved prices, later
edits and current parcel membership live on products and their links. Never repeat the import.
The original transition kept parent allocations with split children. Release A converted those
destinations once, preserving payment identity, amounts, timestamps and delivery provenance.

Release B removes the header, its history, item and payment tables, old parcel links, adjustment
storage and split representation. Backups preserve historical evidence. The batch identifier
continues to group intake, points and split arrivals without a parent record. Follow the
[release procedure](../../development/product-model-cutover.md) for verification and recovery.

## References

- [Order domain foundation](../../product/prd-02-collector-app/frd-05-order-payment-shipment/bp-01-order-domain-foundation/bp-01-order-domain-foundation.md)
- [Database schema](../../development/database-schema.md#orders-and-deliveries)

## Update 2026-12-24

Since 2026-12-24, there is no "prices are approximate" checkbox and no multi-product photo review; `isEstimated` is set only by the system when a price or a payment split is derived ([ADR 0047](0047-single-add-purchase-form.md)).
