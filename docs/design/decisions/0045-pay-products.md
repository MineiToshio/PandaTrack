---
title: "ADR 0045 - Pay products with explicit amounts and recoverable attempts"
date: 2026-12-23
status: accepted
session: "Pay Products"
owner: "PandaTrack"
trigger: "Collectors need to record what they paid for each product and recover from an uncertain save."
updates: "docs/design/interface-patterns.md, docs/design/PLAYBOOK.md, docs/design/components.md, docs/product/glossary.md"
extends: "0025, 0033, 0044"
---

# 0045: Pay products with explicit amounts and recoverable attempts

- Status: Accepted
- Date: `2026-12-23`
- Owner: PandaTrack
- Related feature: [FRD-05 · Product and Payment Tracking](../../product/prd-02-collector-app/frd-05-order-payment-shipment/frd-05-order-payment-shipment.md#pay-products)

## Context

The former store payment sheet started from a transfer total and then asked the collector to allocate it. Its net store debt ceiling deducted unassigned cash, so funds in the store account could block recording a real payment against an outstanding product. The same ceiling could block receipt settlement when the unassigned funds did not qualify for those products.

## Decision

- Open a dedicated **Pagar productos** screen over the originating surface, from a button with that same name in Pedidos and on the store page, and **Pagar** in the detail of one product. It is full screen on phones and an adaptive dialog from tablet up. Record one store and one currency per payment. Checking a product fills its current balance, which the collector can reduce. The transfer total is the sum of the selected amounts. New payments carry direct allocations only. The allocation-by-distribution controls, unassigned remainder option and new payment note field retire with the old sheet. Historical transfers and notes remain readable.
- Cap each line at that product's outstanding balance, including for products already in transit or received. Store net debt remains a display figure. For receipt, apply eligible dated unassigned funds first, even with settlement unchecked. Recording the rest or restoring it during undo of a reopened delivery uses each product's remaining balance as the ceiling. For example, with balances of 20 and 100 and 30 of ineligible unassigned cash, recording 100 and settling the remaining 20 on receipt works in either order.
- Keep **Usar {amount} sin asignar** separate in the product detail. The reversible default is to apply the maximum eligible amount up to the product's balance, even when it covers only part. This creates allocations against existing transfers. Recheck eligibility and the quoted amount at write time, using the collector's civil day. Another reversible default leaves price correction for products already linked to a delivery to a separate change. Payment preserves price and its estimated marker. Products without a price may still exist and cannot be selected for payment.
- Keep a durable attempt keyed by collector and client-generated UUID. Validate the selection and date against server state, then write the payment, its allocations and its attempt with receipt atomically. An identical retry returns the saved receipt before checking changed balances. A different payload under the same recorded key is rejected. Resolving an uncertain outcome inserts a closed attempt if the key is absent, then reads the winning result. A closed key rejects delayed writes. Deleting the payment clears the attempt's payment link and closes the key.
- Wait for server confirmation before updating balances or showing success. This is the financial-settlement exception to Optimistic Confirmation. Keep the draft available on conflict, identify the affected products and reload balances. A doubtful response resolves the same key before another payment can start. The session stores the pending key and store identity so the provider can resume checking after reload.
- Offer **Deshacer** for eight seconds after normal confirmation. Undo removes the transfer and its allocations atomically when the receipt still matches the products and ledger. It checks product versions, received state and allocation integrity as well as amounts and delivery links. A subsequent incompatible change refuses undo without writing. A successful undo restores editable amounts from the receipt if another payment screen is not already open. Repeating undo of a closed attempt is safe.

## Alternatives considered

1. **Edit payment inside the Orders list.** It would reuse the visible rows, but filters would determine what could be paid and the list would also have to own currency, dates and recovery across navigation.
2. **Enter a transfer total and distribute it.** This gives a quick draft, but can attribute money to the wrong products and previously marked prices as estimated. Explicit amounts record what the collector says was paid. Initial purchase deposits follow their own rules.
3. **Store the key in `store_payment`.** This is simpler while a payment exists. Deletion and undo would erase the key, allowing a delayed request to recreate the payment. The attempt needs an independent lifetime.

## Consequences

### Positive

- Payment access depends on gross product balances, including received balances. Existing unassigned cash can coexist with a fully paid set of products.
- Refreshes and recognition or analytics failures after commit do not change the outcome of the write. Retries and undo use the authoritative receipt.

### Negative / tradeoffs

- Confirmation waits for a round trip. Recovery may continue after the screen closes. Session storage holds the attempt identity only, so the editable draft cannot be reconstructed after a reload if the payment never committed.
- Closed attempts are retained to reject late writes. They have no automatic expiration.
- A medal announcement can be lost when both the payment response and the response of the check that recovers it are lost. The medal itself stays unlocked in the collector's album.
- Points can stay out of date until the next recompute when a payment change waits more than three seconds for the collector's progression lock. The payment change itself is saved.

## Rollout notes

- The `store_payment_attempt` migration is additive. The rollout couples the new entry points, receipt ceiling change and retirement of the old sheet. The document describes the branch's final state before publication.
- Rolling back to the previous code brings back the net debt ceiling on receipt. While it runs, a collector who paid in full while holding ineligible unassigned cash can be refused when settling the rest of another product on arrival. No data is lost, and the refusal ends when this version is deployed again.
- The implementation adds product versions and a received-state snapshot to the stored receipt beyond the initial plan. The controller rebuilds a draft from that receipt after undo and preserves another active payment screen. A recovered payment can appear as a notice inside the next screen while it waits. The store detail hides its entry point when no product has a balance. The Orders group keeps a disabled action with an explanation.
- The payment date uses the collector's civil day with a UTC fallback. The receipt flow keeps its existing date validation. [ADR 0046](0046-price-required-on-entry.md) makes prices mandatory at intake.

## References

- [ADR 0025](0025-store-level-payments-declared-allocations.md), [ADR 0033](0033-store-debt-scoped-to-open-orders.md) and [ADR 0044](0044-direct-product-allocations.md).
- [PayProducts module](../../../src/components/modules/PayProducts), [payment mutations](../../../src/lib/data/orders/productPaymentMutations.ts) and [delivery mutations](../../../src/lib/data/deliveries/deliveryMutations.ts).

## Update 2026-12-24

Since 2026-12-24, Pagar productos is also reached from the "Registrar pago" action of the received-without-payment notice, with those products preselected.

## Update 2026-12-25

From Orders, the screen opens with the products the list already holds and reads the store underneath (`FR-05-97`). `buildPaySeed` derives them with the rules of `getPayableProducts`, and a test runs both over the same accounts. What the list cannot compute exactly is left out or held back until the read.

- Saving does not wait for the read. Each line carries the balance it was ticked with and the server refuses the whole payment when one is out of date, so an old seed cannot record a wrong amount. Payment validation and idempotency are unchanged.
- An amount equal to the whole balance is not updated when that balance changes. The product is unticked and named, as after any other read: the collector confirms every amount.
- The read is `GET /api/stores/[storeId]/payable-products`, not a Server Action. The Next.js router runs Server Actions one at a time, so a slow read held the payment back until the screen doubted a payment it had not sent yet, and abandoned reads delayed every later action. A request of its own runs beside them and is aborted when nobody waits for it. It checks the session and the expected account (in the `x-expected-account` header, never in the address), answers `private, no-store`, and the browser validates it, dates included. A redirect or a `401` means the session ended.
- Outside that queue the read could also overtake a write sent just before and bring back the balances from before it. So every client call that moves a balance goes through `trackBalanceWrite` (`src/lib/orders/balanceWrites.ts`): the read starts only when none is pending, and one that starts or ends meanwhile discards it and reads again. The client had no point those calls already shared. The server does, `revalidateCollectionSurfaces`, and `src/test/balance-writes-guard.test.ts` uses it to find any call left out. Payments need no tracking, because nothing is read while one has no known outcome, and they never wait for a tracked write.
- A tracked write holds reads back for `WRITE_WAIT_MS` (ten seconds) at most, counted from its own start. The router can drop a Server Action when a navigation crosses it, and that one never answers, so without a limit nothing could be read again in the tab, in any store. Decision: past the limit the store is read anyway. That read may still carry the balances from before the write, which is accepted because a row is unticked only when its balance on the server differs, and is named; a write that ends late discards the read and asks again; and the server checks every balance when saving. The tracker only keeps a count and one timer per recent write, so abandoned writes leave nothing behind.
- The wait has a single clock. New writes discard the read but do not start the clock again: after ten seconds the screen offers another try instead of waiting in silence. The limit applies per tab, not per store, because time alone already frees the other stores.
- Writes from another tab or device are not tracked. The server still checks every balance when saving.
- Sending, resolving and undoing a payment are still Server Actions. Another action already running, such as saving a note or reading a product detail, can still delay them.
- A read may tick only requested products that were never on screen, once, and only while the selection is as it opened: nothing touched, sent or unticked by that read. Otherwise they are named. So no order of taps, reads and conflicts can tick something the collector left out or change the currency of the payment.
- Alternative considered: prefetch the store when the list loads. It adds a read per store and can still be late or stale when the window opens.
