---
id: WO-02
type: WORK_ORDER
slug: image-upload-and-review-confirm
title: Image Upload and "Revisa y confirma"
status: ACTIVE
parent: BP-01
source_features: []
implementation_status: IMPLEMENTED
last_updated: 2026-12-22
---

# WO-02 Image Upload and "Revisa y confirma"

> **Update 2026-12-24.** The upload and processing surfaces live inside the add form; the review and confirm screen was removed. Current behavior: [FRD-11 · Photos fill the add form](../../frd-11-order-image-intake.md#photos-fill-the-add-form-2026-12-24).

## Summary

In **Agregar compra**, attach photos and press **Leer**. An editable result fills the same form. A failure keeps attachments. Saving returns to pending Orders. Read values have no separate review page, group editor or hand-off.

The scope and implementation notes below retain the original delivery record.

## In Scope

- Intake route under the orders subtree (proposed `orders/new/image`) with its upload surface: attach photos, thumbnails, remove a photo, and the "Extraer datos" action.
- Client pipeline wiring: prepare through `prepareSubmissionForIntake` (bounded concurrency per `FR-11-17d`, plus the quality ladder of `FR-11-19a` when the submission does not fit), show an "Optimizando imágenes..." state, and upload in a single request. The pre-upload pass checks photo count only; byte size is judged once, on the prepared segments, never on the attached source (`FR-11-17c`). A submission still over the budget at the ladder's floor is refused with the count of photos that would fit (`FR-11-19b`), never split across requests.
- Processing screen naming the real steps (optimising, uploading, reading), not an indeterminate spinner. Three to eight seconds is the expected duration.
- Server Action `imageIntakeActions.ts`: authenticate, validate, call `extract`, return the draft.
- **Currency gate**: when the user has no base currency configured, ask for it before extraction runs and only process the submission once it is set.
- **"Revisa y confirma" screen**:
  - header summary in both variants ("Encontramos 6 productos por S/ 480.00. Revisa 2 datos y guarda." and "Todo salió limpio de las fotos. Revísalo y guarda."),
  - every value editable through shared controls; warning provenance for required gaps and assumptions, neutral for optional gaps and derived values,
  - an assumed currency visibly marked as assumed,
  - one coherent product list with a single desktop header and the existing compact mobile list; plain single-product groups are rows without chrome, while multi-product, sealed, not-nameable, doubtful and price-warning groups retain compact evidence; a single tonal add-product action works at every width and deleting a final row removes its group,
  - group collapse rules: 2 to 5 expanded, 6 or more collapsed with a summary row, a row-level doubt forcing expansion, warnings aggregating once beside the group band,
  - the payment and total rows,
  - "Completar a mano", which opens the manual order form prefilled with what was read,
  - the primary CTA reusing the existing `orders.create.submit` string ("Crear pedido").
  - **Addition, delivered after the slice**: each product row uses the shared category picker with its catalog icon; one section hint remains while any untouched model suggestion exists and disappears after explicit collector choices (including re-selection). Ownership survives deletion, split and responsive layout switches (`FR-11-93`, `FR-11-94`). A product identified by a link shows the link as an openable anchor labelled with its host (`FR-11-96`). The page reads the live active catalog and passes the keys down to the group cards; the reviewed category rides to the order write on `orderCreateSchema.items[].productTypeKey`, while the link is not persisted at all. Two analytics events were added: `image_intake_category_set` and `image_intake_reference_link_opened`.
- Save the confirmed draft through `createOrder` with its payments. Leave delivery creation to the collector.
- Error surfaces for the intake taxonomy: too many images, file too large, unsupported format, unreadable file, provider failure or timeout, and the 200-product ceiling stop.
- i18n: a new image-intake namespace in `src/i18n/locales/{es,en}/`, nothing hardcoded.
- Analytics: `image_intake_submitted`, `image_intake_succeeded`, `image_intake_result_confirmed`.

## Out of Scope

- The creation selector, the floating button, and the shell changes (WO-05). During this slice the route is reached directly.
- The split and merge modal (WO-03). Compact group disclosures retain the evidence; per-row split and group-level merge actions are wired in WO-03.
- Store matching, the disambiguator, and inline store creation (WO-04). During this slice the store block shows the matched name as read, with the existing `StoreCombobox` as the fallback control.
- The share target (WO-06).
- The photo counter, the overflow interruption, the exhausted state, and the admin override (WO-07). Quota is enforced only by the foundation's global cut-off during this slice.

## Requirements

- `FR-11-12`, `FR-11-19`: attaching photos and batching.
- `FR-11-27` uses an immutable receipt.
- `FR-11-30`: the base-currency gate.
- `FR-11-50` through `FR-11-58`: the review screen.
- `FR-11-41`: the 200-product ceiling stop as a user-visible outcome.
- `FR-11-10`, `FR-11-11`: same final CTA, indistinguishable saved order.
- `FR-11-09` (partial): the "Completar a mano" exit. The wizard hint line into this method belongs to WO-05.
- `FR-11-88`: analytics.
- Business rules `BR-11-01`, `BR-11-02`, `BR-11-10` (no pre-confirmation dialog), `BR-11-16`, `BR-11-17`.
- Acceptance criteria `AC-11-06`, `AC-11-07`, `AC-11-08`, `AC-11-09`, `AC-11-15`, `AC-11-16`, `AC-11-20`, `AC-11-21`, `AC-11-30`, `AC-11-31`, `AC-11-32`, `AC-11-33`.
- Cross-FRD: the save path is owned by **FRD-05** ([`frd-05-order-payment-shipment.md`](../../../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md)); deliveries are owned by **FRD-08** ([`frd-08-delivery-management.md`](../../../frd-08-delivery-management/frd-08-delivery-management.md)), and the revalidation `OQ-11-08` asked for was done: intake writes no delivery.

## Blueprints

- [BP-01](../bp-01-order-image-intake.md): Runtime Components (Client, Server), Architecture Decisions 2, 4, 7, Contracts (extracted draft, save boundary).

## E2E Acceptance Tests

- Attaching leaves the form editable. Pressing **Leer foto** starts progress and fills the form on success.
- A missing base currency shows **Primero elige tu moneda base** while leaving the form usable by hand.
- A failure keeps attachments. An assumed currency remains editable.
- Pressing **Guardar** registers the products and payment, then opens pending Orders.

## Notes

The review screen keeps every value visibly editable while compact source disclosures preserve the evidence needed to check model grouping decisions. The FDD ([`fdd-11-order-image-intake.md`](../../fdd-11-order-image-intake.md)) and the prototype ([`prototype/order-image-intake.html`](../../prototype/order-image-intake.html), anchors `#intake-review` and `#intake-group-collapsed`) are the design contract for it.

## Implementation Notes

- **Three Server Action files, not one.** `src/app/[locale]/(app)/orders/_actions/` holds `imageIntakeExtractAction.ts`, `imageIntakeSaveAction.ts`, and `imageIntakeStoreActions.ts` (WO-04) instead of a single `imageIntakeActions.ts`. Each action needs a different combination of guards, an auth check plus the spend guard and quota reservation for extraction, auth plus draft re-validation only for saving, auth plus the duplicate-store check for inline creation, so one file per action keeps each Server Action's permission surface legible on its own rather than folding three different guard combinations into one module. Their shared wire types (request fields, error codes) live in the separate `imageIntakeContract.ts`, because a `"use server"` file may only export async functions.
- Lock the successful attempt owned by the collector. Commit products, payments, direct allocations and the immutable productConfirmation receipt in one transaction. A retry returns the saved batch, product and payment IDs without duplicating purchases or points.
- **Payments are written best-effort, not all-or-nothing.** `recordDraftPayments` writes each of the draft's payments independently after the order itself is created; a payment the order domain refuses (a date before the order, an amount over the balance) is counted and skipped rather than aborting the save, because the order is already correct and exists, and losing it over a secondary row the user can add in two taps would be the worse outcome. The result carries `paymentsRecorded` / `paymentsSkipped` so the caller can surface a partial-success state if it chooses to.
- **The draft is re-validated server-side on save**, not trusted from the client round trip: `saveOrderFromDraftAction` re-parses the incoming payload with `parseImageIntakeDraft` and then runs the mapped input back through `orderCreateSchema` / `orderPaymentCreateSchema`, the same schemas the manual form uses, before writing anything.
- **No delivery is created.** Confirming `OQ-11-08`: the save path calls `createOrder` with the confirmed payments. The draft's expected arrival window is mapped onto the order's own `expectedDeliveryFrom` / `expectedDeliveryTo`; an extracted shipping cost has no field on an order and is shown on the review screen as read but not persisted, per `FR-11-52a`.
