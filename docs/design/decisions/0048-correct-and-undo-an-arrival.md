---
title: "ADR 0048 - An arrival can be corrected or undone; only the payments it created are reverted"
date: 2026-12-24
status: accepted
session: "Simplification of the whole app before launch"
owner: "Product owner"
trigger: "Fixing a wrong arrival meant reopening it, cancelling or deleting, and recording it again"
updates: "docs/product/prd-02-collector-app/frd-08-delivery-management, docs/development/database-schema.md"
extends: "0032 (the reopen path for a received delivery), 0042"
---

# 0048: An arrival can be corrected or undone; only the payments it created are reverted

- Status: Accepted
- Date: `2026-12-24`
- Owner: Product owner
- Related feature: FRD-08 (delivery management)

## Context

A received delivery was corrected by reopening it to "In transit" and marking it received again. Reopening asked the collector to reason about a parcel that had not existed, and it was easy to leave the money wrong.

## Decision

- **Correct** ("Corregir llegada") edits a received delivery in place: its products, date and cost. It is refused if the stored arrival is no longer the one the collector was looking at.
- **Undo** ("Deshacer llegada") cancels the delivery without deleting it: it is kept as `CANCELLED` with its received date. Its products go back to pending.
- Both revert **only the payments created by that arrival** (`settledByDeliveryId`). Earlier payments and credit already applied stay where they are.
- A product added by a correction arrives as received without payment. No money is invented for it.
- Correcting the date never moves the date of a payment.
- A cost of zero and a dispatch date equal to the arrival date are treated as "unknown" and are not shown.
- Undo can itself be undone, which restores the exact payments that were removed. Restoring credits no points: the arrival keeps the ones it had, and one imported before points existed still has none.

## Alternatives considered

1. Keep reopening as the only correction path.

- Pros: no new mutations.
- Cons: two steps for one mistake, and a state ("In transit") that never happened.
- Why not chosen: it is the reason corrections were avoided.

2. Delete the delivery on undo.

- Pros: nothing left in the lists.
- Cons: the history of a mistake with money is lost and undo cannot restore it.
- Why not chosen: cancelling keeps the record; the list hides cancelled deliveries by default.

## Consequences

### Positive

- One step to fix a date or a product, and money follows only what the arrival itself did.

### Negative / tradeoffs

- `CANCELLED` now covers two things: a parcel cancelled in transit and an undone arrival, told apart by the received date.
- A payment reverted from a shared transfer shrinks that transfer.

## Rollout notes

- Migration or implementation notes: no schema change.
- Monitoring considerations: `delivery_arrival_corrected`; undo keeps the `delivery_reopened` and `delivery_reopen_undone` names.

## References

- [ADR 0032](0032-delivery-triggered-settlement.md), [ADR 0042](0042-retire-formal-delivery-creation.md)
