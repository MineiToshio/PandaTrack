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
  debt. The development census found no manual marks or adjustments. Stop if either appears.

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

## Consequences and rollout

1. **Development only.** Add the tables and nullable destination first. Explicit declarations use
   `payment_allocation.purchasedProductId`. Common declarations retain the original amount and use
   temporary `payment_allocation_split` children. Read either the direct row or its children.
   Old readers see unchanged declarations. The new delivery join mirrors the old one.
2. Rehearse with `npx tsx scripts/backfillPurchasedProducts.ts` (transaction rolls back), then use
   `--apply` and run `npx tsx scripts/censusPurchasedProducts.ts`. Replay and compare again.
   Each write pass verifies a serializable snapshot before commit. Review the ignored
   `scripts/local/product-review.json` using SHA-256 ID prefixes (12 hex digits). Check mixed or zero
   lines, shared allocations outside the probable July 19 to 21, 2026 UTC import and early windows.
   The cohort is inferred. The original schema remains authoritative until cutover. Rehearse again
   after legacy writes. Investigate orphan products instead of deleting them automatically.
3. **Before cutover**, resolve estimates with the owner, archive original IDs, notes, history,
   transfers and mirrors, verify restore in isolation, pause writes and jobs, replay and reconcile.
   Require zero differences by collector, store and currency and exact destination and link matches.
   Recheck adjustment and manual-mark usage. Test manual and photo intake with atomic retry,
   progression, reminders, dashboard, cancellation, receipt and reopening. Reopening must reverse
   only settlement payments generated by that delivery, preserving previously consumed credit.
4. **Deferred cutover.** Expand splits into individual declarations preserving payment, user,
   timestamps and delivery provenance, require the product FK and switch all readers and writers
   together. Validate again before retiring the temporary splits, old join, OrderItem, Order,
   OrderPayment, OrderHistory, ORD codes, caches, manual marks and unused adjustment tables.
   Preserve point history and medals. Until the switch, rollback means continuing with the old
   app. After the switch freeze writes and reconcile subsequent changes before restoring an archive.
   No destructive migration is part of the development expansion.

## Development application

Apply `20261212061000_allow_product_only_allocations` before enabling the new writers in an isolated database. They omit the legacy order foreign key. The successful image attempt stores the original response IDs under a row lock. The product workspace reads the product projection directly. Legacy detail URLs redirect by product or intake ID. Historical shared allocations remain readable through splits. The old backfill and parity census compare against the frozen source and must run before accepting new product writes. Never replay the old source over live product changes.

## References

- [Order domain foundation](../../product/prd-02-collector-app/frd-05-order-payment-shipment/bp-01-order-domain-foundation/bp-01-order-domain-foundation.md)
- [Database schema](../../development/database-schema.md#orders-and-deliveries)
