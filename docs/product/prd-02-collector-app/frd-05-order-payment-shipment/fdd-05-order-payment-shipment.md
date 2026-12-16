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

Desktop uses the original **Producto / Precio / Estado / Pagado** grid. Mobile keeps the two-line row with the name, compact money and arrival text, plus the trailing state chip. The name opens the product detail modal over the list and adds `?product={id}` to the URL. Desktop selection starts at a row checkbox, and mobile selection starts at **Seleccionar**. The selection bar confirms arrival for one store. The original group skeleton and empty states serve the initial load and search.

## Detail and intake

The product detail is the canonical adaptive `Modal` (`size="lg"`; bottom sheet on phones). Its header is the product icon, the product name as title and the store (with `×qty` when more than one unit) as subtitle. The body, top to bottom: the status chips (item delivery state or **Cancelado**, plus **Pagado** when settled and **Importes estimados** when estimated); a figures panel on the elevated surface with three mono-eyebrow figures, **Costo**, **Pagado** and **Falta** (or **Saldado**, success tone; on a cancelled product the third figure is the loss or credit disposition), in the display numeric weight, followed by the payment progress bar; then eyebrow-titled sections separated by a hairline: **Fechas** (purchase and arrival window), **Pagos** (date and amount per payment, noting a shared transfer or one recorded on receipt), **Entrega** (delivery status chip, date and **Ver entrega**), **Cancelación** and **Nota privada** when they apply.

The footer follows the modal's single-primary rule. Active with a balance: **Pagué el saldo** (primary) and **Editar**. Active and settled: **Editar**. Cancelled: **Reabrir**. Delivered: **Cerrar**. **Cancelar producto** is the quiet tertiary action on tablet and desktop; on phones it sits at the end of the sheet body because three footer actions do not fit. Cancel, reopen and pay the balance are modes of the same modal, not stacked modals: cancel is an `alertdialog` in the destructive tone with the money choice (**Dejar a favor en la tienda** / **Conservar como pérdida**) and an optional reason; pay shows the balance, any store credit applied and the payment date. Confirming closes the modal at once (Optimistic Confirmation). Editing goes to the full-page form. Products protected by a delivery or a cancellation have no edit or cancel action.

The manual form has one page and the anatomy of the other Orders forms: back link, desktop `h1`, outlined section cards with an accent title (**Datos de la compra**, **Productos**, **Pago inicial**), fields stacked label over control with the destructive asterisk for required ones, helper or error text under each control, a `lg` two-column layout with the `AsideSummary` (store, date, product count, total, paid at purchase) and the inline desktop footer (**Volver** ghost + **Guardar** primary) or the sticky mobile action bar. **Datos de la compra** pairs store with currency and purchase date with the estimated arrival range; **Crear tienda** is a link under the store field and opens the inline store dialog with the same duplicate check as photo intake. **Productos** uses the shared product grid on desktop and the product list with its add sheet on phones; the calculated total sits under a hairline in the display numeric weight, and a photo handoff shows an editable total instead. **Pago inicial** is a chip toggle (**Nada / Adelanto / 100% pagado**); a deposit asks for its amount and states what would remain. The edit page reuses the form for one product: store and currency read-only with a helper, one **Producto** card with name, type, quantity, unit price and total, and a **Nota privada** card. Photo confirmation returns to the store scope.

## Store actions

The restored **Registrar pago** sheet assigns cash amounts per product and can leave a remainder as store credit. Receipt uses the existing adaptive confirmation, with one delivery for the selected products and a refreshed shared settlement preview if the original becomes stale. Payment of a single balance and cancellation or reactivation are on the product detail modal. Receipt correction is on the linked delivery detail. A manual paid mark has no equivalent in the ledger.
