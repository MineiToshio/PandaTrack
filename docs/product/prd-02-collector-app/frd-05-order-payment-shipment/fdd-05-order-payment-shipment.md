---
title: "FDD-05 Orders by Store"
status: active
date: 2026-12-15
---

# FDD-05 Orders by Store

The [FRD](frd-05-order-payment-shipment.md) governs behavior. The [prototype](prototype/order-payment-shipment.html) illustrates the workspace. Shared component rules live in [the design system](../../../design/README.md).

## Orders workspace

`a3bf0c87` is the visual reference for the former **Por tienda** view. This is the only layout. **Pedidos / Orders** appears in navigation, breadcrumbs, metadata and the desktop heading. The heading retains the active/closed count. In the desktop toolbar, the search field is followed by sort and **Agregar / Add**. Mobile retains the sticky search and compact sort controls plus the shell's **Agregar** button. The shared picker offers **Por foto** and **A mano**.

Search matches a store or product name and shows one removable chip below the toolbar. Sorting affects groups and their rows. Store groups start collapsed. Their keyboard-operable headers show the store identity, product and overdue counts, and balance. **Registrar pago** and **Ver tienda** appear in the header on tablet and desktop, and inside the open group on smaller screens.

Desktop uses the original **Producto / Precio / Estado / Pagado** grid. Mobile keeps the two-line row with the name, compact money and arrival text, plus the trailing state chip. The name opens the corresponding product detail and preserves the list URL. Desktop selection starts at a row checkbox, and mobile selection starts at **Seleccionar**. The selection bar confirms arrival for one store. The original group skeleton and empty states serve the initial load and search.

## Detail and intake

A product has a full-page detail with a back link to the current workspace scope. The header and summary name the store, dates, state and money. Products outside a live delivery can be edited if they are active. The detail shows read-only state when a delivery or cancellation protects the record.

The manual form has one page. Pick or create a store, enter date and arrival window and enter priced product lines. The calculated total follows the lines. A short selector controls whether a deposit or full payment is included. Inline store creation uses the same duplicate check as photo intake and leaves the purchase fields in place. Photo confirmation returns to the store scope.

## Store actions

The restored **Registrar pago** sheet assigns cash amounts per product and can leave a remainder as store credit. Receipt uses the existing adaptive confirmation, with one delivery for the selected products and a refreshed shared settlement preview if the original becomes stale. Payment of a single balance and cancellation or reactivation are on the product detail. Receipt correction is on the linked delivery detail. A manual paid mark has no equivalent in the ledger.
