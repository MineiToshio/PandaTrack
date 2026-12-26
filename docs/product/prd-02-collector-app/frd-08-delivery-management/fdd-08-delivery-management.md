---
id: FDD-08
type: FDD
slug: delivery-management
title: Delivery Management — Feature Design Document
status: ACTIVE
parent: FRD-08
last_updated: 2026-12-25
prototype: ./prototype/delivery-management.html
design_system: ../../../design/README.md
demo_anchors:
  - "#deliveries"
  - "#s9-delivery-detail"
  - "#s9-delivery-detail-delivered"
  - "#s9-delivery-detail-cancelled"
  - "#s9-delivery-edit"
  - "#s9-deliveries-list-empty"
  - "#s9-deliveries-list-empty-filtered"
  - "#s9-deliveries-list-loading"
  - "#s9-delivery-mark-delivered-modal"
  - "#s9-delivery-cancel-modal"
  - "#s9-delivery-delete-modal"
  - "#s9-deliveries-list-mobile"
  - "#s9-delivery-detail-mobile"
  - "#s9-mark-delivered-sheet-mobile"
  - "#s9-delivery-actions-sheet-mobile"
---

# FDD-08 · Delivery Management — Feature Design Document

> **What this document is.** The FDD is "the prototype in words": the durable, text
> form of the visual and interaction design for FRD-08, so the feature's design is
> reconstructible without depending on the redesign subproject. It
> pairs with the self-contained prototype at [`./prototype/delivery-management.html`](./prototype/delivery-management.html)
> (a non-authoritative sketch) and is governed by the design system in
> [`docs/design/`](../../../design/README.md) (the system rules).
>
> **Three-source rule.** This document **references** the design system for system-wide
> rules (tokens, components, motion, states, copy voice), **describes** what is specific
> to Delivery Management, and **cites the prototype** for visual reference. When this FDD
> and the design system disagree on a system-wide rule, `docs/design/` wins. The shipped
> screen wins over this FDD, and this FDD over the prototype.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in
> `src/i18n/locales/en/deliveries.json`.

---

## 1. Overview & screens covered

Delivery Management is the store-scoped workspace where a collector looks up what arrived,
corrects or undoes an arrival, and follows the parcels that are still in transit. A `entrega`
(delivery) is recorded from Pedidos or Resumen with **Ya me llegó**. It is the third collector workspace and is designed as
a **sibling of the Orders workspace** (FRD-05): same shell, same list/detail/form
grammar, same action hierarchy. A returning user should recognize Deliveries as "the same
app, a different noun" — this parity is the primary design constraint, not a nice-to-have.

The one deliberate divergence from Orders: **the protagonist datum is when it arrived or will
arrive, not a money amount.** Cost is a caption, shown only when known.

### Screens in this FDD

| #   | Screen                         | Route                             | Prototype anchor                     |
| --- | ------------------------------ | --------------------------------- | ------------------------------------ |
| 1   | Deliveries list (default)      | `/{locale}/deliveries?status=all` | `#deliveries`                        |
| 2   | List · empty (initial)         | `/{locale}/deliveries`            | `#s9-deliveries-list-empty`          |
| 3   | List · empty (filtered)        | `/{locale}/deliveries?…`          | `#s9-deliveries-list-empty-filtered` |
| 4   | List · loading                 | `/{locale}/deliveries`            | `#s9-deliveries-list-loading`        |
| 5   | Delivery detail · `IN_TRANSIT` | `/{locale}/deliveries/[id]`       | `#s9-delivery-detail`                |
| 6   | Delivery detail · `DELIVERED`  | `/{locale}/deliveries/[id]`       | `#s9-delivery-detail-delivered`      |
| 7   | Delivery detail · `CANCELLED`  | `/{locale}/deliveries/[id]`       | `#s9-delivery-detail-cancelled`      |
| 8   | Detail · undone arrival        | `/{locale}/deliveries/[id]`       | `#s9-delivery-detail-undone`         |
| 9   | Correct an arrival             | `/{locale}/deliveries/[id]/edit`  | `#s9-delivery-correct`               |
| 10  | Modal · quick arrival          | (Pedidos or Resumen overlay)      | `#s9-quick-arrival`                  |
| 11  | Edit delivery                  | `/{locale}/deliveries/[id]/edit`  | `#s9-delivery-edit`                  |
| 12  | Modal · mark delivered         | (detail overlay)                  | `#s9-delivery-mark-delivered-modal`  |
| 13  | Modal · cancel delivery        | (detail overlay)                  | `#s9-delivery-cancel-modal`          |
| 14  | Modal · delete delivery        | (detail overlay)                  | `#s9-delivery-delete-modal`          |
| 15  | Mobile · list                  | `/{locale}/deliveries`            | `#s9-deliveries-list-mobile`         |
| 16  | Mobile · detail                | `/{locale}/deliveries/[id]`       | `#s9-delivery-detail-mobile`         |
| 18  | Mobile · mark-delivered sheet  | (detail overlay)                  | `#s9-mark-delivered-sheet-mobile`    |
| 19  | Mobile · more-actions sheet    | (detail overlay)                  | `#s9-delivery-actions-sheet-mobile`  |

