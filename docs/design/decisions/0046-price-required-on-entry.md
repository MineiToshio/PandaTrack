---
title: "ADR 0046 - Require a price for every new product, or a real share of the total"
date: 2026-12-24
status: accepted
session: "Required prices"
owner: "PandaTrack"
trigger: "A product could be stored at zero, or take money from a price the collector typed, when its own price was missing."
updates: "docs/product/glossary.md, docs/design/components.md, docs/development/database-schema.md"
extends: "0043, 0044"
---

# 0046: Require a price for every new product, or a real share of the total

- Status: Accepted
- Date: `2026-12-24`
- Owner: PandaTrack
- Related feature: [FRD-05 · Product and Payment Tracking](../../product/prd-02-collector-app/frd-05-order-payment-shipment/frd-05-order-payment-shipment.md) and [FRD-11 · Order image intake](../../product/prd-02-collector-app/frd-11-order-image-intake/frd-11-order-image-intake.md)

## Context

A purchase total is split across its products. When a price was missing and the known prices already used up the total, the split stored the product at zero, which reads as a gift, or lowered a price the collector had typed. Nothing warned before saving. A payment ([ADR 0045](0045-pay-products.md)) needs each product to carry a real amount.

## Decision

- **One rule, shared by the screens and the server.** A product without a price is accepted only when the total minus the known prices leaves at least one currency step for each such product. `src/lib/orders/productPricing.ts` owns the rule. The forms, `orderCreateSchema` and `createOrder` all call it, and `createOrder` refuses before its first write ([ADR 0022](0022-transaction-refusal-rollback-contract.md)).
- **By hand, every product needs a price.** The total there is the sum of those prices, so nothing could cover a missing one. A photo brings its own total, so a price may stay empty while that total covers it. The product then stores `unitPrice` null, its share in `lineTotal` and the ≈ mark, and the screen states the share before saving.
- **A gift is a price of zero that someone typed.** A purchase made only of gifts, with a total of zero, is valid on every path. A gift is never marked ≈, even when an automatic deposit split marks the products beside it.
- **On creation, a total of zero with any price above zero is refused.** It would store the priced product as free. The screens mark the total before the total mismatch confirmation can open, and `orderCreateSchema` and `createOrder` apply the same check. Editing is unchanged: a stored product can still be corrected to a total of zero.
- **Prices that are all zero never explain a real total.** The form asks for confirmation before splitting that total across them, even when the photo's figures were left untouched.
- **Approximate prices are a mark on the purchase, chosen by the collector.** An optional box on creation stores the typed prices with `isEstimated`, except the zeros. It never changes an amount, and correcting the price later clears it.
- **No migration.** Existing products without a unit price keep their money and stay editable. Only a product that already has a price cannot lose it.

## Alternatives considered

1. **Require every price on the photo path too.** Simpler to explain, but chats often state only a total. The collector would invent prices, and invented prices look exact.
2. **Store an unknown price as null all the way to the balance.** Honest, but every total, debt and payment ceiling would need a case for an unknown amount.
3. **Backfill the historical products.** It would replace unknown prices with guesses that no longer look like guesses.

## Consequences

- No path can store a zero that nobody typed.
- The collector sees which products need a price before the request leaves the screen.
- The same rule can refuse a direct call to the mutation, so a stale client cannot bypass it.
- A hand-entered purchase known only by its total needs approximate prices per product.

## Update 2026-12-24

Since 2026-12-24, the optional "approximate prices" box was removed; `≈` is only set by the system. The price coverage rule is unchanged, and it is now enforced by the single add form ([ADR 0047](0047-single-add-purchase-form.md)).
