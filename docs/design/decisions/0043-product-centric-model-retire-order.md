---
title: "ADR 0043 - Product-centric model, retire Order"
date: 2026-12-12
status: accepted
session: "Collector model simplification"
owner: "PandaTrack product owner"
trigger: "Collectors track products at a store and receive them independently."
updates: "prisma/schema.prisma, docs/development/database-schema.md, scripts/"
extends: "0024, 0025, 0032, 0033, 0042"
---

# 0043: Product-centric model, retire Order

> [ADR 0044](0044-direct-product-allocations.md) supersedes the transitional split representation and rollout. The original decision below is historical for that scope.

## Context

A single transfer may cover products entered at different times. A delivery can mix batches, and
products entered together may arrive separately. The order header makes dates, settlement and
cancellation depend on siblings. The owner approved removing it before launch. Other development
branches still read and write the original schema.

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

## Historical allocation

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
   The lifetime ceiling includes received products and equals non-cancelled cost less net cash.
   Net cash excludes losses. Preserve discrepancies as failures. Never clamp negative balances.
4. Keep each source's FX context. For dashboard spend group by original batch and reporting period
   using the transfer date, round the source sum once as in `dashboardRollup.ts`, then distribute
   the rounded result by nominal amounts. Preserve missing or stale FX for reconciliation.
   Do not sum legacy `OrderPayment` mirrors a second time.

## Migration evidence

A manual declaration moves no money. The production rehearsal found declarations on fully paid,
delivered orders. Accept them only when the validated sum of allocations equals the declared total,
the order is completed and every item is delivered. Keep `OrderItem.paidDeclaredAt` unchanged.
There is no corresponding product field. Record each timestamp with hashed batch and product IDs
in `manualMarks`. Refuse all other marked orders before writing. Never infer a payment from a mark.

Preserve every pending unit price, paid amount and balance. Review `pendingMissingPrices` separately.
For an unpriced single line keep `unitPrice` null, assign the exact order total to `lineTotal` and
set `isEstimated`. Historical estimates may use the allocation rules above.

## Consequences and rollout

Follow the [production runbook](../../development/product-model-cutover.md). A build can apply
schema changes without populating products. The Orders page has no legacy fallback.

1. Rehearse the candidate on a restored copy. Hold promotion, pause writes and jobs, archive the
   frozen database and verify a restore. Apply both additive migrations before product traffic.
2. Run the guarded dry run, review exceptions, apply, census, replay and census again. A dry run
   throws to roll back the serializable transaction. An apply commits only after parity checks.
   Require zero differences, exact pending amounts, complete destinations and links, and zero
   replay changes. Investigate unmatched products without deleting them.
3. Switch readers and writers together using the transitional schema. An explicit historical
   allocation points directly to a product. A shared declaration keeps its original amount and
   counts through its split children exactly once. New declarations target products directly
   without a legacy order FK. The delivery join mirrors legacy links at cutover. Image intake
   retains its original response IDs under a row lock.
4. Preserve legacy rows, mirrors, history, marks, progression and medals. Expanding splits and
   requiring the product FK are deferred to a separate verified migration. Preserve payment,
   owner, timestamps and delivery provenance in any later conversion.
5. Until the first product write, the old application can resume after verifying source parity.
   Further legacy writes invalidate the projection. Once product writes begin, freeze and reconcile
   changes before recovery. Never replay the frozen source over live products.

## References

- [Order domain foundation](../../product/prd-02-collector-app/frd-05-order-payment-shipment/bp-01-order-domain-foundation/bp-01-order-domain-foundation.md)
- [Database schema](../../development/database-schema.md#orders-and-deliveries)