Requirements traced throughout: `FR-08-01 … FR-08-55`, `BR-08-01 … BR-08-18`,
`AC-08-01 … AC-08-17` (see [`frd-08-delivery-management.md`](./frd-08-delivery-management.md)).
Status-chip mapping is governed by [ADR 0002](../../../design/decisions/0002-status-chip-mapping.md);
the detail/aside grammar by [ADR 0003](../../../design/decisions/0003-demo-decisions.md).

---

## 2. Layout & structure per screen

All product screens live inside the collector **App Shell** (PUSH `Sidebar` + `Header`
topbar + content column) — see [interface-patterns.md → Layout & app shell](../../../design/interface-patterns.md).
The shell is system chrome and is **not** redefined here; only the content column is
Delivery-specific.

### 2.1 Deliveries list (`#deliveries`)

Vertical rhythm, top to bottom:

```
app-topbar (sticky)     título "Entregas" (desktop, no breadcrumb at list root)
page-heading            <h1>Entregas</h1> + meta "3 en camino · 24 recibidas"
orders-toolbar          search · FilterTriggerButton (sort in the drawer)
orders-filter-chips     removable chips for active filters (none by default)
card (tabular list)     header row + expandable rows + pagination
```

The list reuses the Orders tabular pattern verbatim. **Desktop columns** (left→right):
`[StoreAvatar s32] · Entrega / Tienda · Productos · Estado · Costo · Llegó · [expand chevron]`. The cost
column disappears when no row on the page has a cost.

- **Entrega / Tienda**: store name in `font-weight 600`, then `DLV-YYYYMMDD-NN` in `MonoCode` +
  secondary text, followed by `· enviada {fecha}` only when the dispatch date is known.
- **Llegó**: `"Recibida {fecha}"` for a received delivery (FR-08-31), `"llega {rango}"` or
  `"esperada {rango}"` (overdue) for a parcel in transit, `"—"` otherwise.
