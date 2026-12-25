---
title: "ADR 0047 - One form to add a purchase; photos fill it, they do not replace it"
date: 2026-12-24
status: accepted
session: "Simplification of the whole app before launch"
owner: "Product owner"
trigger: "Adding a purchase had a method chooser, a manual form and a photo review screen that asked for the same data in different ways"
updates: "docs/product/prd-02-collector-app, docs/development/posthog.md, docs/design"
extends: "0021, 0023, 0029, 0046 (partially supersedes them)"
---

# 0047: One form to add a purchase; photos fill it, they do not replace it

- Status: Accepted
- Date: `2026-12-24`
- Owner: Product owner
- Related feature: FRD-05 (order and payment), FRD-11 (photo intake)

## Context

"Nuevo pedido" opened a chooser between "from image" and "by hand". Each path had its own screen, its own way to state what was already paid and its own save action. The owner is the only user and found the app complicated; two screens for one purchase was a large part of it.

## Decision

- There is one form, at `/orders/new`, titled "Agregar compra". Every "Add" control links to it; there is no chooser. `/orders/new/image` only redirects there, keeping the share markers.
- Photos are an optional first block of that form ("Llenar con fotos"). Reading is always a button press. A reading fills the form; it replaces what a previous reading filled and keeps what the collector typed.
- What was paid is captured per product, in a "Pagado" column. A percentage or an amount fills the column; a cell typed by hand freezes it. The column is sent as allocation lines only when it is exact; otherwise the server splits the payment and marks it `≈`.
- There is no "prices are approximate" checkbox. `≈` is only ever set by the system (ADR 0046).
- Read products are edited as ordinary rows. Splitting and merging read products is gone (ADR 0023).
- A missing or new store is solved in the store field itself, with the same duplicate protection as the store form.

## Alternatives considered

1. Keep the chooser and improve the review screen.

- Pros: no change for the extraction contract or its tests.
- Cons: two places to fix every money rule, and a choice to make before knowing what the photo gives.
- Why not chosen: the duplication was the problem.

2. Save the reading directly and let the collector correct afterwards.

- Pros: fewest taps.
- Cons: machine data written without anyone seeing it.
- Why not chosen: ADR 0021 Part 1 stays in force: nothing is saved until the collector presses save on a form showing it.

## Consequences

### Positive

- One save action, one validation and one place where paid amounts are decided.
- A purchase can be typed, photographed or both.

### Negative / tradeoffs

- A long reading is edited as a list of rows, with no grouping by source phrase.
- A repeated save is recognized by its key and stored once. The key changes with the content, so changing anything before retrying saves another purchase.
- ADR 0021's "read values are plain text" and group-based review no longer apply.

## Rollout notes

- Migration or implementation notes: no schema change. A typed purchase derives its batch id from the owner and the save key; a photo purchase keeps its attempt receipt. Drafts stashed by the old "register by hand" path are no longer read.
- Monitoring considerations: photo conversion is still `image_intake_result_confirmed`, now emitted by the order creation action. See `docs/development/posthog.md` for retired events.

## References

- [ADR 0021](0021-no-autosave-and-product-breakdown-rule.md), [ADR 0023](0023-split-merge-only-on-the-intake-review-screen.md), [ADR 0046](0046-price-required-on-entry.md)
