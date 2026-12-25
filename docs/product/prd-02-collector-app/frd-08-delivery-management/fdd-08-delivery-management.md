---
id: FDD-08
type: FDD
slug: delivery-management
title: Delivery Management — Feature Design Document
status: ACTIVE
parent: FRD-08
last_updated: 2026-12-23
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

> Current behavior, 2026-12-12. The Products view records individual or batch arrivals inside the store group. A linked delivery receives or reopens all its products together. Product links open the new details route.

**Receipt settlement.** The preview accounts for eligible unassigned funds even if the collector leaves
the settlement box unchecked. **Ya pagué el resto** records the remaining balance on each product
after that application. Net store debt never suppresses settlement or restoration for a product
with room to pay. The confirmation keeps the selected products and payment date visible when
reviewing an amount change. This is the receipt behavior in
[FRD-08 · FR-08-47](frd-08-delivery-management.md#functional-requirements) and
[ADR 0045](../../../design/decisions/0045-pay-products.md).

If the amount changes before confirmation, show the amount-changed notice and reopen the arrival dialog with the collector's current selection and dates. Refresh the preview and enable confirmation once the new amount loads.

> **What this document is.** The FDD is "the prototype in words": the durable, text
> form of the visual and interaction design for FRD-08, so the feature's design is
> reconstructible without depending on the redesign subproject. It
> pairs with the self-contained prototype at [`./prototype/delivery-management.html`](./prototype/delivery-management.html)
> (the pixel truth) and is governed by the design system in
> [`docs/design/`](../../../design/README.md) (the system rules).
>
> **Three-source rule.** This document **references** the design system for system-wide
> rules (tokens, components, motion, states, copy voice), **describes** what is specific
> to Delivery Management, and **cites the prototype** for the exact pixel. When this FDD
> and the design system disagree on a system-wide rule, `docs/design/` wins. When this
> FDD and the prototype disagree on a Delivery-specific visual, the prototype wins until
> this FDD is corrected in the same change.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in
> `src/i18n/locales/en/deliveries.json`.

---

## 0. Arrivals: shorter capture, correction and undo (2026-12-24)

As built since 2026-12-24 ([FRD-08](frd-08-delivery-management.md#arrivals-shorter-capture-correction-and-undo-2026-12-24)). Where the sections below show cost and dispatch fields in "Ya me llegó", product checkboxes there, or reopening a received delivery, this section wins.

**Ya me llegó.** Title, the simple list "Lo que llegó" with ×quantity (only the list scrolls), "¿Cuándo llegó?", and only when something is owed the checkbox **Ya pagué el saldo pendiente** with "Se registrará un pago total de {amount}, con fecha {date}." and **Cambiar fecha**; unchecked: "La llegada quedará sin pago registrado. Puedes registrarlo después." Single primary **Anotar llegada** / **Anotar llegada de N productos**.

**Received delivery.** Actions card: **Corregir llegada** primary and **Deshacer llegada** with the helper "Si no llegó, deshazla: los productos vuelven a Pedidos y se quita el pago anotado con ella." On phones the sticky bar carries Deshacer (tonal) and Corregir llegada (primary).

**Correction form.** Title "Corregir llegada", date "Fecha de llegada", exchange rate only with a cost. Each removed product says "Al guardar vuelve a Pedidos como pendiente", adding "y se quita su pago de {amount}" when it has one.

**Undo.** Waits for the server, returns to the list and shows "Llegada deshecha. {amount} vuelven a tu deuda y los productos, a Pedidos." with **Deshacer**. The undone delivery's hero reads "Llegada deshecha".

**List.** Cost and dispatch date are shown only when known; the table heads the date column "Llegó". It opens on every delivery except the cancelled ones, with no status chip, and a search keeps the chosen status.

**Products of a delivery.** One flat list, in the detail and in the correction form: name, state, "Compra {date}" and ×quantity. There is no "DESDE" group and no "Productos origen" row.

## 1. Overview & screens covered

Delivery Management is the store-scoped workspace where a collector consolidates eligible
order products into one `entrega` (delivery), tracks its lifecycle, and resolves delivered
products back into the order domain. It is the third collector workspace and is designed as
a **sibling of the Orders workspace** (FRD-05): same shell, same list/detail/form
grammar, same action hierarchy. A returning user should recognize Deliveries as "the same
app, a different noun" — this parity is the primary design constraint, not a nice-to-have.

The one deliberate divergence from Orders: **the protagonist datum is the arrival window,
not a money amount.** A delivery is a thing the collector is _waiting on_, so the hero
leads with "when does it land", and cost is demoted to a caption.

### Screens in this FDD

| #   | Screen                         | Route                                    | Prototype anchor                     |
| --- | ------------------------------ | ---------------------------------------- | ------------------------------------ |
| 1   | Deliveries list (default)      | `/{locale}/deliveries?status=all`        | `#deliveries`                        |
| 2   | List · empty (initial)         | `/{locale}/deliveries`                   | `#s9-deliveries-list-empty`          |
| 3   | List · empty (filtered)        | `/{locale}/deliveries?…`                 | `#s9-deliveries-list-empty-filtered` |
| 4   | List · loading                 | `/{locale}/deliveries`                   | `#s9-deliveries-list-loading`        |
| 5   | Delivery detail · `IN_TRANSIT` | `/{locale}/deliveries/[id]`              | `#s9-delivery-detail`                |
| 6   | Delivery detail · `DELIVERED`  | `/{locale}/deliveries/[id]`              | `#s9-delivery-detail-delivered`      |
| 7   | Delivery detail · `CANCELLED`  | `/{locale}/deliveries/[id]`              | `#s9-delivery-detail-cancelled`      |
| 11  | Edit delivery                  | `/{locale}/deliveries/[id]/edit`         | `#s9-delivery-edit`                  |
| 12  | Modal · mark delivered         | (detail overlay)                         | `#s9-delivery-mark-delivered-modal`  |
| 13  | Modal · cancel delivery        | (detail overlay)                         | `#s9-delivery-cancel-modal`          |
| 14  | Modal · delete delivery        | (detail overlay)                         | `#s9-delivery-delete-modal`          |
| 15  | Mobile · list                  | `/{locale}/deliveries`                   | `#s9-deliveries-list-mobile`         |
| 16  | Mobile · detail                | `/{locale}/deliveries/[id]`              | `#s9-delivery-detail-mobile`         |
| 18  | Mobile · mark-delivered sheet  | (detail overlay)                         | `#s9-mark-delivered-sheet-mobile`    |
| 19  | Mobile · more-actions sheet    | (detail overlay)                         | `#s9-delivery-actions-sheet-mobile`  |

Requirements traced throughout: `FR-08-01 … FR-08-34`, `BR-08-01 … BR-08-07`,
`AC-08-01 … AC-08-05` (see [`frd-08-delivery-management.md`](./frd-08-delivery-management.md)).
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
orders-toolbar          search · FilterTriggerButton · sort select
orders-filter-chips     removable chips for active filters (En camino by default)
card (tabular list)     header row + expandable rows + pagination
```

The list reuses the Orders tabular pattern verbatim. **Desktop columns** (left→right):
`[StoreAvatar s32] · Entrega / Tienda · Productos · Estado · Costo · Llegada est. · [expand chevron]`.

- **Entrega / Tienda**: store name in `font-weight 600`, then `DLV-YYYYMMDD-NN · enviada {fecha}`
  in `MonoCode` + secondary text.
- **Llegada est.**: compact range — `IN_TRANSIT` shows `"llega 15–22 may"` /
  `"esperada 25–30 abr"`; `DELIVERED` shows `"Recibida {fecha}"` (FR-08-31); `CANCELLED`
  shows `"—"`.
- **Terminal-state dimming**: `DELIVERED` rows at `opacity: 0.75`, `CANCELLED` at `0.6` —
  parity with `COMPLETED` orders. (See prototype rows 4 and 5.)

Each row is `data-expandable`; the chevron expands an inline **flat** product list (no
source-order grouping at list level — FR-08-32) ending in an `"Abrir detalle →"` link. The
default selects **En camino** in the drawer and shows its removable chip. Removing that chip or clearing the filters opens `?status=all`. A first search from the default view searches all statuses. The trigger badge shows the number of applied chips, while the drawer’s Apply count previews the chips its selections will produce. The search query stays in the search field and is excluded from both counts. Clearing filters preserves page size. The default sort is **Newest first** (FR-08-30). In-transit deliveries appear first by newest shipping date, then delivered deliveries by newest arrival date, then cancelled deliveries. The expected-arrival sort keeps missing estimates last because it prioritizes deliveries with a known arrival window. Oldest and store sorts use shipping date and store name respectively.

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
  main         hero (top-accent) → Productos subcard (cool, expanded)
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
3. **Protagonist block** (the divergence from Orders): label `"Llegada estimada"` →
   large range in `detail-hero-amount` → sub `"enviada el {fecha}"` → a temporal
   `progress` bar of the window → a muted caption carrying cost (`¥3.800 (≈ $24,70 USD)`
   when FX applies). When the delivery reads as pending FX reconciliation (derived per
   `FR-08-10a`: the stored rate does not convert into the current base currency) the converted
   amount is **suppressed** — the caption reads `"… · conversión pendiente"` and a
   `tone-warning` `"Tipo de cambio pendiente"` chip sits beside the status chip in the head —
   so a stale rate is never shown as a value. Resolved by editing the delivery, which saves the
   rate together with the base it converts into (the reconciliation path; mirrors the order FX chip).

**The temporal bar is the shared `ProgressBar` (2026-08-10, declared deviation).** It was a
hand-rolled track until the store-payment work made it the fourth such meter in the app; it now
renders `src/components/core/ProgressBar.tsx` per
[interface-patterns.md § 15](../../../design/interface-patterns.md). Two visible consequences,
recorded rather than left to be rediscovered as a regression: the fill moves with `scaleX` and is
**square-edged** (the track clips the rounded ends), so the right end of a partial bar is no longer
rounded; and the track tone moves from `color-mix(in oklab, var(--text-primary) 8%)` to the
system's `color-mix(in oklch, var(--text-primary) 10%)`. Both are the system rule, and avoiding a
fourth hand-rolled meter is why the migration happened.

**Per-state hero** (prototype anchors in parentheses):

| State                                         | Hero treatment                                                                                                                                                            |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `IN_TRANSIT` (`#s9-delivery-detail`)          | ETA window + progress + `"quedan N días…"`                                                                                                                                |
| `DELIVERED` (`#s9-delivery-detail-delivered`) | `"ENTREGA RECIBIDA"` uppercase in `--success` with `check-circle`, sub `"el {receivedDate} · enviada el {fecha}"` — parity with the uppercase paid-in-full hero of orders |
| `CANCELLED` (`#s9-delivery-detail-cancelled`) | `"ENTREGA CANCELADA"` uppercase in `--text-muted`; head at `opacity 0.8`; neutral `border-top` (no top-accent); note `"Los N productos volvieron a Listo en tienda…"`     |

**Productos subcard** (`subcard.is-open.s8-card-cool`, expanded by default): products are
grouped **by source order** (FR-08-18) — a mono uppercase label `"DESDE ORD-… · {fecha}"`
where `ORD-…` links to the order detail — then `item-row`s, each with an item-type icon, the
product name, an item-state chip (`s7-istate`: `En camino` / `Entregado` / `Listo en tienda`),
and read-only qty. Source-order grouping here is _traceability context_, not the primary
hierarchy: the collector reads one delivery first, then the origin of its products.

### 2.3 Edit (`#s9-delivery-edit`)

The edit route presents stacked, always-visible section cards with "Guardar cambios"
and "Descartar cambios". The store is read-only. The helper explains that product membership depends on the store and directs collectors to Orders or By store for products arriving from another store. In the product selector, removing an
item uses a warning tint with the hint "Al guardar vuelve a Listo en tienda". The aside
shows Resumen, and the save shortcut is `⌘/Ctrl + Enter`.

Edit is available while `IN_TRANSIT` (FR-08-24). Reopen a received or cancelled delivery
from its detail page before editing. The formal create wizard was retired on 2026-12-11.
Record receipts from Orders with "Ya me llegó", including the "Por tienda" view, or use
the dashboard's arrival action.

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
- Eyebrow chips and source-order labels use uppercase + wide tracking per the system.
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
| `MonoCode`                             | core   | `DLV-…` and `ORD-…` identifiers                                                                                                                                                 |
| `StatusChip`                           | core   | Delivery + item status, per [ADR 0002](../../../design/decisions/0002-status-chip-mapping.md)                                                                                   |
| `Button`                               | core   | primary / ghost / destructive-ghost hierarchy                                                                                                                                   |
| `CodeCopyButton`                       | core   | copy the `DLV-…` in the hero                                                                                                                                                    |
| `ViewTransitionLink`                   | core   | list row → detail (`view-transition-name: dlv-{humanId}`)                                                                                                                       |
| `FilterTriggerButton` + `FilterDrawer` | module | list filtering (FR-08-28/29)                                                                                                                                                    |
| `AppliedFilterChip`                    | core   | removable active-filter chips                                                                                                                                                   |
| `ListPagination` / `PerPageSelect`     | module | desktop summary + page-size select + numbered nav / mobile summary + "Cargar más" ([ADR 0018](../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md)) |
| `StoreCombobox`                        | module | standalone store selection (eligible stores only)                                                                                                                               |
| `Checkbox`                             | core   | binary per-product selection (atomic unit, no qty selector — FR-08-04a)                                                                                                         |
| `DateInput` / `DateRangePickerInput`   | core   | shipping date / estimated arrival range                                                                                                                                         |
| `Select`                               | core   | sort, currency                                                                                                                                                                  |
| `CollapsibleSubcard`                   | module | Productos subcard, eligible-product groups                                                                                                                                      |
| `AsideSummary` / `DetailSidebar`       | module | Resumen / Acciones / Nota rail                                                                                                                                                  |
| `PrivateNoteCard`                      | module | inline-editable private note                                                                                                                                                    |
| `Modal` (`ModalDialog` / `ModalSheet`) | module | mark-delivered / cancel / delete overlays — [ADR 0008](../../../design/decisions/0008-modal-enhancement.md)                                                                     |
| `MobilePicker`                         | module | mobile date/currency pickers                                                                                                                                                    |
| `EmptyState`                           | module | initial empty, filtered empty, no-eligible-products                                                                                                                             |
| `Skeleton`                             | core   | list loading                                                                                                                                                                    |

New data needs (Phase B, not design): a `getDeliveriesForList` query and `markDelivered` /
`reopen` / `cancel` / `delete` / `updateNote` mutations. These are implementation contracts,
not design surfaces.

**Quick arrival, and its store-scoped variant (`FR-08-36` / `FR-08-38`).** `QuickArrivalModal`
(`src/components/modules/QuickArrival/`) writes a delivery this FRD owns, but every one of its
launchers lives on another surface, so its design record sits with them: the per-order launchers in
`fdd-05-order-payment-shipment.md` and `fdd-06-dashboard.md`, and the store-scoped selection that
opens it in the 2026-08-13 amendment of `fdd-05`. One modal, and only three things change when the
scope is a store rather than an order:

1. **The subtitle is composed by the caller**, because the scope differs: "PED-001 · AmiAmi" from an
   order, "AmiAmi · 3 productos de 2 pedidos" from a store selection.
2. **The list groups by source order** (`role="group"` + `aria-labelledby` on a "Pedido {code}"
   heading, never a per-checkbox `aria-label` — the product name has to stay the checkbox's visible
   label, so the order code can only reach assistive tech as context around it) and adds a plain
   notice that **a single delivery** will hold all of them (`BR-08-12`). A delivery spanning orders
   is a shape the collector has seen once in 530.
3. **The count and the list never collapse to the single-product sentence** (`alwaysListItems`).
   That sentence is right when the modal preselected a whole order by itself; it is wrong when the
   collector picked the rows by hand.

Everything else is inherited unchanged: today's default arrival date and no future dates, the
collapsed shipping section stating on screen that cost 0 and `deliveryDate = receivedDate` will be
written (`BR-08-10`, `FR-08-37`), the uncheck-to-exclude picker, and Optimistic Confirmation on
submit.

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

| State        | Primary                                   | Rest                                                                                         |
| ------------ | ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `IN_TRANSIT` | **Marcar como llegada** (`package-check`) | Editar (ghost) · Cancelar (ghost) · Eliminar (destructive-ghost)                             |
| `DELIVERED`  | **Reabrir entrega** (`rotate-ccw`)        | Editar + Eliminar **disabled** with helper `"Reabre la entrega para editarla o eliminarla."` |
| `CANCELLED`  | **Reabrir entrega**                       | Eliminar (enabled) + helper `"Al reabrir, los productos vuelven a En camino."`               |

**Mark delivered** opens a modal (§5.4). **Reopen carries no modal** (non-destructive,
decision S9-D3): it runs directly with a neutral-undo toast (ADR 0001 D4).

### 5.4 Modals (adaptive — desktop dialog / mobile `ModalSheet`, ADR 0008)

- **Marcar como llegada** (`#s9-delivery-mark-delivered-modal`, `tone-success`,
  `package-check`): a required **Fecha de recepción** (date, ≤ today, default today) + a
  success info box `"Los N productos pasarán a Entregado y los pedidos origen se
actualizarán…"`; footer `Cancelar` ghost + `--success` CTA `"Marcar como llegada"` (FR-08-22).
- **Cancelar entrega** (`#s9-delivery-cancel-modal`, `tone-warning`, `ban`): explains the
  record is kept, products return to **Listo en tienda**, reversible via reopen; footer
  `Volver` + `--warning` CTA `"Cancelar entrega"`.
- **Eliminar entrega** (`#s9-delivery-delete-modal`, `tone-destructive`, `trash-2`):
  irreversible; products return to Listo en tienda; **source orders untouched**; a
  type-to-confirm input (`"Escribe eliminar para confirmar"`) gates the CTA. Only invokable
  in `IN_TRANSIT` / `CANCELLED` (BR-08-07).

### 5.5 Optimistic behavior & motion

All mutations are **optimistic** — see
[optimistic-client-updates.mdc] policy and [motion.md](../../../design/motion.md):

- Modal/sheet flows close **synchronously** on submit (Optimistic Confirmation); the
  hero/chips update locally; on failure they revert with a toast (the parent coordinator owns
  rollback).
- List row → detail uses **View Transitions** keyed `dlv-{humanId}` (the row's
  `view-transition-name` matches the detail hero).
- Hover/press, reduced-motion, and the transform/opacity rule are all system-level and
  inherited unchanged.

> Note: the prototype approximates View Transitions with a CSS fade+slide and runs the
> mascot walk continuously; the canonical View Transitions API and the mascot cooldown are
> implementation concerns, not design changes.

---

## 6. Copy & voice

Voice is constant and tone is per-surface — see [ux-copy.md](../../../design/ux-copy.md)
and the workshop voice library. FRD-08 keeps the canonical glossary (`entrega ↔ delivery`,
`pedido ↔ order`, `tienda ↔ store`) — see [glossary.md](../../glossary.md). Strings
live in `src/i18n/locales/{es,en}/deliveries.json`.

Key strings (es), by surface and tone:

| Surface                  | Tone                   | String                                                                                                                         |
| ------------------------ | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| List heading meta        | neutral, factual       | `"3 en camino · 24 recibidas"`                                                                                                 |
| List search placeholder  | helpful                | `"Código o producto (DLV-20260508-01, NGE OST…)"`                                                                              |
| Hero eyebrow             | warm-possessive        | `"Tu entrega · N productos"`                                                                                                   |
| Delivered hero           | celebratory-restrained | `"ENTREGA RECIBIDA"`                                                                                                           |
| Cancelled hero note      | reassuring             | `"Los N productos volvieron a Listo en tienda y quedaron disponibles para otra entrega."`                                      |
| Private note placeholder | inviting               | `"Escribe una nota o recordatorio para esta entrega…"`                                                                         |
| Private note helper      | concrete               | `"Número de tracking, instrucciones del courier o el contexto para retomarla después."`                                        |
| Mark-delivered info      | confidence-building    | `"Los N productos pasarán a Entregado y los pedidos origen se actualizarán. Podrás reabrir la entrega si algo no llegó bien."` |
| Empty (initial)          | encouraging            | `"Sin entregas todavía"`                                                                                                       |
| Empty (filtered)         | neutral                | `"Sin resultados con estos filtros"`                                                                                           |
| No eligible              | explanatory            | `"Sin productos elegibles"`                                                                                                    |
| Edit, immutable store    | explanatory            | `"La tienda no se puede cambiar: los productos de la entrega dependen de ella…"`                                               |
| Submit shortcut          | quiet                  | `"o presiona ⌘ Enter"`                                                                                                         |

Tone rule for this FRD: **confirmations and errors carry no mascot** (decálogo #6); the
panda appears only in the celebratory/empty register.

---

## 7. Responsive

Mobile-first; desktop is extra room (decálogo #10). Breakpoint behavior is the system's —
see [interface-patterns.md → Responsive](../../../design/interface-patterns.md). FRD-08
specifics:

- **List → cards** (`#s9-deliveries-list-mobile`): the tabular rows collapse into vertical
  `s7-mob-card`s (StoreAvatar s40, store title, `DLV-… · enviada {fecha}`, status chip, meta
  `"N productos · llega X–Y"` + cost). The action row is search + icon-only
  `FilterTriggerButton` (with count badge when filters apply); chips stay removable; footer is a
  results summary + `"Cargar más"` — the shared `ListPagination` mobile layout, no numbered
  pages or per-page selector on mobile ([ADR 0018](../../../design/decisions/0018-list-pagination-page-size-and-desktop-summary.md)).
- **Detail → stacked** (`#s9-delivery-detail-mobile`): hero → grouped products → Resumen →
  Nota, with a **sticky single-primary action bar** (`[⋯] [Editar accent] [Marcar llegada
primary]`); `⋯` opens the more-actions sheet (`#s9-delivery-actions-sheet-mobile`). The
  bar background uses `color-mix(in oklab, …)` + blur — **`oklab`, not `oklch`** (lesson
  L074); the main column gets bottom padding so the bar never occludes content.
- **Modals → sheets**: mark-delivered (`#s9-mark-delivered-sheet-mobile`) and more-actions
  (`#s9-delivery-actions-sheet-mobile`) render as `ModalSheet` (vaul) on mobile.

Known issue inherited from the order list: the mobile action row can overflow the viewport
by a few pixels at 390px (tracked in the FRD).

---

## 8. Accessibility (FRD-08 specifics)

Baseline is WCAG 2.2 AA in both themes (decálogo #8). System-wide a11y rules live in
[interface-patterns.md → Accessibility](../../../design/interface-patterns.md). What
matters specifically here:

- **Status never by color alone**: every delivery/item chip is icon + label
  ([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).
- **Expandable rows**: `aria-expanded` on the chevron; expansion is keyboard-operable.
- **Disabled actions explain themselves**: in `DELIVERED`, Editar/Eliminar are not opacity-only
  — a textual helper states _why_ they're disabled (reopen first).
- **Modals**: `role="dialog"` / `alertdialog` + `aria-modal` + `aria-labelledby`; the
  type-to-confirm delete input is a real labelled field.
- **Copy button**: the hero `DLV-…` copy control has an `aria-label` (`"Copiar código de
entrega"`).
- **Product selection** in the editor: each `Checkbox` is keyboard-operable (Space); eligible
  groups expose `aria-expanded`; inline validation is announceable (`role="alert"`).
- **Sticky mobile bar**: does not trap focus and does not cover content (padding-bottom on
  the scroll container).
- **Forms**: every field labelled; the required asterisk has accessible text.

---

## 9. Sources & provenance

- **Pixel truth**: [`./prototype/delivery-management.html`](./prototype/delivery-management.html)
  (self-contained; opens standalone in light + dark; default palette Velvet). Verified S15.
- **System rules**: [`docs/design/`](../../../design/README.md) — visual-foundations,
  tokens-css, interface-patterns, components, motion, states, ux-copy, and ADRs
  0001/0002/0003/0006/0007/0008/0011/0013.
- **Functional contract**: [`frd-08-delivery-management.md`](./frd-08-delivery-management.md)
  and its blueprint/work-orders.
- **Workshop raw material (historical)**: distilled from the redesign subproject; see git history. This FDD + the prototype are the
  durable record.
