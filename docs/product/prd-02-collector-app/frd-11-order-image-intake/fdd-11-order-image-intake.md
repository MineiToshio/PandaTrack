---
id: FDD-11
type: FDD
slug: order-image-intake
title: Order Image Intake - Feature Design Document
status: ACTIVE
parent: FRD-11
last_updated: 2026-12-25
prototype: ./prototype/order-image-intake.html
design_system: ../../../design/README.md
demo_anchors:
  - "#intake-entry-share"
  - "#intake-upload"
  - "#intake-quota-overflow"
  - "#intake-processing"
  - "#intake-filled"
  - "#intake-quota-exhausted"
implementation_status: IMPLEMENTED
---

# FDD-11 · Order Image Intake - Feature Design Document

> **What this document is.** The FDD is "the prototype in words": the durable, text form of
> the visual and interaction design for FRD-11. It pairs with the self-contained prototype at
> [`./prototype/order-image-intake.html`](./prototype/order-image-intake.html) and is governed by
> the design system in [`docs/design/`](../../../design/README.md).
>
> **Authority.** The shipped screen, then this FDD, then the prototype. For system-wide rules
> (tokens, components, motion, states, copy voice) `docs/design/` wins.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in
> `src/i18n/locales/en/`.

---

## 1. Overview and screens covered

