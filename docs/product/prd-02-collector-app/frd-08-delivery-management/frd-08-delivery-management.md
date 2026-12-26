---
id: FRD-08
type: FRD
slug: delivery-management
title: Delivery Management
status: ACTIVE
parent: PRD-02
children:
  - BP-01
last_updated: 2026-12-25
source_features:
  - FEAT-0015
implementation_status: PARTIALLY_IMPLEMENTED
---

# FRD-08 Delivery Management

## Product receipt contract

Receipt writes the delivery and applies eligible existing store credit in one transaction.
Preview and confirmation allocate credit in purchase date, batch and position order.
Only transfers dated from purchase through receipt qualify. If the collector confirms payment,
the remaining balances are paid in the same transaction. A stale preview fails atomically
and the arrival window refreshes the amount with the original products and dates.

The product model in [ADR 0043](../../../design/decisions/0043-product-centric-model-retire-order.md)
and [ADR 0044](../../../design/decisions/0044-direct-product-allocations.md) supersedes the earlier
order-based settlement. Restoring an undone arrival restores the original payments and allocations,
including dates, timestamps, notes and FX. Stale or incompatible snapshots are rejected atomically.

## Arrivals: shorter capture, correction and undo (2026-12-24)

Product owner decisions of 2026-12-24 ([ADR 0048](../../../design/decisions/0048-correct-and-undo-an-arrival.md)). They take precedence over anything below. The reason for the shorter capture: none of the 538 recorded deliveries had a cost and only 2 had a dispatch date different from the arrival.

### Ya me llegó

- `FR-08-48`: The arrival window lists what arrived, with quantities and no checkboxes, asks when it arrived (today by default, past or today) and confirms with **Anotar llegada** (or **Anotar llegada de N productos**). It asks for no cost, currency, exchange rate or dispatch date: the server records cost `0`, dispatch equal to arrival, and ignores those fields from older clients.
- `FR-08-49`: When something is owed, **Ya pagué el saldo pendiente** is offered checked and one sentence states the total payment to be recorded and its date, one total per currency. The payment date follows the arrival date until **Cambiar fecha** is used. Unchecked, the arrival is recorded without payment. Existing eligible credit still applies when the box is unchecked. A changed amount asks for review again.
- `FR-08-50`: A cost of `0` and a dispatch date equal to the arrival date mean "unknown": they are not shown, the cost column is hidden when no row has a cost, and they never ask for an exchange rate.

### Correcting and undoing

- `FR-08-51`: A received delivery offers **Corregir llegada** (primary) and **Deshacer llegada**. It cannot be reopened, edited as a parcel or deleted.
- `FR-08-52`: Correcting edits products, arrival date and cost on `/{locale}/deliveries/{id}/edit`, with no expected window. It is refused if the arrival changed since it was read, if the date is in the future, before the purchase or before a known dispatch, or if a product is not eligible or belongs to another store. A dispatch date equal to the arrival moves with it.
- `FR-08-53`: A product removed by a correction goes back to pending, and only the payments that this arrival created for it are removed; the screen states the amount before saving. A product added is received without payment. Payment dates never move. Earlier payments and applied credit stay.
- `FR-08-54`: Undoing an arrival cancels the delivery without deleting it, keeping its received date, returns its products to pending and removes only the payments it created. A toast offers **Deshacer** for a few seconds. Using it brings the same payments back and earns no points again, so an imported arrival that never earned points does not earn them then. It is refused when one of its products is cancelled or already in another delivery. An undone arrival offers only **Eliminar**; if the products arrived after all, the arrival is recorded again from Pedidos.
- `FR-08-55`: The list without a status filter shows everything except cancelled deliveries, and both the navigation and a bare `/deliveries` open that list (`status=all`). A search keeps the status that was chosen. The products of a delivery, in its detail and in the correction form, are one flat list with the purchase date of each: every product is its own purchase, so grouping by order would repeat its name. A cancelled parcel (no received date) can still be reopened.

### Removed store (2026-12-25)

- `FR-08-56`: When moderation removed the store of a delivery ([FRD-04 · `FR-04-42`](../frd-04-store-domain/frd-04-store-domain.md)), the delivery stays listed with its store name, and the list (cards and desktop table) and the detail must say so in visible text: neutral by default, with the sanction wording only for the abuse reason. The detail does not link to the store's public page, which answers not found. This holds in every delivery state, and the delivery's actions do not change. A store that was not removed, including one pending approval or private, keeps its link and shows no message. The edit and correction form shows the store name without the message.

Superseded: `FR-08-05` and `FR-08-37` for quick arrival (now always the arrival date), the cost and currency inputs of `FR-08-36` and `FR-08-38`, the reopening of a received delivery in `FR-08-23`, the `status=IN_TRANSIT` default and the search widening of `FR-08-30`, the grouping by source order of `FR-08-18`, and the undo clauses of `BR-08-11` about reopening.

### `AC-08-17` Undoing an arrival returns only what it took

- Given a product with an advance paid at purchase and the rest paid by "Ya me llegó"
- When the collector undoes that arrival
- Then the product is pending again, the advance is still applied, the rest is owed again, and the delivery remains as cancelled

### `AC-08-18` A delivery whose store was removed

- Given a delivery from a store that moderation removed
- When the collector opens Entregas and then that delivery
- Then the row and the detail keep the store name and say **Esta tienda ya no está disponible.**, or **Esta tienda fue retirada por incumplir nuestras políticas.** when the reason was abuse
- And the store name in the summary is plain text
- And a delivery from any other store shows no message and links to the store as before

## Overview

Define the store-scoped delivery workflow that groups eligible order products into one delivery, tracks the delivery lifecycle, and resolves delivered product state back into the order domain.

## Domain Goal

Give collectors a reliable way to consolidate products from one store into deliveries, track what is already at the store, and mark what has finally reached them.

## Current State

### Implemented

