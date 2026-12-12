---
title: "FDD-05 Products by Store"
status: active
date: 2026-12-12
---

# FDD-05 Products by Store

The [FRD](frd-05-order-payment-shipment.md) governs behavior. The [prototype](prototype/order-payment-shipment.html) illustrates the workspace. Shared component rules live in [the design system](../../../design/README.md).

## Products workspace

The page uses a single Products heading and one visible Add control. Desktop puts Add in the header. Mobile uses the shell’s fixed button. The shared selector offers From a photo and By hand. Both use the standard adaptive Modal when opened from the workspace.

Below the heading, three links switch the current product state and identify it with `aria-current`. The search field describes store and product search. Links from other sections can narrow the workspace and Clear returns to the full current state. Matching store groups open when narrowed. Other store groups start collapsed with a count and overdue cue. The header is a keyboard-operable disclosure and names its store. Inside, the store’s payment summary and actions sit above the product list.

Each product links by name. Small grouped facts state purchase date, arrival window, paid and remaining amounts. Estimated amounts use a quiet chip. Store readiness and transit are separate states. A row can wrap its facts and controls on narrow screens. Selections apply to one store, and their arrival action counts the selected products. A single product can be received directly.

## Detail and intake

A product has a full-page detail with a back link to the current workspace scope. The header and summary name the store, dates, state and money. Products outside a live delivery can be edited if they are active. The detail shows read-only state when a delivery or cancellation protects the record.

The manual form has one page. Pick or create a store, enter date and arrival window and enter priced product lines. The calculated total follows the lines. A short selector controls whether a deposit or full payment is included. Inline store creation uses the same duplicate check as photo intake and leaves the purchase fields in place. Photo confirmation returns to the store scope.

## Store actions

Use adaptive Modal for recording payments, confirming a receipt, cancelling and reopening. Date, amount and choice controls have labels. Cancellation shows the amount already paid and requires a choice when that amount is positive. If an estimate has changed, reload the facts and have the collector confirm again. Receipt displays which products are affected. Reopening a linked delivery states the scope before confirmation. Group mutations close their confirmation immediately, show the optimistic change and announce a refusal or result.