Image intake fills the add form from photos of a purchase: chat or email screenshots, the store's
page or a receipt. It has no screen of its own. It is the optional first block of **Agregar
compra** ([ADR 0047](../../../design/decisions/0047-single-add-purchase-form.md)), and the form
below it stays the only place where anything is reviewed and saved
([ADR 0021](../../../design/decisions/0021-no-autosave-and-product-breakdown-rule.md): the purchase is
registered when the collector presses save). The form itself is described in
[FDD-05](../frd-05-order-payment-shipment/fdd-05-order-payment-shipment.md#detail-and-intake); this
document covers the block and what a reading does to the form.

The form stays usable by hand: whatever goes wrong with the photos is told inside the block.

### Screens in this FDD

| #   | Screen or state            | Route                  | Prototype anchor          |
| --- | -------------------------- | ---------------------- | ------------------------- |
| 1   | Share from another app     | outside the app        | `#intake-entry-share`     |
| 2   | Block with attached photos | `/{locale}/orders/new` | `#intake-upload`          |
| 3   | More photos than are left  | `/{locale}/orders/new` | `#intake-quota-overflow`  |
| 4   | Reading                    | `/{locale}/orders/new` | `#intake-processing`      |
| 5   | Form filled by a reading   | `/{locale}/orders/new` | `#intake-filled`          |
| 6   | Quota used up              | `/{locale}/orders/new` | `#intake-quota-exhausted` |

`/{locale}/orders/new/image` only redirects to the form, keeping the share markers. Requirements
are in [`frd-11-order-image-intake.md`](./frd-11-order-image-intake.md#photos-fill-the-add-form-2026-12-24).

---

## 2. Layout and structure per screen

The App Shell is referenced, not redefined
([interface-patterns.md](../../../design/interface-patterns.md)).

**Entry.** There is no method chooser. Every "Agregar" control is a link to the form: the floating
button (Resumen and Pedidos below `1024px`, above the bottom bar) and the toolbar and header buttons
from `1024px`.

### 2.1 The block

An outlined card above "Datos de la compra": camera icon, title **Llenar con fotos** and a muted
**Opcional**. From top to bottom:

1. Before anything is attached, three short lines: "**Qué puedes subir:** capturas del chat, del
   correo o de la página de la tienda, o una foto de la boleta. Una compra a la vez.", "**Qué
   llenamos:** la tienda, los productos, los precios, lo que adelantaste y las fechas, si se ven en
   la foto." and "Puedes revisar y cambiar todo antes de guardar."
2. The attach surface: **Agregar fotos** (then **Agregar más fotos**), with drop and paste on
   desktop ("Arrástralas aquí o pégalas desde el portapapeles").
3. Before anything is attached: "¿No tienes foto? Llena el formulario de abajo."
4. The limits line, "PNG, JPEG o WebP, hasta {cap} al día. Te quedan {n} este mes.", and the button
   **Leer foto** / **Leer {n} fotos**, shown once a batch is attached.

**Thumbnails.** A grid of square tiles under "Fotos adjuntas ({n})". Each has its position number,
a remove control and, with two or more photos, move-earlier and move-later buttons; dragging does
the same. The hint "Ponlas en el orden de la conversación. Arrástralas o usa las flechas." appears
then, and each move is announced. A tile opens the full-size photo in the canonical `Modal`, centered at every width. X, an outside press or Esc when topmost closes the viewer. Each
new batch is sorted oldest first by file time and appended; photos already there keep their order.

**Attaching never reads.** A reading spends quota, so it always takes a press.

### 2.2 Reading

The block shows "Leyendo tus fotos", "Suele tomar entre 20 y 40 segundos. No cierres esta
pantalla." and three named steps: "Optimizando imágenes...", "Subiendo...", "Leyendo la compra...".
The photos dim and cannot be changed, save is disabled and the block scrolls into view.

### 2.3 After a reading

The photo list stays open on the first read. **Ocultar fotos** collapses it, and **Ver la foto** or **Ver las {n} fotos** opens it again. A summary says "Llenamos el formulario
con tu foto", then what was found ("Encontramos ..."), what was not ("No vimos ..."), "Dejamos como
estaba lo que ya habías escrito." when something typed was kept, and "Revisa y cambia lo que haga
falta antes de guardar." A list of notices follows when needed: doubtful or unnameable phrases, an
open range, a price split evenly, a shipping cost to record at delivery, and a product that only had
a link (with the link). The last action is **Quitar las fotos y lo que llenaron**. Changing the attachment set or order makes the read-again action visible.

**What it fills.** Store, currency, purchase date, arrival window, one product row per item with
quantity 1, total and what was paid.

- A reading fills empty fields and replaces what an earlier reading brought, never what the
  collector typed independently, except the total, which resets. If read values were corrected by hand, a warning when the attachment set or order changes says
  "Cambiaste a mano datos que salieron de las fotos. Si vuelves a leer, se reemplazan."
- Clearing removes untouched read values and rows. Edited rows stay. The total and payment date reset.
- A value the app completed on its own (currency or date) carries the mark "asumido" with "Las
  fotos no lo dicen. Lo completamos nosotros: revísalo."
- Amounts are never converted. A read currency the form does not use shows "Las fotos dicen
  {currency}. No convertimos los montos: revisa la moneda o los precios." A foreign currency looks up
  today's rate: "Buscando el tipo de cambio de hoy...", "Tipo de cambio del {date}. Puedes
  cambiarlo." or "No encontramos el tipo de cambio de hoy. Escríbelo o déjalo vacío."
- Categories are marked as suggestions: "Las categorías son sugerencias nuestras. Cámbialas si no
  encajan."
- Payments from one day are added ("Sumamos los {n} pagos de la foto. Se guardarán como un solo pago.
  Revisa el monto y la fecha."). When the result spans several days, payments stay dated ("{n} pagos en fechas
  distintas, según las fotos", with **Cambiar** to merge them). Amounts that could not be read are
  listed under "Revisa los pagos de la foto".

**Total.** The photo's total stands on its own when prices are missing or do not add up to it.

- With a price missing and no total: "Las fotos no dicen el total y falta algún precio. Escribe el
  total o completa los precios."
- With a total and some rows unpriced: "Repartiremos {amount} entre los {n} productos sin precio,
  marcados con ≈."
- With every price known and a total that differs from both the sum and the sum plus read shipping: **Los productos no suman el total**, with **Usar la
  suma de los productos**. Saving like that opens the shared `DiscrepancyModal` described in FDD-05.

### 2.4 Store from the photos

The store is solved in the store field itself. One available match is selected when the collector has not set a store. Otherwise, under the empty field:
the similar stores as buttons ("Encontramos tiendas parecidas en tu lista. ¿Es alguna de estas?") or
"La tienda de las fotos no está en tu lista.", with **Crear la tienda «{name}»**. A similar existing
store or a missing country is asked in the same place
([FDD-04](../frd-04-store-domain/fdd-04-store-domain.md) owns the store rules).

### 2.5 Share from another app

Sharing to the Android PWA attaches eligible stashed images. Reading waits for the button. A stash
on the device must be newer than the current session. When they cannot be, a
banner says why: "No encontramos las fotos que compartiste. Adjúntalas aquí y seguimos desde
ahí.", "En iPhone el atajo abre esta pantalla, pero no puede traer las fotos. Adjunta las fotos que
compartiste." or "No pudimos recibir lo que compartiste. Adjunta las fotos aquí e inténtalo de
nuevo." After signing in, the collector returns to the form and attaches the photos again.

### 2.6 Saving

The save is the form's own. It returns to the pending list, and stores the purchase and related payments. The usage ledger keeps the confirmation IDs. The photos remain transient.

---

## 3. Visual treatment

No new tokens. See [visual-foundations.md](../../../design/visual-foundations.md) and
[tokens-css.md](../../../design/tokens-css.md).

- The block is the same outlined section card as the rest of the form, with an accent camera icon.
- **Leer** is tonal: the form's one primary action is save.
- Banners: `info` for base currency, quota used up and the share notices; `warning` for overflow,
  daily cap and re-reading; `destructive` for errors and a failed share.
- The summary's check uses the success tone. Supporting text is secondary or muted.

Every state pairs an icon and words with its color
([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).

---

## 4. Components consumed

| Component                        | Use here                            |
| -------------------------------- | ----------------------------------- |
| `Card`, `SectionTitleWithAccent` | The block                           |
| `Button`                         | Read, show photos, store actions    |
| `AlertBanner`                    | Gates, quota, errors, share notices |
| `Modal`                          | Full-size photo                     |
| `StoreCombobox`, `Select`        | Store choice and country            |
| `DiscrepancyModal`               | Total that does not match on save   |

See [components.md](../../../design/components.md). The attach surface, the processing steps and the
block are private to the orders route (`orders/_components/share/photoIntake/`); the attach pattern
is recorded in [interface-patterns.md](../../../design/interface-patterns.md).

---

## 5. Interactions and states

### 5.1 Gates and errors

Per [states.md](../../../design/states.md). The form below works in all of them.

| State                 | What the block shows                                                                                                                    |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| No base currency      | "Primero elige tu moneda base", with **Ir a configuración**                                                                             |
| Monthly quota used up | "Ya usaste tus {limit} fotos con IA de este mes." and the renewal date                                                                  |
| More than the month   | "Vas a subir {n} fotos y te quedan {r}. Quita {x} o guarda el resto para el mes que viene." Read is disabled                            |
| More than the day     | "Hoy puedes leer {n} fotos más. Quita {x}." or "Ya leíste {cap} fotos hoy. Sigue mañana o llena el formulario a mano." Read is disabled |
| Unreadable photo      | "No pudimos continuar", naming each photo, its problem and the limit. Read is disabled                                                  |
| Reading failed        | "No pudimos continuar" with the cause; "Tus fotos siguen adjuntas." and, when there is one, a fault reference                           |

A photo that is too small or too large is reported as soon as it is attached. Error messages state
the specific cause and remedy; their wording lives in `imageIntake.json` under `errors`.

### 5.2 Confidence

There is no traffic light or grouping. Doubt is told in words, in the summary's notices and in the
"asumido" mark, next to ordinary editable fields.

### 5.3 Optimistic behavior and motion

A reading is not optimistic: the form changes when the result arrives. Saving follows FDD-05. The attachment controls stay disabled only during reading.
Motion is inherited from [motion.md](../../../design/motion.md).

### 5.4 Quota

The remaining count sits beside the read button while attachments are visible. Quota warnings appear inline.

### 5.5 Account change

If the signed-in account changes while the form is open, the draft is discarded and a banner says
so. There is no autosave.

---

## 6. Copy and voice

Voice from [ux-copy.md](../../../design/ux-copy.md), terms from the
[glossary](../../glossary.md). The block's strings live in `imageIntake.json`; the form's marks,
totals and store prompts in `orders.json` (`products.form`). The key ones are quoted in §2 and §5.
No em dash in any user-facing string.

---

## 7. Responsive

- The block is the first card in the single column on phones and in the form's main column from
  `1024px`.
- The limits line and the read button stack on phones, button above; from `768px` they share a row.
- Drop and paste hints show only from `768px`.
- Reorder buttons have 44px targets on phones; dragging is a mouse shortcut only.

---

## 8. Accessibility (FRD-11 specifics)

- The block is a labelled section with a level-two heading.
- Thumbnails can be reordered by keyboard with the move buttons; each move is announced.
- The steps are a polite live list that names each step's state.
- The reading summary is a `role="status"` region; errors are `role="alert"`; quota and re-read
  warnings are `role="status"`.
- The photo disclosure states its expanded state. A reference link names its host and that it opens a
  new tab.
- A refused save focuses the first invalid field.

---

## 9. Sources and provenance

- **Prototype**: [`./prototype/order-image-intake.html`](./prototype/order-image-intake.html)
  (self-contained; opens standalone in light + dark; default palette Velvet).
- **System rules**: [`docs/design/`](../../../design/README.md) and ADRs
  [0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md),
  [0021](../../../design/decisions/0021-no-autosave-and-product-breakdown-rule.md),
  [0046](../../../design/decisions/0046-price-required-on-entry.md) and
  [0047](../../../design/decisions/0047-single-add-purchase-form.md).
- **Functional contract**: [`frd-11-order-image-intake.md`](./frd-11-order-image-intake.md) and
  [`bp-01-order-image-intake`](./bp-01-order-image-intake/bp-01-order-image-intake.md).