- the delivery workspace provides the list (every delivery except cancelled ones by default, Newest first), detail, in-transit edit, and correction or undo of a received delivery. It retains list filters, removable URL chips, pagination, and loading and empty states.
- delivery lifecycle actions: mark delivered (with required received date), reopen, cancel, delete, plus inline private-note save — each re-derives affected `OrderStatus` in the same transaction
- quick arrival ("ya me llegó", `FR-08-36`): one-step capture of an already-received delivery, launched from the order detail (desktop + mobile action cards) and from the dashboard arrival rows (`FR-06-10a`), sharing the `createDelivery` transaction through an optional `receivedDate` rather than a parallel mutation
- delivery persistence, eligibility queries, and `arrived at store` / `in transit` / `delivered to user` progression (data foundation from BP-01 WO-01/WO-02, lifecycle UI from the S9 redesign)
- `Delivery.receivedDate` column added (migration `20260612224123_add-delivery-received-date`) to back FR-08-22 and FR-08-31
- human-readable delivery id format `DLV-YYYYMMDD-NN`
- [`FRD-05`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md) defines the order-product structure that delivery eligibility depends on
- Settlement on arrival (`FR-08-39` through `FR-08-45`, `BR-08-14` through `BR-08-18`, approved by the owner 2026-08-20, implemented the same day (uncommitted, staging), [`ADR 0032`](../../../design/decisions/0032-delivery-triggered-settlement.md); the settlement amount itself is bounded by [`ADR 0034`](../../../design/decisions/0034-store-account-reconciliation-adjustment.md)'s canonical `openBalanceMinor`): an arrival now offers the "I already paid the rest" checkbox, computes the settlement amount server-side, writes it in its own transaction after the delivery commits, and reverses it on reopen.
- Order-close consumption of unassigned store money (`FR-08-46`, approved by the owner 2026-08-20, implemented the same day (uncommitted, staging), [`ADR 0033`](../../../design/decisions/0033-store-debt-scoped-to-open-orders.md)): the mutation that closes an order now consumes any unassigned money sitting in that order's store and currency before computing the settlement above, so a delivered order no longer leaves debt understated in the store's own unassigned pool.

### Removed on 2026-12-11

The owner approved removing the formal delivery wizard, its order entry points, and the list create action. Production showed zero wizard use. All 14 deliveries with events in the post-capture cohort used an arrival flow (13 from By store and one from an individual order). Collectors record partial receipts using either arrival flow. Existing deliveries remain accessible. A cancelled parcel can be reopened. A received delivery can be corrected or undone.

### Known issues

- shipping/received dates can display one day early in negative timezones (domain dates persisted at UTC midnight formatted without `timeZone: "UTC"`); systemic across orders and deliveries — tracked for a dedicated fix
- mobile list action row overflows the viewport by a few pixels at 390px (shared pattern with the order list)

## User Stories

### US-08-01 Group products into one delivery

As a collector, I want to create one delivery that includes products from multiple orders of the same store so I can record what arrived together.

### US-08-02 Know what is already at the store

As a collector, I want to mark products as already arrived at the store before I create a delivery so I can remember what is ready to ship.

### US-08-03 Correct delivery mistakes

As a collector, I want to correct the products or date on a received arrival, or undo it entirely, so my list reflects what arrived.

## Functional Requirements

- `FR-08-01`: A delivery must belong to exactly one store.
- `FR-08-02`: A delivery may contain products from multiple orders of the same store.
- `FR-08-03`: Products from different stores must never appear in the same delivery.
- `FR-08-04`: A delivery must contain at least one product when it is created or saved through edit.
- `FR-08-04a`: Each order product is treated as an **atomic shippable unit** and is either fully included in this `entrega` or not included at all. The arrival and edit flows must not expose a per-product quantity selector; the selection control is a single boolean per order product. Collectors who expect units of the same SKU to arrive separately must split them at order creation time per [`FR-05-08a`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md). The canonical rule and the upgrade path for future partial fulfillment live in `docs/product/glossary.md`.
- `FR-08-05` _(quick arrival updated 2026-12-24 by `FR-08-48`)_: A delivery must have a shipping date. Quick arrival defaults it to the received date when the collector leaves shipping details empty.
- `FR-08-06`: Shipping date selection must allow only past or current dates.
- `FR-08-07`: A delivery must support a required delivery cost, including `0`.
- `FR-08-08`: A delivery must support a delivery currency selected by the user.
- `FR-08-09`: Delivery currency must default to the user's base currency when present.
- `FR-08-10`: When delivery currency differs from the user's base currency, the delivery flow must require one exchange-rate value for reporting.
- `FR-08-10a`: A delivery whose stored exchange rate cannot convert its cost into the collector's **current** base currency must read as pending FX reconciliation. This state is **derived**, never stored (mirroring the order-level rule): `Delivery.exchangeRateBaseCode` records the base currency the stored `exchangeRate` converts into, and the delivery is pending whenever that rate is missing or was recorded against a different base ([ADR 0024](../../../design/decisions/0024-fx-reconciliation-derived-from-rate-base.md)). Changing the base currency therefore writes nothing to any delivery; it only moves the value the derivation compares against, so returning to a previously used base makes the affected deliveries convertible again on its own. While a delivery is pending, surfaces that convert its cost to the base currency (detail hero, summary card) must suppress the stale conversion and show a pending indicator instead of a value computed from an unusable rate. Editing the delivery and saving reaffirms its currency and rate and stamps the current base, which resolves the pending state — per-delivery edit is the reconciliation path (there is no bulk delivery FX-reconciliation modal for MVP). A delivery whose currency equals the base currency is never pending.
- `FR-08-11`: A delivery must support an expected arrival date range.
- `FR-08-13`: Delivery state must be derived from lifecycle actions rather than edited directly through a free status field.
- `FR-08-14`: Delivery states for MVP must include `IN_TRANSIT`, `DELIVERED`, and `CANCELLED`.
- `FR-08-15`, `FR-08-15a`, `FR-08-16`, `FR-08-17`: **Removed 2026-12-11.** The formal wizard, its preselection, standalone store picker, and entry gating had zero measured production use. Quick arrival retains its existing eligibility rules.
- `FR-08-15b`: **Wizard entry removed 2026-12-11** for the same reason. The expanded order row keeps quick arrival on both breakpoints when at least one product is eligible and the order is active. The desktop drawer also keeps its detail link. After arrival, the list refreshes from the active URL filters and the success toast links to the delivery.
- `FR-08-18`: Delivery product selection must show eligible products grouped by their source order.
- `FR-08-19`: Products already delivered or already attached to another active delivery must not appear in delivery selection results.
- `FR-08-20`: When a product is added to a delivery through edit, it must automatically become `IN_TRANSIT` regardless of its prior state (`NONE` or `ARRIVED_AT_STORE`). The single exception is the quick-arrival flow of `FR-08-36`, where the delivery is created already received and its products go straight to `DELIVERED`, because the box is in the collector's hands before any record exists and `IN_TRANSIT` would assert a milestone that never happened.
- `FR-08-21`: A product may belong to only one delivery at a time.
- `FR-08-22`: **Marcar como llegada** on an in-transit parcel asks only for the received date, marks every product as received and applies eligible existing credit (`FR-08-47`). It records no new payment. Whether it should also offer **Ya pagué el saldo pendiente** remains open (see `## Open Questions`).
- `FR-08-23`: Only cancelled parcels without a received date offer **Reabrir entrega**. Received deliveries offer **Corregir llegada** and **Deshacer llegada**.
- `FR-08-24`: Removing a product from a delivery during edit must recalculate that product's delivery-related state. The delivery's store is fixed in edit mode because it determines product membership. The helper directs collectors to log products from a different store on arrival through Orders or By store. The parcel editor is only for `IN_TRANSIT`. On a received delivery the same route opens **Corregir llegada** (`FR-08-52`); a `CANCELLED` one redirects to detail.
- `FR-08-25`: Cancelling or deleting a parcel releases its products: each goes back to pending and keeps its own arrived-at-store mark. Physical delete is available for in-transit and cancelled records. To remove a received record, first undo the arrival. Deleting an undone record preserves earlier payments.
- `FR-08-26`: Delivery detail must expose one inline-editable private note field that can be saved without entering full edit mode, including saving an empty value to clear the note.
- `FR-08-27`: Delivery detail actions must follow the same action hierarchy as orders: one primary action, one secondary action, and destructive actions inside `More`.
- `FR-08-28`: The deliveries list must support filters for store, product-name text, and date range.
- `FR-08-29`: Deliveries list filters must persist in the URL and render removable chips in the same interaction pattern used by `Stores`.
- `FR-08-30` _(default changed 2026-12-24 by `FR-08-55`)_: The Deliveries menu and the bare list URL show every delivery except cancelled ones, with no status chip. Choosing statuses in the drawer adds their chips; removing them or clearing filters returns to `?status=all`. A search keeps the chosen status, and shared search URLs honor an explicit status or overdue filter. Before pagination, Newest first groups in-transit, delivered, then cancelled deliveries. In-transit and cancelled deliveries sort by shipping date descending. Delivered deliveries sort by received date descending (missing dates last), then shipping date descending. ID ascending breaks remaining ties.
- `FR-08-31`: Each delivery card in the list must show store, shipping date, expected arrival range, and status. Delivered cards must also show the received date.
- `FR-08-32`: Each delivery card must expand to show the products included in that delivery as one flat list, without source-order grouping.
- `FR-08-33`: **Removed 2026-12-11.** The list’s create action belonged to the unused formal wizard. The initial empty state links to Orders, where arrivals are recorded.
- `FR-08-34`: The delivery product selector must expose an in-section product-name search input that filters the already-loaded eligible products in place. Matching must be case-insensitive and accent-insensitive. The list is flat (`FR-08-55`), and when no products match the current query the section must show an empty-state message instead of the product list. Filtering must be entirely client-side and must not refetch eligible products.
- `FR-08-35`: The deliveries list exposes `recent` (Newest first, per `FR-08-30`), `oldest` (shipping date ascending), `eta-asc` (expected-arrival start ascending, missing last), `store-asc`, and `store-desc`. The active sort persists in `sort`, omitted for the default `recent`.

- `FR-08-36`: **Ya me llegó** records a received delivery from an eligible product in Pedidos or in an arrival row in Resumen. It uses the shared arrival modal in `FR-08-48` and `FR-08-49` and creates a `DELIVERED` record. Use **Corregir llegada** to add a shipping cost later.

- `FR-08-38`: In **Por tienda**, select pending products from one store before opening **Ya me llegó**. The window shows a flat list of the selected products and the primary action names the product count, including one. The selection creates one delivery.

- `FR-08-38a`: The server refuses the full selection if any product is cancelled, belongs to someone else or another store, or is already in an active delivery.

- `FR-08-37` _(updated 2026-12-24 by `FR-08-48`)_: When the quick-arrival flow records no dispatch date, `Delivery.deliveryDate` must be set to the arrival date rather than to the current date or to an invented earlier date. `Delivery.deliveryDate` is `NOT NULL` and is the value the dashboard reads as dated arrival evidence, so standing it in with the only date the collector actually stated keeps punctuality and monthly bucketing honest.

### Historical order-based settlement (2026-08-20, `ADR 0032`)

Requirements `FR-08-39` through `FR-08-46` record the prior order-based design. For the current product receipt, use the contract above and `FR-08-47`.

In the collector's market a store never releases goods before it has been paid in full (`BR-08-14`), so an arrival already proves the balance was settled; these requirements let the collector record that payment in the same motion as the arrival instead of re-entering it from the order afterward. `FR-08-39` through `FR-08-45` (the checkbox, its computed amount, the two-transaction write, and the reopen reversal) apply to the five "already arrived" launchers named in `FR-08-45`; whether the checkbox should also appear on the delivery detail’s "mark delivered" correction action remains open under `FR-08-45`. **`FR-08-46` is the one exception (revised 2026-08-20, round-4 arbitration):** the order-close consumption of unassigned store money is a general invariant of any order closing to `COMPLETED`, not something scoped to the five checkbox launchers, so it also runs behind the delivery detail’s "mark delivered" correction action even while that action's own settlement UI stays undecided.

- `FR-08-39` **(revised 2026-08-20, `ADR 0034`) _(label and placement updated 2026-12-24 by `FR-08-49`)_:** The arrival window (the quick-arrival modal shared by `FR-08-36` and `FR-08-38`) must expose a checkbox, **"I already paid the rest"**, positioned directly below the "when did it arrive" date field and above the collapsed "add cost and dispatch date" disclosure, so the date the settlement will use and the control that triggers it read together. The checkbox is **pre-checked** by default because a fully paid delivery is the normal case (`BR-08-14`), unless the guard of `FR-08-44` applies. **When the order's `openBalanceMinor` (`FRD-05 · BR-05-32`) is already `0`, for example because an earlier store reconciliation wrote off the whole remaining balance, the checkbox does not render at all**: there is nothing left to settle, so offering it would invite re-paying a debt the collector no longer owes. Unchecking the box when it does render records the arrival exactly as it does today: no `StorePayment` is created and no order balance is touched.
- `FR-08-40` **(revised 2026-08-20, `ADR 0034`):** When the checkbox of `FR-08-39` is checked, the settlement amount must be computed on the server, never accepted from the client, along two branches:
  - **Complete branch.** When the delivery leaves every product of the order delivered, the amount is always the order's `openBalanceMinor` (`FRD-05 · BR-05-32`: `Order.totalCost` minus its `PaymentAllocation`s minus its `StoreAccountAdjustmentLine`s), re-read after the order-close consumption of `FR-08-46` has applied. This branch never needs per-product prices or a prior breakdown and covers close to all cases.
  - **Partial branch.** When the delivery leaves the order partially delivered, the amount is calculable only when **both** hold: every delivered product carries a non-null `unitPrice`, and the order carries no allocation with `orderItemId IS NULL` (money left undetailed). The second condition is the one that fails most often: undetailed money on the order gives the app no way to know how much of it belongs to the arriving products, so a computed remaining-per-product figure would read inflated. When both hold, the amount is the sum, over each delivered product, of its base (`quantity x unitPrice`, or the order's `totalCost` when the order has a single product) minus what is already allocated to that product, **capped at `min(that sum, openBalanceMinor(order))` (revised 2026-08-20, round-4 arbitration)**: the per-product formula only ever sees product-level `PaymentAllocation`s, and a `StoreAccountAdjustmentLine` is written per order, invisible to it, so an order carrying a reconciliation write-off could otherwise have its per-product sum add up to more than the order's real remaining balance. When the cap actually reduces the sum, the write is recorded as one **undetailed** allocation for the capped amount rather than a per-product breakdown scaled down to fit: scaling the per-product lines to fit the cap would itself be the proportional estimate `BR-08-16` forbids. When either of the two auto-compute conditions fails, the amount field is left **blank** for the collector to fill in, capped at the order's `openBalanceMinor`, and the surface shows what it does know as a **reference only**, never as the answer, stating plainly why it could not compute the figure. Proportional splitting to estimate this amount is forbidden in every case (`BR-08-16`).
  - **Zero remainder.** Products already fully paid contribute no settlement amount and no allocation line, even if undelivered products leave the order with an outstanding balance. If the capped computed amount is zero, return `nothingToSettle`, hide the settlement block and create no `StorePayment`. This also applies when full-order consumption of unassigned money covers the entire balance; the preview must not offer a zero-value payment. In a batch, the preview simulates draining the unassigned pool per store and currency, with closed orders in `orderDate ASC, humanReadableId ASC`, matching the server. The server enables settlement only for orders carrying explicit client intent with the checkbox checked; automatic close-time consumption remains independent of that intent.
- `FR-08-41`: The settlement date must default to the delivery's arrival date and remain editable by the collector; the measured gap between paying the balance and the delivery is a median of one day, with an outlier as wide as fourteen.
- `FR-08-42`: The arrival and the settlement must run as **two separate transactions**, the delivery first and the settlement second, never as one combined transaction with commit-time retry: a serialization failure only surfaces at commit, which is the late refusal `ADR 0022` forbids, and the arrival itself must never be blocked by a payment failure. If the settlement transaction fails after its retries, the arrival stays recorded and the surface offers **Retry**; every retry recomputes the plan on the server per `FR-08-40` rather than resubmitting a stale amount. **Retry is preconditioned on the delivery still reading `DELIVERED`**, re-checked at the moment `Retry` runs, not trusted from whatever state rendered the button: if the collector reopened the delivery in the gap between the failure and the retry, `Retry` must refuse rather than write a settlement `StorePayment` whose `settledByDeliveryId` points at a delivery that is no longer `DELIVERED`, which nothing then deletes and which the `onDelete: Restrict` FK of `FR-08-43` would then block from ever being cleaned up by deleting that delivery.
  - **Business refusal.** A refused settlement never hides or reverses the recorded arrival. The initial arrival handler always confirms the arrival and any payments already recorded, plus a separate localized notice that one order's payment was refused, including the reason. Retry surfaces use that same arrival-preserving notice. In a mixed batch, remove refused and settled orders from persisted settlement intents while retaining the pending orders and their Retry recovery. A refusal that is only knowable after consumption must throw inside the money transaction and be mapped outside it. After rollback, a closed order must consume unassigned money in a separate Serializable transaction and report the real consumed amount in its refused outcome; a failure of that consumption transaction remains pending for recovery. Zero computed amounts are successful no-ops, not refusals.
  - Infrastructure errors in either a per-order money transaction or its consumption-only recovery preserve all earlier settled outcomes. Only the failed order and the remaining batch stay pending, so retry persistence drops earlier settled manual amounts. Both settlement-refusal and paid-item-declaration rollbacks rerun mandatory consumption separately for closed orders.
  - Preview, write, and retry share deterministic settlement ordering: closed orders first, then `orderDate ASC, humanReadableId ASC`, independent of delivery item positions. A manually entered amount must be strictly positive in both client and server validation.
- `FR-08-43` **(revised 2026-08-20, `ADR 0033`):** Only one `StorePayment` is created per settled order, never one per (store, currency); reopening a delivery that settled a balance (`FR-08-23`) must delete every `StorePayment` whose `settledByDeliveryId` points at that delivery, recalculate the affected caches, and report the reverted amount to the collector. The `Delivery` carries the `settledByDeliveryId` back-reference on the `StorePayment` it created, with `onDelete: Restrict` rather than `SetNull`, so a settlement payment can never survive its own delivery being deleted as a silently detached, irreversible record. **This reversal never reaches the order-close consumption of `FR-08-46`.** When that consumption also ran on close, it wrote its `PaymentAllocation` onto a different, pre-existing `StorePayment` that carries no `settledByDeliveryId` for this delivery; that money was paid to the store before this delivery existed and stays correctly applied to the reopened order, which still owes the rest. The reopen-reversion copy must therefore name **both** amounts when both apply: the settlement amount reverted, and, separately, any consumed amount that stays applied, so the collector is never told a smaller number went back than what the checkbox actually recorded.
- `FR-08-44` **(revised 2026-08-20, round-4 arbitration; two branches by whether this arrival closes the order):** When the store and currency of the arriving order already hold unassigned, undeclared money (see [`FRD-05` · `FR-05-60`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#functional-requirements)), the guard's behavior depends on whether this arrival closes the order (the full-order branch of `FR-08-40`):
  - **This arrival closes the order.** The order-close consumption of `FR-08-46` runs automatically, before the settlement amount is even computed, so the unassigned money is already folded into `openBalanceMinor` by the time `FR-08-40` reads it: there is no double-count left to guard against. If a positive remainder remains, the checkbox pre-checks exactly as it would with no unassigned money at all, and the surface's copy becomes **informative**: it names that some or all of the settlement comes from money already paid earlier, rather than warning the collector to assign it first.
  - **This arrival does not close the order** (a partial delivery). No consumption runs for an order that stays open, so this guard still applies as originally written: the checkbox must **not** be pre-checked, and the surface must offer to assign that money to the order first. This guards against counting the same money twice: the store's debt ceiling protects only the aggregate, not one order being paid through two different paths at once, and a pre-checked box would default to the side that manufactures money.
- `FR-08-45`: Settlement on arrival (`FR-08-39` through `FR-08-44`) applies to the five existing "already arrived" launchers of `FR-08-36` (order detail desktop and mobile, orders list, dashboard) and `FR-08-38` (store-scoped batch). Whether it also extends to the detail page’s "mark delivered" action (`FR-08-22`) is left as an open, undecided question (see `## Open Questions`): the gap between paying and marking tends to be larger there, which argues against pre-checking the same box by default.
- `FR-08-46` **(added 2026-08-20, `ADR 0033`):** The moment an order's derived `OrderStatus` becomes `COMPLETED`, the app must consume any unassigned money already sitting in that order's store and currency, up to the order's own remaining balance, per [`FRD-05` · `FR-05-62`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#functional-requirements) and [`FRD-05` · `BR-05-28`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#business-rules) (`min(order's remaining balance, unassigned store money)`, oldest order first in a batch). **This consumption is not part of the delivery transaction that flips the status.** It runs inside the second, independent transaction `FR-08-42` already defines (the money transaction), attempted only after the delivery transaction has committed, and it is decided before that same transaction computes the delivery-triggered settlement amount of `FR-08-40`, because consuming first is what keeps that amount from overstating what the order still owes. It runs whenever an order closes with unassigned money to consume, whether or not the collector left "Ya pagué el resto" checked: unchecking the box only skips the settlement write, never this consumption. This delivery domain is the call site: whichever of the two order-closing mutations actually re-derived an order to `COMPLETED` (`createDelivery`, born `DELIVERED` when `receivedDate` is set, covering the five "already arrived" launchers of `FR-08-45`; or `markDeliveryDelivered`, the delivery detail’s "mark delivered" correction action) has its own money transaction invoke the consumption, for every order it just closed **(revised 2026-08-20, round-4 arbitration):** the requirement originally named only `markDeliveryDelivered` as the call site, but the five approved launchers verifiably call `createDelivery` instead (`src/lib/data/deliveries/deliveryMutations.ts:83`, via `quickArrivalAction.ts` / `storeArrivalAction.ts`), so the hookup is on the shared **transition** (`persistDerivedOrderStatuses` reporting a flip to `COMPLETED`), not on one mutation's name. This is also why the delivery detail’s "mark delivered" correction action gains this consumption call even though it does not gain the settlement checkbox of `FR-08-39`: the two are different questions, and only the checkbox stays open (`FR-08-45`). `editDelivery` is not a third call site: it is restricted to `IN_TRANSIT` deliveries (`FR-08-24`, `BR-08-07`) and its own transitions never write `DELIVERED` on any item, so it can never itself close an order. Without the consumption call site running on whichever mutation actually closed the order, a delivered order takes its own debt out of the store's total but leaves behind any payment that was never assigned to it, silently understating what the store's remaining open orders still owe (spec scenario reproduced in `AC-08-13`).

### Current product settlement

- `FR-08-47`: Receipt always applies eligible existing unassigned money in settlement order, even with **Ya pagué el saldo pendiente** unchecked. When checked, record each selected product's outstanding amount after those allocations, with no additional net store debt ceiling. Undo of a reopen validates the restored amount cumulatively against each product's current balance. This allows [FRD-05 · Pay Products](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#pay-products) and receipt settlement to succeed in either order when sufficient product balances remain, including when the store's net balance is already zero or negative. For example, products A and B owe 20 and 100 and the store holds 30 that predates their purchases. Paying B and settling A on receipt in either order keeps the 30 unassigned and pays both products without exceeding either price.

## Business Rules

- `BR-08-01`: Delivery is a separate domain from orders because it can group products from multiple orders within one store.
- `BR-08-02`: `arrived at store`, `in transit`, and `delivered to user` are separate product milestones.
- `BR-08-03`: Products that are already delivered or already attached to another active delivery are not eligible for new delivery selection and should not appear as disabled options.
- `BR-08-04` _(applies to cancelled parcels only since 2026-12-24)_: When a delivery is reopened, the collector may edit products, cost, and dates again.
- `BR-08-05`: Delivery detail should not expose a separate automatic history timeline in MVP.
- `BR-08-06`: Delivery note follows the same single-textarea private-note pattern as orders and stores, including the ability to clear the note by saving an empty value.
- `BR-08-07`: Cancel and delete remain separate:
  - cancel preserves the delivery record with `CANCELLED`
  - delete removes it physically when delete rules allow it
  - delete is absent on received deliveries and available after undoing the arrival
- `BR-08-08`: A product belongs to at most one active (non-cancelled) delivery at a time (`FR-08-21`). Because cancelling a delivery returns its products to `arrived at store`, those products can be selected into a new delivery while the original stays `CANCELLED`. Reopening the original cancelled delivery is therefore blocked when any of its products now belongs to another active delivery, so reopen can never resurrect a duplicate delivery membership. The blocked reopen is surfaced as an expected, non-destructive error, not a silent failure.

- `BR-08-09`: A delivery can never be received before it was dispatched. Whenever both dates are present, `receivedDate` must be greater than or equal to `deliveryDate`; the pair is rejected at the validation boundary. The rule is stated here because the quick-arrival modal is the first surface that puts both pickers side by side, but it holds for every delivery.
- `BR-08-10`: The editor validates any shipping cost and requires a valid exchange rate when needed. Quick arrival stores cost `0` without asking for a cost or a rate.
- `BR-08-12`: A store-scoped arrival (`FR-08-38`) writes **exactly one** `Delivery` for the whole selection, never one per source order, even when the products come from several orders of that store. `FR-08-02` already allows a delivery to span orders of one store; this applies it rather than changing it. The reason is that the fact being recorded is a physical box: one row per order would mint N `DLV-*` identifiers for one arrival, inflate the monthly delivery count, and force the shipping cost to be asked N times or split across orders, which is precisely what `BR-08-10` avoids by not asking for it at all. The cost belongs to the box, not to the orders.

  A consequence that has to be stated because this is the first flow where it can happen: `Delivery.currencyCode` is the currency of the **shipping cost**, not of the products. A store-scoped selection can legitimately mix orders denominated in different currencies, and that is not a conflict to resolve. With the default unstated cost of `0` the code is only a unit label on the delivery row; when a cost is declared it is declared once, in one currency, for the one box. Per-order currency stays where it belongs, on the order.

- `BR-08-11`: Undoing an arrival returns its products to Pedidos and removes the payments generated by that arrival. Earlier payments and applied credit stay. The toast can restore the original arrival and payments.
- `BR-08-13` **(added 2026-08-16, `ADR 0030` §6):** **"Today" on every delivery surface is the collector's CIVIL day, resolved from `User.timezone`, never a wall-clock instant.** This is `BR-05-25` applied to deliveries, and for the same reason: lateness is decided against `expectedArrival*`, which is a calendar day stored at UTC midnight, so comparing an instant against it is wrong in both directions in a negative-offset zone (in Lima, UTC−5, a delivery due today reads late from 10:00, and one due tomorrow reads late from 21:00). Both consumers on the list are bound to one value — the row chips AND the "Atrasados" SQL toggle — because fixing one and not the other puts a delivery in the filter with no chip on it, on the same screen. The delivery detail hero is a Client Component, so its page resolves the day on the SERVER and passes it down as a prop; deriving it in the browser would desynchronise hydration. Its two forward-counting captions ("llega en N días" / "la ventana cierra en N días") are deliberately NOT the overdue formula and stay local — they count toward an arrival that has not happened, so there is nothing to unify them with.

- `BR-08-14`: In this market a store never ships on credit: it releases the goods once the balance is paid in full. A product received with a balance is therefore a payment left unrecorded, not a debt (`ADR 0032`). The arrival still records only receipt. Payment of the remaining balance is recorded only when the collector confirms **Ya pagué el saldo pendiente**. Eligible existing credit applies separately.
- `BR-08-15` **(added 2026-08-20, `ADR 0032`):** **Only what the app itself computed gets broken down by product.** When the settlement amount is server-computed (`FR-08-40`'s complete branch, or its partial branch when both conditions hold), the resulting `StorePayment` may declare a `PaymentAllocation` per delivered product. When the collector types or corrects the amount because the app could not compute it, the allocation is recorded **without** a product breakdown (`orderItemId: null`): inventing a per-product split over a number the collector typed, rather than the app derived, would be a fabrication the app cannot stand behind. Any surplus inside a typed amount that belongs to no product (freight, a fee folded into the total) also stays undetailed, consistent with the existing rule that undetailed money belongs to no product (`FRD-05` order-level money is named, never split, [`FR-05-51`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#functional-requirements)). Delivered products covered by a settlement are also marked paid through `declarePaidItemIds`, the parameter `createStorePayment` already accepts, so the store-grouped view reads "settled" instead of a misleading partial percentage.
- `BR-08-16` **(added 2026-08-20, `ADR 0032`):** **Proportional splitting is forbidden as an estimation method for the settlement amount, in every branch, with no exception.** This restates `ADR 0025` in the settlement context: measured error on the collector's own data ranges from -47% to +72%, which is why an uncalculable partial (`FR-08-40`) asks the collector rather than guessing.
- `BR-08-17` **(added 2026-08-20, `ADR 0032`):** **One `StorePayment` is created per settled order, never one per (store, currency).** Payments cannot be edited today, only deleted and re-created (`FRD-05 · BR-05-10`), so a payment that grouped several orders would turn any correction on one of them into destroying and rebuilding the others. A per-order `StorePayment` also inherits that order's own `exchangeRate` without ambiguity, which a payment spanning orders in different states would not.
- `BR-08-18` **(added 2026-08-20, `ADR 0032`):** **Settlement on arrival is forward-only; there is no retroactive migration.** Applied to the collector's existing history it would be a no-op (zero delivered orders carry an unpaid balance today), and it would falsify the payment date on 522 already-closed orders, replacing a real, previously recorded payment date with a derived one.

## Acceptance Criteria

### `AC-08-00`

- Given pending products from one store
- When the collector selects several in **Por tienda**, opens **Ya me llegó** and confirms with today's date
- Then the modal lists the selection with quantities, and the primary button names its product count
- And one `DELIVERED` record contains only those products, with cost `0` and dispatch equal to arrival

### `AC-08-01` and `AC-08-02`

Removed with the formal wizard on 2026-12-11. Product eligibility and grouping remain covered by the editor requirements.

### `AC-08-03`

- Given a collector adds a product to an in-transit delivery through edit
- When that product was in state `NONE` or `ARRIVED_AT_STORE`
- Then it becomes `IN_TRANSIT` automatically

### `AC-08-04`

- Given a collector marks a delivery as delivered
- When the operation succeeds
- Then all products linked to that delivery become delivered
- And the selected received date is saved on the delivery

### `AC-08-05`

- Given a collector cancels, deletes, or reopens a delivery
- When the action completes
- Then all affected products recalculate to the correct post-action state

### `AC-08-06`

- Given a cancelled delivery whose products were re-added to another active delivery
- When the collector tries to reopen the original cancelled delivery
- Then the reopen is blocked with an expected error
- And the original delivery stays `CANCELLED`

### `AC-08-07`

- Given a collector opens the bare list URL or the Deliveries menu item
- Then every delivery except cancelled ones appears, with no status chip
- When they select a different status or a non-default sort
- Then the results update and the URL preserves the selection
- And clearing filters opens `?status=all` with default ordering

### Historical settlement criteria

`AC-08-08` through `AC-08-16` record the previous order-based model. Current product receipt and its undo are covered by `FR-08-47` through `FR-08-55` and `AC-08-17`.

### `AC-08-08`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-39` through `FR-08-46`, `ADR 0032`).**

- Given an order with one product left to receive and an outstanding balance, and no unassigned money sits in that store and currency
- When the collector uses the quick-arrival action, leaves "I already paid the rest" checked, and confirms
- Then the delivery is created `DELIVERED` and the order is re-derived to `COMPLETED`
- And a `StorePayment` is created for the order's `openBalanceMinor` (`FRD-05 · BR-05-32`), dated on the arrival date, with `settledByDeliveryId` pointing at the new delivery
- And the delivered product is marked paid via `declarePaidItemIds`

### `AC-08-09`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-40`, `ADR 0032`).**

- Given a multi-product order where the delivered products all carry a `unitPrice` and the order has no allocation with `orderItemId IS NULL`
- When the collector confirms a partial quick arrival with "I already paid the rest" checked
- Then the settlement amount is computed as the sum, per delivered product, of its base minus what is already allocated to it
- And the resulting `StorePayment` declares one `PaymentAllocation` per delivered product

### `AC-08-10`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-40`, `BR-08-16`, `ADR 0032`).**

- Given a multi-product order where at least one delivered product has no `unitPrice`, or the order carries money with `orderItemId IS NULL`
- When the collector confirms a partial quick arrival with "I already paid the rest" checked
- Then the amount field is blank and capped at the order's outstanding balance, and the collector must type it
- And the surface shows what it does know as a reference only, and states why it could not compute the figure
- And the resulting `StorePayment` allocation carries no product breakdown (`orderItemId: null`)

### `AC-08-11`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-39`, `ADR 0032`).**

- Given an order with an outstanding balance
- When the collector unchecks "I already paid the rest" before confirming the arrival
- Then the delivery is recorded exactly as it is without the checkbox today
- And no `StorePayment` is created and the order's outstanding balance is unchanged

### `AC-08-12`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-43`, `ADR 0033`).**

- Given a delivery that settled a balance on arrival
- When the collector reopens that delivery
- Then every `StorePayment` whose `settledByDeliveryId` points at it is deleted
- And the order's outstanding balance is restored by the reverted amount, which is reported to the collector
- And the delivery and its products return to `IN_TRANSIT` per the existing reopen behavior (`FR-08-23`)

### `AC-08-13`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-46`, `ADR 0033`).**

- Given a store with two open orders, A and B, each with `totalCost` 50, and one unassigned payment of 30 recorded against that store and currency, with no allocation naming either order
- When the collector marks order A's delivery as delivered, completing order A
- Then the delivery transaction commits first and unconditionally, closing A, and the second, independent money transaction that follows consumes `min(A's remaining balance, unassigned store money)` = `min(50, 30)` = 30 from the unassigned pool into order A (`FR-08-46`)
- And A's own remaining balance after the consumption is 20, tracked at the order level exactly as any other outstanding balance
- And the store's "Pendiente en pedidos abiertos" figure now reflects only order B's own 50, never a figure understated by the 30 that was never assigned to B

### `AC-08-14`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-39`, `FR-08-40`, `ADR 0034`).**

- Given an order of `totalCost` 180 whose entire remaining balance was written off by an earlier store reconciliation adjustment (`FRD-05 · FR-05-64`), so its `openBalanceMinor` is `0`
- When the collector later marks that order's delivery as delivered through quick arrival
- Then the arrival records normally and the order is re-derived to `COMPLETED`
- And the "I already paid the rest" checkbox does not render at all for this order
- And no `StorePayment` is created

### `AC-08-15`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-42`, `ADR 0032`).**

- Given a delivery whose money transaction failed after the delivery itself committed, leaving a pending `Retry`
- And the collector reopens that delivery before invoking `Retry`
- When `Retry` is then invoked
- Then the money transaction is not attempted
- And no `StorePayment` is created with `settledByDeliveryId` pointing at the now-`IN_TRANSIT` delivery
- And the pending-settlement affordance is no longer shown for it

### `AC-08-16`

**Implemented 2026-08-20 (uncommitted, staging) (`FR-08-43`, `FR-08-46`, `ADR 0033`).**

- Given a delivery whose close-time consumption (`FR-08-46`) applied 30 of pre-existing unassigned money to its order, and which also wrote its own 20 settlement `StorePayment` on the same close
- When the collector reopens that delivery
- Then only the 20 settlement `StorePayment` is deleted
- And the 30 consumption allocation, recorded on a different, earlier `StorePayment`, is untouched and stays applied to the reopened order
- And the reopen confirmation names both the 20 reverted and the 30 that stays applied, as two distinct amounts

## Implementation Notes

- This FRD depends on [`FRD-05`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md) for order items, delivery eligibility, and order completion derivation.
- When a delivery mutation changes the status of any delivery (create, mark delivered, cancel, delete, reopen), this FRD's implementation is responsible for calling the pure `deriveOrderStatus` function defined in [`FRD-05 · BP-01 · WO-02`](../frd-05-order-payment-shipment/bp-01-order-domain-foundation/work-orders/wo-02-order-item-model-totals-fx-and-derived-order-state-rules.md) for each affected order, and persisting the resulting `OrderStatus` within the same transaction.
- Delivery list and detail should also prefer expandable cards over rigid tables for parity with the order workspace and better mobile behavior.
- The deliveries list reuses the same pagination pattern as Orders and Stores.
- Deliveries-list expansion should optimize for scannability in this MVP slice: products render as a flat list without source-order grouping or source-order secondary metadata.
- Delivery detail also lists its products flat, each with its purchase date (`FR-08-55`).
- Delivery routes in the collector app use `/{locale}/deliveries`. Deleting a delivery from detail returns the collector to the list at `?status=all`.
- In UI copy, `Delivery.deliveryDate` is presented as shipping date. It is the date the shipment is created/sent, not the date the collector receives it.
- Both quick arrival and the detail mark-delivered action require a received date that is today or in the past.

## Lifecycle Interaction Model

Each detail action has a distinct confirmation and feedback contract. The visual treatment of toasts, the undo affordance, and the mobile sticky-bar / actions-sheet chrome are owned by the [delivery FDD](fdd-08-delivery-management.md); this section fixes only the functional behavior.

| Action            | Confirmation                                | Apply / feedback model                                                                                                                      | Post-action target               |
| ----------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Save private note | none (inline)                               | inline save; a toast is shown only when the stored value actually changed                                                                   | stays on detail                  |
| Mark delivered    | modal (captures the required received date) | optimistic confirmation: the modal closes on submit and the new state shows immediately; on server failure it rolls back and shows an error | stays on detail                  |
| Cancel            | confirmation modal                          | optimistic confirmation; rolls back on failure                                                                                              | stays on detail                  |
| Reopen            | none (not destructive)                      | executes directly with a neutral undo affordance; undo runs the inverse mutation within a short window                                      | stays on detail                  |
| Delete            | confirmation modal (stated as permanent)    | awaited (not optimistic, because it is irreversible): the modal stays until the server confirms                                             | redirects to the deliveries list |

## Error Contract

Delivery mutations return typed, expected error codes (not exceptions) so flows can recover without noisy monitoring. Unexpected failures are captured once with delivery-safe context. Expected codes:

- create / edit: `STORE_NOT_FOUND`, `NO_PRODUCTS_SELECTED`, `PRODUCTS_FROM_DIFFERENT_STORE`, `PRODUCT_NOT_ELIGIBLE` (carries the offending product ids so the selector can refresh), `EXCHANGE_RATE_REQUIRED` (currency differs from base and no rate was supplied), and — edit only — `INVALID_STATUS` (the delivery is no longer `IN_TRANSIT`). A concurrent product-state change is reconciled into `PRODUCT_NOT_ELIGIBLE`.
- Quick arrival refuses invalid or ineligible selections and dates. `STALE_PREVIEW` asks the collector to review the refreshed amount. The flow supplies no exchange rate.
- store-scoped arrival (`FR-08-38`): the same codes as quick arrival minus `ORDER_NOT_FOUND` (no order is named), plus `INVALID_STORE_ID` and `TOO_MANY_PRODUCTS` from its validation layer. Ownership and store scope surface as `PRODUCTS_FROM_DIFFERENT_STORE`, and a selection that went stale as `PRODUCT_NOT_ELIGIBLE` carrying the offending ids, so the client can flag exactly those rows instead of retrying silently with the eligible subset.
- The shared create mutation rejects products from cancelled orders (`FR-08-38a`).
- mark delivered / cancel / delete / reopen / note: `DELIVERY_NOT_FOUND`; lifecycle guards return `INVALID_STATUS` (mark delivered and cancel require `IN_TRANSIT`; delete rejects `DELIVERED`; reopen rejects `IN_TRANSIT`); reopen additionally returns `PRODUCTS_IN_OTHER_DELIVERY` per `BR-08-08`.
- correct arrival: `DELIVERY_NOT_FOUND`, `INVALID_STATUS`, `ARRIVAL_CHANGED`, `NO_PRODUCTS_SELECTED`, `PRODUCT_NOT_ELIGIBLE`, `PRODUCTS_FROM_DIFFERENT_STORE`, `RECEIVED_DATE_IN_FUTURE`, `RECEIVED_BEFORE_PURCHASE`, `RECEIVED_BEFORE_SHIPPED`, `EXCHANGE_RATE_REQUIRED`.
- The validation layer rejects malformed input before these run (future shipping/received dates, `expectedArrivalTo` before `expectedArrivalFrom`, negative or over-cap cost, unsupported currency, out-of-range exchange rate, empty product set).

## Analytics

Delivery events are namespaced under `POSTHOG_EVENTS.DELIVERY` in `src/lib/constants.ts`:

- edit flow: `delivery_edit_flow_opened`, `delivery_edited`
- lifecycle: `delivery_marked_delivered`, `delivery_reopened`, `delivery_cancelled`, `delivery_deleted`, `delivery_note_saved`, `delivery_note_deleted`
- list: `deliveries_list_filtered`, `deliveries_list_searched`, `deliveries_list_filter_drawer_opened`, `deliveries_list_filter_chip_removed`, `deliveries_list_filters_reset`, `deliveries_list_card_expanded`, `deliveries_list_card_collapsed`, `deliveries_list_expanded_all`, `deliveries_list_collapsed_all`
- mobile detail chrome: `delivery_detail_sticky_primary_clicked`, `delivery_detail_actions_sheet_opened`
- quick arrival: `delivery_quick_arrival_opened` (client, carries the launcher `source`), `delivery_quick_arrival_logged` (server, sets `entry_point` to the launcher `source`: `actions_card`, `mobile_actions`, `dashboard_activity`, or `order_list`. Older callers without a recognized source are recorded as `unknown`)
- store-scoped arrival (`FR-08-38`): `delivery_store_arrival_logged` (server, carries `entry_point: "orders_store_view"`, `store_id`, `product_count`, `order_count`, `had_shipped_date`, `backdated`) and `delivery_store_selection_started` (client). The modal open reuses `delivery_quick_arrival_opened` with `source: "orders_store_view"`, so the entry points stay comparable in one funnel.

The formal wizard events `delivery_create_flow_opened`, `delivery_created`, and `order_create_delivery_clicked` were removed from the registry on 2026-12-11.

Mutation events carry counts (product / affected-order / added / removed) but never the free-text note value.

## Screens and Data Contract

Delivery routes are under `/{locale}/deliveries`. All routes are authenticated and scoped to the session user; a delivery that does not belong to the user resolves to 404 (not 403) to avoid enumeration. Visual layout is owned by the [FDD](fdd-08-delivery-management.md); this section fixes purpose, data loaded, actions, and states.

### List — `/{locale}/deliveries`

- **Purpose:** follow up on in-transit deliveries and browse registered deliveries. Cancelled records require a status filter.
- **Data loaded:** `getDeliveriesList(userId, filters)` (paginated cards with aggregated product count, 25/page by default — `DELIVERY_LIST_PAGE_SIZE` = `DEFAULT_PAGE_SIZE`, user-selectable among 10/25/50/100 via `?perPage=`; **updated 2026-07-23, owner-approved**, replaces the earlier fixed `30`/page, see [ADR 0018](../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md)); `getDeliveryStoreOptions(userId)` (distinct stores that appear in the user's deliveries, for the filter picker); heading counts for `IN_TRANSIT` and `DELIVERED`.
- **Actions:** each row or card links to detail and carries the current list URL via `?returnTo=`.
- **States:** loading skeleton, initial empty state with a link to Orders, and filtered empty state with a reset to `?status=all`.

### Detail — `/{locale}/deliveries/[id]`

- **Purpose:** inspect one delivery and run its lifecycle actions.
- **Data loaded:** `getDeliveryDetail(deliveryId, userId)` → summary, a flat product list with a purchase date on each row, aggregated product count, current lifecycle state, action-availability flags, `receivedDate` when delivered, the FX-pending state (exposed as the derived `needsExchangeRateUpdate` boolean, computed from the delivery's `exchangeRate` + `exchangeRateBaseCode` against the base currency rather than read from a column, see [ADR 0024](../../../design/decisions/0024-fx-reconciliation-derived-from-rate-base.md)), and the private note; plus the user's base currency for FX display.
- **Actions:** `saveDeliveryNoteAction` saves the private note. In transit, the available actions are **Marcar como llegada**, **Editar entrega**, **Cancelar entrega** and **Eliminar entrega**. Marking it as arrived applies eligible existing credit. Received deliveries offer **Corregir llegada** and **Deshacer llegada**. Cancelled parcels can reopen or be deleted; undone arrivals can be deleted.
- **States:** per-status hero (IN_TRANSIT = expected-arrival window + overdue signal; DELIVERED = received + shipped + cost; CANCELLED = shipped + products-returned note); FX-pending badge on the hero + suppressed conversion in hero and summary card while the delivery reads as FX-pending (`FR-08-10a`); 404 when not owned.

### Edit — `/{locale}/deliveries/[id]/edit`

> Since 2026-12-24 this route corrects a received delivery (`FR-08-52`) as well as editing one in transit, and redirects a cancelled one to its detail. The text below describes the in-transit edit.

- **Purpose:** adjust an existing delivery's product membership and metadata.
- **Guard:** `IN_TRANSIT` opens **Editar entrega**. `DELIVERED` with a received date opens **Corregir llegada**. `CANCELLED` redirects to detail.
- **Data loaded:** `getDeliveryDetail` for current values; `getEligibleProductsForStore(storeId, userId, excludeDeliveryId)` so the delivery's own products stay selectable alongside other eligible products of the same store. The store itself is immutable (read-only display, never re-selected).
- **Actions:** `editDeliveryAction` for parcels and `correctArrivalAction` for received deliveries.
- **States:** unsaved-changes navigation guard; field validation; atomic stale-edit failure (membership/metadata revalidated inside the transaction — no partial save); FX-outdated warning on the exchange-rate field while the delivery reads as pending FX reconciliation (`FR-08-10a`), resolved on save.

## State Model

### Delivery lifecycle (`DeliveryStatus`)

A delivery is created `DELIVERED` through an arrival flow (`FR-08-36` or `FR-08-38`). Existing in-transit records and reopened deliveries follow the same lifecycle actions:

| From                       | Action            | To           | Product effect                                       | Order re-derivation         |
| -------------------------- | ----------------- | ------------ | ---------------------------------------------------- | --------------------------- |
| —                          | quick arrival     | `DELIVERED`  | selected products → `DELIVERED`; sets `receivedDate` | yes                         |
| `IN_TRANSIT`               | mark delivered    | `DELIVERED`  | all products → `DELIVERED`; sets `receivedDate`      | yes                         |
| `IN_TRANSIT`               | cancel            | `CANCELLED`  | products → pending, each with its own readiness      | yes                         |
| `IN_TRANSIT`               | edit (add/remove) | `IN_TRANSIT` | added → `IN_TRANSIT`; removed → pending              | yes                         |
| `DELIVERED` | correct | `DELIVERED` | removed products return to Pedidos; added products become received | yes |
| `DELIVERED` | undo | `CANCELLED` | products return to Pedidos; retains `receivedDate` | yes |
| Undone arrival | toast **Deshacer** | `DELIVERED` | restores the same arrival and payments | yes |
| Cancelled parcel without a received date | reopen            | `IN_TRANSIT` | products → `IN_TRANSIT`; clears `receivedDate`       | yes (blocked by `BR-08-08`) |
| `IN_TRANSIT` / `CANCELLED` | delete            | (removed)    | its products → pending                               | yes                         |

Received records use the correction editor. Undo the arrival before deleting its record.

### Product delivery state (`OrderItemDeliveryState`)

Derived, never stored: a product in an active delivery takes that delivery's state; otherwise it is `ARRIVED_AT_STORE` when its own `PurchasedProduct.readyAtStore` mark is on and `NONE` when it is off. Only `NONE` and `ARRIVED_AT_STORE` are eligible for a new or edited delivery. Cancelling, deleting, removing or undoing returns the product to whichever of the two its mark says. Quick arrival moves a product straight to `DELIVERED` without passing through `IN_TRANSIT` (`FR-08-36`); use **Deshacer llegada** from detail to return those products to Pedidos.

### Order-status re-derivation

> Historical: products no longer belong to an order with a stored status ([ADR 0043](../../../design/decisions/0043-product-centric-model-retire-order.md)), so nothing is re-derived today. The **Order re-derivation** column above belongs to the same earlier model.

Every delivery mutation that changes product-to-delivery associations re-derives, within the same transaction, the `OrderStatus` of each affected order by mapping product states (`NONE`/`ARRIVED_AT_STORE` → `open`, `IN_TRANSIT` → `in_transit`, `DELIVERED` → `delivered`) into the pure `deriveOrderStatus` from [`FRD-05`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md). Orders already `CANCELLED` are skipped (the order lifecycle owns that status), and a write happens only when the derived status differs from the stored one.

## Confirmed

- delivery is one separate FRD from orders and payments
- a delivery always belongs to one store only
- one product may belong to only one delivery
- multiple active deliveries per store are allowed
- ineligible products should disappear from selection rather than showing as disabled rows
- delivery detail uses one private note and no automatic history timeline in MVP
- delivery detail uses these visible lifecycle actions by status:
  - `IN_TRANSIT`: primary **Marcar como llegada**, then **Editar entrega**, **Cancelar entrega** and **Eliminar entrega**
  - `DELIVERED`: primary **Corregir llegada**, then **Deshacer llegada**
  - `CANCELLED`: **Reabrir entrega** and **Eliminar entrega** for a parcel; only **Eliminar entrega** for an undone arrival
- `Delivery.cost` feeds the dashboard's disbursed-spend figures, merged with order payments rather than charted as its own series — see [`FRD-06 · BR-06-04`, `BR-06-09`](../frd-06-dashboard/frd-06-dashboard.md#business-rules)

## Open Questions

- whether post-MVP delivery workflows should reintroduce carrier and tracking-number capture if integrated with deep-link tracking, courier-reliability analytics, or arrival alerts
- whether post-MVP delivery workflows should support attachments such as screenshots or labels
- whether **Marcar como llegada** on an in-transit parcel should also offer **Ya pagué el saldo pendiente** (`FR-08-22`, `FR-08-45`). Today its confirmation asks only for the arrival date and applies eligible credit

## Out of Scope

- order payment capture
- dashboard implementation details
- carrier integrations or automatic tracking sync
- cross-store delivery grouping

## Linked Blueprints

- `docs/product/prd-02-collector-app/frd-08-delivery-management/bp-01-delivery-management/bp-01-delivery-management.md`