- **Cancelled rows** (including undone arrivals) are dimmed to `opacity: 0.6`. The line that says
  the store was removed is the one part that is not, so it keeps its AA contrast (see
  [Removed store](#removed-store)).

The row links to the detail; its chevron expands an inline **flat** product list (no
source-order grouping — FR-08-32) ending in an `"Abrir detalle →"` link. The
default selects no status and shows no chip: every delivery except cancelled ones. Removing the status chips or clearing the filters returns to `?status=all`, and a search keeps the chosen status. The trigger badge shows the number of applied chips, while the drawer’s Apply count previews the chips its selections will produce. The search query stays in the search field and is excluded from both counts. Clearing filters preserves page size. The default sort is **Newest first** (FR-08-30). In-transit deliveries appear first by newest shipping date, then delivered deliveries by newest arrival date, then cancelled deliveries. The expected-arrival sort keeps missing estimates last because it prioritizes deliveries with a known arrival window. Oldest and store sorts use shipping date and store name respectively.

A thin right-aligned row above the list (below `orders-filter-chips`, shown only from 2 rows
up) carries a single `Expand all` / `Collapse all` toggle (`ExpandAllToggle`), the same
component and shared multi-open expansion mechanism used by the orders list — the desktop
table is no longer a single-open accordion. Its label always shows the _next_ action
(`"Expandir todo"` until every row is open, then `"Colapsar todo"`), while `aria-pressed`
carries the true `true`/`false`/`mixed` state for assistive tech.

### 2.2 Delivery detail (`#s9-delivery-detail` and state variants)

Two-column `detail-grid`: a main column + a **sticky aside** (ADR 0003 Decision 7).

```
app-topbar     breadcrumb "Entregas › DLV-YYYYMMDD-NN"  (id in JetBrains Mono)
back-link      "← Entregas"
detail-grid
  main         pending-payment notice (only if one is pending) → hero → Productos subcard
  aside        Resumen (cool) → Acciones (accent + zap) → Tu nota privada (warm)
```

The **aside order is frozen** (Resumen → Acciones → Nota) and the eyebrow vocabulary is
frozen (§9.17 of the workshop PLAYBOOK, now carried by ADR 0003). There is **no Historial
card** — BR-08-05 excludes the automatic timeline from the delivery MVP, unlike order
detail. Do not add it for symmetry.

**Hero anatomy** (`detail-hero.s8-card-accent`, `view-transition-name: dlv-{humanId}`):

1. `detail-hero-head`: `StoreAvatar s56` + store name + `DLV-…` with a copy button + status `Chip`.
2. `s8-eyebrow-chip`: `"Tu entrega · N productos"` (tone follows state: accent in transit,
   `tone-success` delivered, `tone-destructive` dimmed when cancelled).
3. **Protagonist block** (the divergence from Orders). In transit: label `"Llegada estimada"`,
   the range in `detail-hero-amount`, `"enviada el {fecha}"` and the temporal progress bar.
   Received: see the table below. A cost, when known, is a muted caption (`"costo de envío
{cost}"`, with the converted amount when the currency differs). When the delivery reads as
   pending FX reconciliation (`FR-08-10a`) the converted amount is **suppressed** (`"… ·
conversión pendiente"`) and a `tone-warning` `"Tipo de cambio pendiente"` chip sits beside
   the status chip, so a stale rate is never shown as a value.

The temporal bar is the shared `ProgressBar`
([interface-patterns.md § 15](../../../design/interface-patterns.md)).

**Per-state hero** (prototype anchors in parentheses):

| State                                              | Hero treatment                                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `IN_TRANSIT` (`#s9-delivery-detail`)               | ETA window + progress + `"quedan N días…"`                                                                     |
| `DELIVERED` (`#s9-delivery-detail-delivered`)      | `"Entrega recibida"` in `--success`; `"el {receivedDate}"`, adding `"· enviada el {fecha}"` when that is known |
| Cancelled parcel (`#s9-delivery-detail-cancelled`) | `"Entrega cancelada"`, muted, neutral top border; products are back in **Listo en tienda**                     |
| Undone arrival (`#s9-delivery-detail-undone`)      | `"Llegada deshecha"`, same treatment; products are back in **Pedidos** as pending                              |

**Productos subcard** (`subcard.is-open.s8-card-cool`, expanded by default): one flat list. Each
row has an item-type icon, the product name (a link to the product), an item-state chip, `"Compra
{date}"` and the quantity. There is no grouping by source order: every product is its own purchase.

### Removed store

When moderation removed the store of a delivery (`FR-08-56`), the list and the detail add the line
described in
[FDD-05 · Removed store](../frd-05-order-payment-shipment/fdd-05-order-payment-shipment.md#removed-store):
same sentences, icons and colors. It is visible text that wraps and never truncates. When the
delivery is cancelled, everything around it is dimmed as in any other cancelled delivery (0.6 in the
list, 0.8 in the head of the detail) and the line stays at full strength.

- **Card:** under the code, aligned with the store name.
- **Table row:** a second line from the store column to the end of the row. Inside the store column
  alone the sentence would break into three or four lines.
- **Detail hero:** right under the store name, in every state.
- **Summary card:** the store name becomes plain text instead of a link. It does not repeat the
  message the hero already gives.

The windows opened from the detail name the store in their subtitle without repeating the message.
The edit and correction form does not show it. The prototype does not draw this state.

### 2.3 Edit and correct (`#s9-delivery-edit`)

One route, two forms, both as stacked section cards with **Guardar cambios**, **Descartar
cambios**, a **Resumen de cambios** aside, `⌘/Ctrl + Enter` and a **¿Salir sin guardar?** dialog.
The store is read-only, with a helper explaining that the products depend on it. X, Esc when topmost, an outside press or a downward drag on mobile dismisses the discard confirmation and keeps editing.

- **Editar entrega** (parcel in transit, FR-08-24): products, dispatch date, expected window,
  cost, currency and rate. A removed product is tinted and says "Al guardar vuelve a **Listo en
  tienda**".
- **Corregir llegada** (received delivery, FR-08-52): products, "Fecha de llegada", cost and
  currency; no expected window, and the exchange rate only with a cost. A removed product says
  "Al guardar vuelve a **Pedidos** como pendiente", adding "y se quita su pago de {amount}" when
  it has one; the aside repeats the count and the amount. If the arrival changed since it was
  read, nothing is saved and the form says so.

A cancelled delivery is not editable. The create wizard does not exist: arrivals are recorded with
**Ya me llegó** (§4).

---

## 3. Visual treatment

Delivery Management introduces **no new tokens, palettes, surfaces, or type ramps.** It
consumes the Velvet system as-is. This section records only how the FRD _applies_ the
system; the definitions live in
[visual-foundations.md](../../../design/visual-foundations.md) and
[tokens-css.md](../../../design/tokens-css.md).

### 3.1 Color roles

| Role in this FRD                               | Token / class                        | Where                                  |
| ---------------------------------------------- | ------------------------------------ | -------------------------------------- |
| Primary CTA (`Marcar como llegada`, `Reabrir`) | `--accent` (Button primary)          | hero aside                             |
| Hero / Acciones surface accent                 | `s8-card-accent` (top-accent border) | detail hero, Acciones card             |
| Resumen / Productos surface                    | `s8-card-cool` (`--accent-cool`)     | aside Resumen, Productos subcard       |
| Private note surface                           | `s8-card-warm` (`--accent-warm`)     | aside Tu nota privada                  |
| `IN_TRANSIT` status                            | `--info`                             | `Chip info` + `s7-istate transit`      |
| Overdue (derived)                              | `--warning`                          | `Chip warning` "Atrasada Nd"           |
| `DELIVERED` status                             | `--success`                          | `Chip success` + uppercase hero        |
| `CANCELLED` status                             | `--neutral` + `--text-muted`         | `Chip neutral` + dimmed hero           |
| Destructive (delete)                           | `--destructive`                      | Button destructive-ghost, delete modal |

The **Chip-Eyebrow + Top-Accent** pattern (`s8-eyebrow-chip` + `s8-card-accent/cool/warm`)
is the system's section-identity device — see [interface-patterns.md](../../../design/interface-patterns.md).
Status color is **never** carried by color alone: every chip is icon + label
([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).

### 3.2 Typography

- Store names and row titles: body semibold (`font-weight 600`).
- Delivery identifiers `DLV-YYYYMMDD-NN` and order identifiers `ORD-…`: **JetBrains Mono**
  via `MonoCode` (renders in `--text-secondary`, [ADR 0007](../../../design/decisions/0007-text-muted-outdoor-code-mono-reassignment.md)).
- The hero arrival window uses the large `detail-hero-amount` ramp — the _same_ slot that
  shows the money total in order detail, intentionally repurposed for the date range.
- Eyebrow chips use uppercase + wide tracking per the system.
- Numerals (cost, dates, counts) use the `.num` tabular treatment.

### 3.3 Shape, radius & elevation

Standard system values, no overrides: cards at the standard radius, pills/chips fully
rounded, border-first elevation (the system is border-led, not shadow-led). The cancelled
hero deliberately **drops** the top-accent and uses a neutral `border-top` to read as
"closed". Overlays (modals/sheets) use the system's elevated treatment via the canonical
`Modal`.

---

## 4. Components consumed

Everything below already exists in the catalog — see
[components.md](../../../design/components.md). Delivery Management is an **assembly of
existing components**; it must not fork or reinvent any of them.

| Component                              | Tier   | Role in FRD-08                                                                                                                                                                  |
| -------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sidebar`, `Header`                    | module | App shell chrome (PUSH sidebar, breadcrumbs/lang/theme topbar)                                                                                                                  |
| `StoreAvatar`                          | core   | s32 in list rows, s56 in detail hero                                                                                                                                            |
| `StoreTombstoneNotice`                 | module | line that says moderation removed the store ([Removed store](#removed-store))                                                                                                   |
| `MonoCode`                             | core   | `DLV-…` and `ORD-…` identifiers                                                                                                                                                 |
| `StatusChip`                           | core   | Delivery + item status, per [ADR 0002](../../../design/decisions/0002-status-chip-mapping.md)                                                                                   |
| `Button`                               | core   | primary / ghost / destructive-ghost hierarchy                                                                                                                                   |
| `CodeCopyButton`                       | core   | copy the `DLV-…` in the hero                                                                                                                                                    |
| `ViewTransitionLink`                   | core   | list row → detail (`view-transition-name: dlv-{humanId}`)                                                                                                                       |
| `FilterTriggerButton` + `FilterDrawer` | module | list filtering (FR-08-28/29)                                                                                                                                                    |
| `AppliedFilterChip`                    | core   | removable active-filter chips                                                                                                                                                   |
| `ListPagination` / `PerPageSelect`     | module | desktop summary + page-size select + numbered nav / mobile summary + "Cargar más" ([ADR 0018](../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md)) |
| `StoreCombobox`                        | module | store filter                                                                                                                                                                    |
| `Checkbox`                             | core   | binary per-product selection (atomic unit, no qty selector — FR-08-04a)                                                                                                         |
| `DateInput` / `DateRangePickerInput`   | core   | shipping date / estimated arrival range                                                                                                                                         |
| `Select`                               | core   | sort, currency                                                                                                                                                                  |
| `CollapsibleSubcard`                   | module | Productos subcard, the Productos list                                                                                                                                           |
| `AsideSummary` / `DetailSidebar`       | module | Resumen / Acciones / Nota rail                                                                                                                                                  |
| `PrivateNoteCard`                      | module | inline-editable private note                                                                                                                                                    |
| `Modal` (`ModalDialog` / `ModalSheet`) | module | mark-delivered / cancel / delete overlays — [ADR 0008](../../../design/decisions/0008-modal-enhancement.md)                                                                     |
| `MobilePicker`                         | module | mobile date/currency pickers                                                                                                                                                    |
| `EmptyState`                           | module | initial empty, filtered empty                                                                                                                                                   |
| `Skeleton`                             | core   | list loading                                                                                                                                                                    |

New data needs (Phase B, not design): a `getDeliveriesForList` query and `markDelivered` /
`reopen` / `cancel` / `delete` / `updateNote` mutations. These are implementation contracts,
not design surfaces.

**Quick arrival, "Ya me llegó" (`FR-08-48`, `FR-08-49`).** `QuickArrivalModal`
(`src/components/modules/QuickArrival/`) writes a delivery this FRD owns; its launchers live on
the Pedidos views and Resumen, described in
[FDD-05](../frd-05-order-payment-shipment/fdd-05-order-payment-shipment.md) and
[FDD-06](../frd-06-dashboard/fdd-06-dashboard.md). It is one adaptive `Modal` (success tone). Outside presses and downward drags leave it open. Esc closes an open calendar first.

1. Title **Ya me llegó**, with a subtitle composed by the caller.
2. **Lo que llegó**: a plain list with `×quantity`, no checkboxes; only the list scrolls.
3. **¿Cuándo llegó?**, today by default, no future dates. No cost, currency or dispatch date is
   asked.
4. Only when a balance remains after eligible credit, the checkbox **Ya pagué el saldo pendiente**, checked, with "Se
   registrará un pago total de {amount}, con fecha {date}." and **Cambiar fecha** (one total per
   currency). Unchecked: "La llegada quedará sin pago registrado. Puedes registrarlo después."
5. **Anotar llegada** for a single-product launcher. The store selection uses **Anotar llegada de N productos**, including one.

The amount already accounts for eligible unassigned funds
([ADR 0045](../../../design/decisions/0045-pay-products.md)). The dialog closes on submit
(Optimistic Confirmation). If the amount changed before confirmation it reopens with the same
selection and dates, shows "El monto cambió, revísalo de nuevo" and keeps confirm disabled until
the new amount loads. The detail has a **Reintentar** action if an earlier payment retry is pending.

---

## 5. Interactions & states

### 5.1 Cross-cutting states

Owned by the system — see [states.md](../../../design/states.md) and
[ADR 0013](../../../design/decisions/0013-cross-cutting-state-system.md). FRD-08 instances:

- **Loading** (`#s9-deliveries-list-loading`): table skeleton (3 shimmer rows) + toolbar
  skeleton, `aria-busy="true"`. SSR-delivered — no fake client fallback.
- **Empty, initial** (`#s9-deliveries-list-empty`): `truck` accent icon-tile, `"Sin entregas
todavía"`, with `[Ver mis pedidos]` as the primary action.
- **Empty, filtered** (`#s9-deliveries-list-empty-filtered`): `search-x` muted icon, `"Sin
resultados con estos filtros"`, an echo of the search term, CTA `[Limpiar filtros]`; toolbar
  and chips stay visible.

There is **no route-error / 404 mock specific to deliveries** — those are system screens
(S10) and live in `docs/design`, not here.

### 5.2 Status-chip mapping (ADR 0002)

| State                                      | Chip label                             | Variant   | Icon           |
| ------------------------------------------ | -------------------------------------- | --------- | -------------- |
| `IN_TRANSIT`                               | `En camino`                            | `info`    | `truck`        |
| `IN_TRANSIT` + `expectedArrivalTo < today` | `Atrasada Nd` (derived, replaces base) | `warning` | `alert-circle` |
| `DELIVERED`                                | `Llegó`                                | `success` | `check-circle` |
| `CANCELLED`                                | `Cancelada`                            | `neutral` | `ban`          |

Item-level chips (`s7-istate`): `En camino` (transit), `Entregado` (delivered), `Listo en
tienda` (arrived).

### 5.3 Lifecycle actions (FR-08-26/27 — the action hierarchy)

One primary, one secondary, destructive in overflow — identical grammar to orders.

| State            | Primary                 | Rest                                                                |
| ---------------- | ----------------------- | ------------------------------------------------------------------- |
| `IN_TRANSIT`     | **Marcar como llegada** | Editar · Cancelar · Eliminar (destructive-ghost)                    |
| `DELIVERED`      | **Corregir llegada**    | **Deshacer llegada**; no reopen, parcel edit or delete              |
| Cancelled parcel | **Reabrir entrega**     | Eliminar                                                            |
| Undone arrival   | none                    | Eliminar. If the products arrived after all, record it from Pedidos |

Helpers under the actions: received, "Si no llegó, deshazla: los productos vuelven a Pedidos y se
quita el pago anotado con ella."; cancelled, "Al reabrir, los productos vuelven a **En camino**.";
undone, "Si al final llegó, anota la llegada desde **Pedidos**."

**Deshacer llegada** (FR-08-54) has no dialog. It waits for the server, returns to the list and
shows "Llegada deshecha. {amount} vuelven a tu deuda y los productos, a Pedidos." (plus
"{amount} pagados antes siguen aplicados." when so) with **Deshacer**, which brings the arrival
and the same payments back.

**Mark delivered** opens a modal (§5.4). **Reopen carries no modal** (non-destructive,
decision S9-D3): it runs directly with a neutral-undo toast (ADR 0001 D4).

### 5.4 Modals (adaptive — desktop dialog / mobile `ModalSheet`, ADR 0008)

- **Marcar como llegada** (`#s9-delivery-mark-delivered-modal`, `tone-success`,
  `package-check`): a required **Fecha de llegada** (today by default, not in the future) and a
  success box `"Los N productos pasarán a recibidos. Podrás corregir o deshacer la llegada."`;
  footer `Cancelar` + success CTA `"Marcar como llegada"` (FR-08-22).
- **Cancelar entrega** (`#s9-delivery-cancel-modal`, `tone-warning`, `ban`): explains the
  record is kept, products return to **Listo en tienda**, reversible via reopen; footer
  `Volver` + `--warning` CTA `"Cancelar entrega"`.
- **Eliminar entrega** (`#s9-delivery-delete-modal`, `tone-destructive`, `trash-2`):
  irreversible; products return to Listo en tienda; **source orders untouched**; a
  type-to-confirm input (`"Escribe eliminar para confirmar"`) gates the CTA. Only invokable
  in `IN_TRANSIT` / `CANCELLED` (BR-08-07).

Outside presses and downward drags leave **Marcar como llegada** and **Eliminar entrega** open. The simple **Cancelar entrega** confirmation allows both gestures and shows a mobile grab handle. Esc reaches only the topmost layer, so an open arrival calendar closes first.

### 5.5 Optimistic behavior & motion

Marking as arrived, cancelling and reopening apply an **optimistic** update — see
[optimistic-client-updates.mdc] policy and [motion.md](../../../design/motion.md):

- Mark-arrived and cancellation modals close **synchronously** on submit; the
  hero/chips update locally; on failure they revert with a toast (the parent coordinator owns
  rollback).
- Undo waits for the server before returning to the list. Delete also waits before closing its confirmation.
- List row → detail uses **View Transitions** keyed `dlv-{humanId}` (the row's
  `view-transition-name` matches the detail hero).
- Hover/press, reduced-motion, and the transform/opacity rule are all system-level and
  inherited unchanged.

---

## 6. Copy & voice

Voice is constant and tone is per-surface — see [ux-copy.md](../../../design/ux-copy.md)
and the workshop voice library. FRD-08 keeps the canonical glossary (`entrega ↔ delivery`,
`pedido ↔ order`, `tienda ↔ store`) — see [glossary.md](../../glossary.md). Strings
live in `src/i18n/locales/{es,en}/deliveries.json`.

Key strings (es), by surface and tone:

| Surface                  | Tone                   | String                                                                                    |
| ------------------------ | ---------------------- | ----------------------------------------------------------------------------------------- |
| List heading meta        | neutral, factual       | `"3 en camino · 24 recibidas"`                                                            |
| List search placeholder  | helpful                | `"Código o producto (DLV-20260508-01, NGE OST…)"`                                         |
| Hero eyebrow             | warm-possessive        | `"Tu entrega · N productos"`                                                              |
| Delivered hero           | celebratory-restrained | `"Entrega recibida"`                                                                      |
| Cancelled hero note      | reassuring             | `"Los N productos volvieron a Listo en tienda y quedaron disponibles para otra entrega."` |
| Private note placeholder | inviting               | `"Escribe una nota o recordatorio para esta entrega…"`                                    |
| Private note helper      | concrete               | `"Número de tracking, instrucciones del courier o el contexto para retomarla después."`   |
| Mark-delivered info      | confidence-building    | `"Los N productos pasarán a recibidos. Podrás corregir o deshacer la llegada."`           |
| Empty (initial)          | encouraging            | `"Sin entregas todavía"`                                                                  |
| Empty (filtered)         | neutral                | `"Sin resultados con estos filtros"`                                                      |
| Edit, immutable store    | explanatory            | `"La tienda queda fija porque determina los productos de esta entrega…"`                  |
| Submit shortcut          | quiet                  | `"o presiona ⌘ Enter"`                                                                    |

Tone rule for this FRD: **confirmations and errors carry no mascot** (decálogo #6); the
panda appears only in the celebratory/empty register.

---

## 7. Responsive

Mobile-first; desktop is extra room (decálogo #10). Breakpoint behavior is the system's —
see [interface-patterns.md → Responsive](../../../design/interface-patterns.md). FRD-08
specifics:

- **List → cards** (`#s9-deliveries-list-mobile`): the tabular rows collapse into vertical
  `s7-mob-card`s (StoreAvatar s40, store title, `DLV-…` (and the dispatch date when known), status chip, meta
  `"N productos · llega X–Y"`) plus the cost when known. The action row is search + icon-only
  `FilterTriggerButton` (with count badge when filters apply); chips stay removable; footer is a
  results summary + `"Cargar más"` — the shared `ListPagination` mobile layout, no numbered
  pages or per-page selector on mobile ([ADR 0018](../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md)).
- **Detail → stacked** (`#s9-delivery-detail-mobile`): hero → products → Resumen → Nota, with a
  **sticky action bar** below `lg`. In transit: `[⋯] [Editar] [Marcar llegada]`; `⋯` opens the
  more-actions sheet (`#s9-delivery-actions-sheet-mobile`). Received: **Deshacer** (tonal) and
  **Corregir llegada** (primary). Cancelled parcel: `[⋯] [Reabrir entrega]`. Undone arrival:
  **Eliminar entrega** alone. The bar background uses `color-mix(in oklab, …)` + blur, and the
  column gets bottom padding so the bar never covers content.
- **Modals → sheets**: mark-delivered (`#s9-mark-delivered-sheet-mobile`) and more-actions
  (`#s9-delivery-actions-sheet-mobile`) render as `ModalSheet` (vaul) on mobile.

---

## 8. Accessibility (FRD-08 specifics)

Baseline is WCAG 2.2 AA in both themes (decálogo #8). System-wide a11y rules live in
[interface-patterns.md → Accessibility](../../../design/interface-patterns.md). What
matters specifically here:

- **Status never by color alone**: every delivery/item chip is icon + label
  ([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).
- **Removed store**: in the list the message is the accessible description of the link that opens
  the delivery.
- **Expandable rows**: `aria-expanded` on the chevron; expansion is keyboard-operable.
- **Actions explain their effect**: undoing, reopening and an undone arrival carry a text helper
  beside the buttons.
- **Modals**: `role="dialog"` / `alertdialog` + `aria-modal` + `aria-labelledby`; the
  type-to-confirm delete input is a real labelled field.
- **Copy button**: the hero `DLV-…` copy control has an `aria-label` (`"Copiar código de
entrega"`).
- **Product selection** in the editor: each `Checkbox` is keyboard-operable (Space); inline
  validation is announceable (`role="alert"`).
- **Sticky mobile bar**: does not trap focus and does not cover content (padding-bottom on
  the scroll container).
- **Forms**: every field labelled; the required asterisk has accessible text.

---

## 9. Sources & provenance

- **Prototype**: [`./prototype/delivery-management.html`](./prototype/delivery-management.html)
  (self-contained; opens standalone in light + dark; default palette Velvet).
- **System rules**: [`docs/design/`](../../../design/README.md) — visual-foundations,
  tokens-css, interface-patterns, components, motion, states, ux-copy, and ADRs
  0001/0002/0003/0006/0007/0008/0011/0013/0045/0048.
- **Functional contract**: [`frd-08-delivery-management.md`](./frd-08-delivery-management.md)
  and its blueprint/work-orders.
- **Workshop raw material (historical)**: distilled from the redesign subproject; see git history. This FDD + the prototype are the
  durable record.
