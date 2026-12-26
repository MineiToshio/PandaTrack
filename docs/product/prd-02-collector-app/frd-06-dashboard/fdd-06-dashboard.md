---
id: FDD-06
type: FDD
slug: dashboard
title: Dashboard — Feature Design Document
status: ACTIVE
parent: FRD-06
last_updated: 2026-12-25
prototype: ./prototype/dashboard.html
design_system: ../../../design/README.md
demo_anchors:
  - "#dashboard"
  - "#d6-dashboard-empty"
  - "#d6-dashboard-over-budget"
  - "#d6-dashboard-no-budget"
  - "#d6-dashboard-loading"
  - "#d6-dashboard-mobile"
---

# FDD-06 · Dashboard — Feature Design Document

> **Name and shell, 2026-12-25.** The screen is labelled **Resumen** (`es`) / **Summary** (`en`) and is no longer where the app opens: Pedidos is ([ADR 0049](../../../design/decisions/0049-orders-home-and-figures-match-their-list.md)). Around it sits the current shell ([FDD-03](../frd-03-collector-app-shell/fdd-03-collector-app-shell.md)): the sidebar reads Pedidos, Resumen, Entregas, Tiendas, Progreso, Ajustes; below `1024px` the bottom bar replaces it. The add-purchase button sits in the page header from `1024px` and floats above the bottom bar below it, and opens the single add form. The prototype uses invented identities and data.

> Current behavior, 2026-12-12. Dashboard activity links open the product list with the matching scope. Cash diagnostics open Cancelled or Received with a balance. Product names replace order references.
>
> **Payment figures.** Confirmed product payments reduce the relevant open obligation or received-balance diagnostic. The dashboard link still opens Orders with the received and balance filters. From that group, the collector can open [Pagar productos](../frd-05-order-payment-shipment/fdd-05-order-payment-shipment.md#pagar-productos), which includes received balances. Unassigned money does not move either dashboard figure until it is applied to a product. See [FRD-06 · FR-06-29](frd-06-dashboard.md#functional-requirements).

> **What this document is.** The FDD is "the prototype in words": the durable, text
> form of the visual and interaction design for FRD-06, so the feature's design is
> reconstructible without depending on the redesign subproject. It pairs with the
> self-contained prototype at [`./prototype/dashboard.html`](./prototype/dashboard.html)
> (the pixel truth) and is governed by the design system in
> [`docs/design/`](../../../design/README.md) (the system rules).
>
> **Three-source rule.** This document **references** the design system for system-wide
> rules (tokens, components, motion, states, copy voice), **describes** what is specific
> to the Dashboard, and **cites the prototype** for the exact pixel. When this FDD and the
> design system disagree on a system-wide rule, `docs/design/` wins. When this FDD and the
> prototype disagree on a Dashboard-specific visual, the prototype wins until this FDD is
> corrected in the same change.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in
> `src/i18n/locales/en/dashboard.json`.

---

## 1. Overview & screens covered

The Dashboard, labelled **"Resumen"**, is the collector's private summary screen, reached from the
navigation (`FR-06-01`). Its job
is to turn scattered order, payment, and delivery data into the few money and collection
decisions a collector actually makes, **all in the user's base currency** (`FR-06-14`). It
is **read-only** (`FR-06-15`): it aggregates existing domain data and every actionable
element is a navigation link into the surface that owns the mutation (orders, deliveries,
stores, settings). There are no Dashboard-local mutations, no forms, no wizards, no modals.

The Dashboard is **not a sibling list/detail workspace** like Orders (FRD-05) or Deliveries
(FRD-08). It is a single scrollable **read-only overview** built from the same shell and the
same card grammar (Chip-Eyebrow + Top-Accent surfaces, status chips, `num` tabular figures),
laid out as a responsive **12-column grid of stacked zones**. The primary design constraint
is _glance-ability_: the protagonist number of each zone leads, supporting detail is demoted,
and color status is always paired with an icon/label cue.

Reading order, top to bottom (the DOM order, which is also the stacking order below `1024px`), and
its functional-group mapping:

1. **KPI overview strip** — a low-weight roll-up of `FR-06-11` totals (base currency, `FR-06-14`)
2. **Caja y obligaciones** — `FR-06-02 … FR-06-05`, `FR-06-19`, `FR-06-13`
3. **Puntualidad de llegadas** — `FR-06-17`
4. **Presupuesto** — `FR-06-06`
5. **Tu rango** (only while progression is on) — `FR-12-35`, `FR-12-38`
6. **Tendencias** (four range-scoped line charts) — `FR-06-07`, `FR-06-08`, `FR-06-09`, `FR-06-21`, `FR-06-24`, `FR-06-12`, `FR-06-25`
7. **Movimiento de productos** (recent / upcoming / overdue tabs) — `FR-06-10`
8. **Próximos pagos** — `FR-06-18` (`FR-06-04`, `FR-06-07`)
9. **Colección** — `FR-06-11`, `FR-06-20`

The **empty / first-run** state (`FR-06-22`) is a full screen of its own.

### Screens in this FDD

| #   | Screen                        | Route                 | Prototype anchor            |
| --- | ----------------------------- | --------------------- | --------------------------- |
| 1   | Dashboard (default)           | `/{locale}/dashboard` | `#dashboard`                |
| 2   | Dashboard · empty / first-run | `/{locale}/dashboard` | `#d6-dashboard-empty`       |
| 3   | Dashboard · over-budget       | `/{locale}/dashboard` | `#d6-dashboard-over-budget` |
| 4   | Dashboard · no-budget         | `/{locale}/dashboard` | `#d6-dashboard-no-budget`   |
| 5   | Dashboard · loading           | `/{locale}/dashboard` | `#d6-dashboard-loading`     |
| 6   | Dashboard · mobile            | `/{locale}/dashboard` | `#d6-dashboard-mobile`      |

Requirements traced throughout: `FR-06-01 … FR-06-25`, `BR-06-01 … BR-06-11`,
`AC-06-01 … AC-06-09` (see [`frd-06-dashboard.md`](./frd-06-dashboard.md)).
Status-chip mapping is governed by [ADR 0002](../../../design/decisions/0002-status-chip-mapping.md);
the tinted icon-tile treatment by [ADR 0005](../../../design/decisions/0005-dashboard-microstat-icon-tile.md);
the icon+label status contract by [ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md).

---

## 2. Layout & structure per screen

All product screens live inside the collector **App Shell** (PUSH `Sidebar` + `Header`
topbar + content column) — see [interface-patterns.md → Layout & app shell](../../../design/interface-patterns.md).
The shell is system chrome and is **not** redefined here; only the content column is
Dashboard-specific. The active sidebar and bottom-bar item is **Resumen** (`layout-dashboard`).

### 2.1 Dashboard (`#dashboard`)

Vertical rhythm, top to bottom:

```
app-topbar (sticky)     título "Resumen"
page-heading            <h1>Hola, Alex</h1> + meta "jueves 18 jun · todo en S/ (soles)"
dash-grid               12-col grid on desktop (≥1024px), single column below
```

The greeting heading is a Dashboard-specific affordance (not used by the list workspaces):
it opens the page warmly and carries the **base-currency reminder** in its meta
(`FR-06-14`). The body is `.dash-grid` — a single column below `1024px`, `repeat(12, 1fr)`
with a `20px` gap above it, capped by the shell content width. Zone spans, desktop-side:

```
KPI overview strip        dash-span-12   (kpi-strip · 4 tinted tiles)
ZONA 1 Caja y oblig.      dash-span-8    (s8-card-accent · top-accent · row-stretch)
ZONA 2b Puntualidad       dash-span-4    (top-success · row-stretch · adaptive donut)
ZONA 2 Presupuesto        dash-span-6    (s8-card-cool · top-cool · row-stretch; span-12 when Tu rango is off)
ZONA 2c Tu rango          dash-span-6    (top-accent · row-stretch · only while progression is on)
ZONA 3 Tendencias         dash-span-12   (top-warm · scoped range picker + 4 line charts, 2 per row)
ZONA 4b Movimiento        dash-span-6    (top-info · tabbed activity)
ZONA 4c Próximos pagos    dash-span-6    (top-warning · itemized payments)
ZONA 5 Colección          dash-span-12   (s8-card-warm · top-warm)
```

The top-accent / colored-edge variants give each zone a section identity without inventing new
chrome: cash leads with the **accent** edge (the primary decision), budget is **cool** (a calm
gauge), punctuality is **success**, trends and collection are **warm**, activity is **info**,
and upcoming payments is **warning**. Colored edges are the system's `top-*` hairline, not
filled backgrounds, so the surfaces stay quiet.

### 2.2 Zone anatomy

**KPI overview strip** (`dash-span-12`, `.kpi-strip`). A row of **four real cards** — each on
`--surface-elevated` with a hairline border, a **3px colored top edge**, and a **tinted lucide
icon tile** (`14%`-mix background in its accent). The four accents are in a **fixed order**
(`accent → cool → warm → success`), one metric each: **Pedidos** (`package`, `38`),
**Productos** (`boxes`, `112`), **Valor de productos** (`wallet`, `S/ 18,400`), **Tiendas donde
compraste** (`store`, `9`). This is a low-weight glance summary of `FR-06-11` totals; "Valor de productos" (`Order.totalCost`,
paid + still owed — the word "comprometido" is avoided as confusing) is labeled distinctly so it is
never read as disbursed spend, and carries an always-available tooltip explaining it. The
partial/complete state is shown by the icon only (info-toned; warning-toned naming the excluded
count when FX-unreconciled orders are dropped), never by changing the label — no separate caption
(`BR-06-05`). Money uses thousand separators. Tinted-icon treatment per [ADR 0005](../../../design/decisions/0005-dashboard-microstat-icon-tile.md).

**ZONA 1 · Caja y obligaciones** (`s8-card-accent top-accent`, span-8, stretched to the row).
Eyebrow `wallet · "Caja y obligaciones"`, title `"Lo que tienes que tener listo"`, a
`"Ver pedidos →"` link. Body, stacked:

- **A pagar este mes** — the protagonist `kpi-amount` (`S/ 1.840,00`) with a `kpi-sub` naming
  the folded-in overdue portion: `"Incluye S/ 520,00 ya atrasados de productos cuya llegada
estimada ya pasó."` (`FR-06-02`, `BR-06-01`).
- **Próximos meses** — a **framed mini bar chart** (`.mini-chart`): a bordered surface with a
  baseline axis and faint gridlines, three month columns (`jul … sept`), each a `.mini-bar` whose
  height encodes the outstanding total, with the amount + month label below (`FR-06-03`,
  `BR-06-02`). The whole chart is a single `role="img"` with an aria-label enumerating the three
  values.
- **Pagado vs pendiente** — a segmented `.paidbar`: `seg-paid` in `--success` and `seg-pending`
  in a warning-tone mix (`color-mix(--warning 82%, --text-primary)`). The `.paidbar-label`
  states the committed total (`Comprometido S/ 18.400 en toda la colección`) and the
  `.paidbar-ends` legend splits it into **Pagado S/ 13.790** and **Pendiente S/ 4.610**. Committed value equals paid plus pending, including received products (`FR-06-19`).
- **Deuda sin fecha** — a `kpi-sub` informative note: `"Además, S/ 760,00 en productos sin fecha
de llegada estimada, informativo y fuera de los totales por mes."` (`FR-06-05`, `BR-06-02`).
- The **FX partial-totals warning** (`.fx-warning`) closes the zone when any order is FX-pending
  (`FR-06-13`, see §5.3).

**Top block: two rows of paired cards** (revised 2026-12-19). Below the KPI strip the top block is
**two grid rows whose cards share the row's height** (each cell is `self-stretch`, every card is
`h-full`), never a tall stack beside a short card:

- **Row 1:** `ZONA 1 · Caja` (span-8) beside `ZONA 2b · Puntualidad` (span-4).
- **Row 2:** `ZONA 2 · Presupuesto` (span-6) beside `ZONA 2c · Tu rango` (span-6). While
  `"Ocultar mi progresión"` is on, Tu rango is not rendered and Presupuesto takes the whole row
  (span-12) instead of leaving a half-empty one.

**Why rows, not a right-hand stack.** The shipped layout first stacked Presupuesto, Puntualidad and
Tu rango in one span-4 column beside Caja. That column's height is the **sum** of three data-driven
cards (~620px with the progression widget), while Caja's is ~300 to ~520px depending on footnotes,
the mini chart and the FX warning, so the page showed a hole of up to ~530px under Caja. No
amount of tuning can make a sum of three variable heights match a fourth. Pairing cards per row
makes each row exactly as tall as its taller card, and the pairs are chosen so the shorter card
can absorb the difference:

- **Caja + Puntualidad**: the punctuality donut is the row's flexible element (adaptive-donut rule
  below), so the card grows or shrinks with Caja instead of leaving dead space beside it.
- **Presupuesto + Tu rango**: both show a bar of progress toward a target, read top-aligned so the
  two bars sit on roughly the same line. The targets differ: the budget meter measures the current
  budget cycle, while the rank bar measures **accumulated** points (all time) against the next
  rank's threshold. Both cards end in a **foot pinned to the bottom** (`mt-auto`, a hairline
  divider, then a link), so the dividers and the two links line up across the row. Presupuesto's
  foot carries the cycle's pace (below), which is what fills the space its shorter body used to
  leave empty; measured, the largest internal gap left in the budget card is 53px at 1280 and
  1440px and 76px at 1024px (the rank card wraps more there), always between the legend and the
  foot divider, never under the content.

Hierarchy is unchanged where it matters: Caja is still first, top-left and the widest card. On
viewports below `1024px` every zone stacks in DOM order (see §7).

- **ZONA 2 · Presupuesto** (`s8-card-cool top-cool`). Eyebrow `gauge · "Presupuesto"`, title
  `"Este ciclo"`. The hero pairs consumed with the budget it is measured against, joined by a
  **word, not a slash** (`"S/ 1,290 de S/ 2,000"`): the sol's own symbol is `S/`, so a slash
  separator renders three slashes in one line and reads as a formatting glitch before it reads as a
  ratio. Each amount is `nowrap`, so a long pair breaks between the two rather than stranding a
  symbol at the end of a row. Followed by a `kpi-sub`
  (`"Consumido en el ciclo actual."`) reminding that this is the **budget cycle**; it no longer
  names the reset day, because the foot names the real next reset date. It reads the same disbursed cash-out as the
  Desembolso card (order payments plus non-cancelled shipping cost, `BR-06-04`); only the window
  differs, cycle here versus calendar month there (`BR-06-03`). Then a
  `.budget-meter` whose fill class encodes the band (`is-ok` `< 80%` green / `is-warn`
  `80–100%` amber / `is-over` `> 100%` red), and a `.budget-legend` pairing a status **chip**
  (icon + label, `"65% · vas bien"`) with the remaining amount (`"Quedan S/ 710"`) (`FR-06-06`,
  `BR-06-03`).

  **Foot (added 2026-12-19, `FR-06-06`).** Pinned to the card's bottom with the same divider and
  spacing as Tu rango's foot: two short lines and one link, one idea per line.
  - **Money left, two or more days left:** `"Hasta **S/ 30.76** por día para no pasarte"` (the
    figure in primary ink) over a muted `"Reinicia el 1 ene, en 13 días."`. The pace is the
    remaining budget over the days left, today included, **floored to the smallest amount the base
    currency displays** (a cent in soles, a whole yen in JPY/CLP/KRW, where money is still stored
    ×100), so following the figure shown can never end the cycle over budget.
  - **Cycle about to reset (last day):** `"Hoy es el último día del ciclo"` over `"Mañana vuelves a
empezar con S/ 1,000.00."`. A one-day pace would only repeat `"Quedan"`.
  - **Over budget, or spent exactly:** no pace; `"Reinicia el 1 ene, en 13 días"` over `"Ahí vuelves
a empezar con S/ 1,000.00."`, which answers the only useful question left: when it ends.
  - **Spend still waiting on an FX rate** (`consumedIsPartial`, the card already shows the muted
    partial note): no pace, only `"Reinicia el 1 ene, en 13 días."`. Unconverted spend may already
    have used up what looks left, so a pace would be a promise the data cannot back.
  - **Link:** `"Ajustar presupuesto →"` to settings opened on the **Preferences** tab, where the
    budget lives (`/settings?tab=preferences`; the no-budget CTA uses the same target), with
    `dashboard_adjust_budget_link_clicked` and the band as `state`. It is the counterpart of Tu
    rango's `"Ver el álbum →"`. Like every zone link it is a 44px box on touch, compact from `md`.

  The figures come from the budget block itself (`daysLeftInCycle`, `dailyAllowanceMinor`,
  `cycleEnd`), derived in the aggregation with no extra query. A comparison with the previous cycle
  was considered and left out: it needs a second cycle's aggregation and adds a figure the collector
  cannot act on, while the pace and the reset date both answer "how much can I still spend".

- **ZONA 2b · Puntualidad de llegadas** (`top-success`). Eyebrow `clock · "Puntualidad"`, title
  `"Llegadas dentro de plazo"`, and a trailing info tooltip (`"Cómo medimos esto"`) with
  `methodNote`: `"Medimos la llegada por la fecha en que anotaste que te llegó. Si la entrega tiene otra fecha de envío, cuenta esa: un producto que llegó a tiempo pero se envió tarde cuenta como fuera de plazo."` (`en`: `"We measure arrival by the date you logged it as received. If the delivery has a different shipping date, that one counts: a product that arrived on time but shipped late counts as outside the window."`). A donut splits **in window**
  (`--success`) vs **out of window** (`--warning`); the center reads `78% · En plazo`, followed by a
  one-line legend (`"En plazo 78%"` · `"Fuera de plazo 22%"`). Only when some arrivals cannot be
  judged, a muted note says how many were left out, `unknownNote`: `"{count, plural, one {# llegada sin fecha estimada o sin entrega registrada queda fuera del cálculo} other {# llegadas sin fecha estimada o sin entrega registrada quedan fuera del cálculo}}."` (`en`:
  `"{count, plural, one {# arrival with no estimated date or no recorded delivery is left out of this split} other {# arrivals with no estimated date or no recorded delivery are left out of this split}}."`). With no judged arrivals the card shows a single empty line instead of
  the donut (`FR-06-17`).

> **Adaptive-donut rule (load-bearing, revised 2026-12-19).** The Puntualidad donut is the
> **flexible element** of the first row. From `1024px` up, the donut sits in a `flex:1` slot with a
> `120px` floor and is positioned out of flow inside it (so it can never push the row taller),
> filling the slot as a square up to a `220px` cap and never wider than the card. Because Caja is
> **taller when the FX warning or footnotes show** and **shorter when they do not**, the donut
> **grows or shrinks** to absorb the difference, so Puntualidad always matches Caja's height.
> Measured: Caja at ~520px gives a 220px ring; Caja trimmed to ~330px gives a ~137px ring with
> both cards still ending on the same line. Below `1024px` the ring is a fixed `170px`. The three
> sizes are named constants in `DashboardPunctualityZone.tsx` (`DONUT_FIXED_SIZE_PX`,
> `DONUT_MIN_SIZE_PX`, `DONUT_MAX_SIZE_PX`), not literals in the class list.

**ZONA 2c · `"Tu rango"`** (progression widget, `top-accent`). Eyebrow `trophy · "Tu rango"`, title
= the collector's rank name, trailing a neutral mono chip `"Rango N de 10"`. Body: the rank emblem,
the point total with `"+N este mes"`, the bar toward the next rank and the points still missing;
foot: up to five medal ticks and one link into the album. Anatomy is fixed by
[`fdd-12-collector-progression.md § 2.1`](../frd-12-collector-progression/fdd-12-collector-progression.md);
this section resolves only the slot that FDD left open.

**Slot decision (the amendment FDD-12 § 2.1 asked for, revised 2026-12-19).** The widget is the
**right half of the top block's second row**, beside `Presupuesto`. It never sits beside or above
`ZONA 1 · Caja y obligaciones`, which keeps the page's primary decision on top (decálogo #9, "data
is the hero"), and it takes half a row rather than a full-width span it has not earned. Its foot
(medals and album link) is `mt-auto`, so it reads cleanly at the row's height. The widget
renders with **no animation at all**, matching the calm treatment FDD-12 mandates for the dashboard
instance, and disappears entirely while `"Ocultar mi progresión"` is on (`FR-12-38`), leaving the
block with Presupuesto spanning the whole second row.

**ZONA 3 · Tendencias** (`top-warm`, span-12). A **scoped charts section**. The header
(`.charts-head`) carries the eyebrow `line-chart · "Gráficos"`, the title `"Tendencias"`, a
one-line note that the range applies **only** to these charts, and — pinned to the right — the
**date-range picker** (§5.4). When a preset window was clamped to the collector's first recorded
month (`FR-06-25`), a muted `role="status"` line sits under the header naming that month
(`"Tu historial empieza en {mes}, así que los gráficos parten de ahí."`). Below, a grid of
**four hand-rolled SVG line charts**, in this reading order:

- **Gasto por mes** — single series, filled **area** in `--accent`, a **direct last-point
  label**, and hover crosshair + tooltip (`FR-06-07`, `FR-06-08`, `BR-06-04`). The series is order
  payments **plus** delivery shipping cost, merged into one total per month — delivery cost is
  never plotted as its own series (`BR-06-09`). Card figure: **Desembolsado este mes**.
- **Comprometido por mes** — single series, area in `--accent-cool`, direct last-point label
  (`FR-06-24`). What the collector **took on** each month (`Σ Order.totalCost` by `orderDate`),
  the counterpart of the card beside it, which is what they actually paid out. It sits second so
  the pair reads together. Card figure: **Comprometido en el rango**. It is never a second series
  on the spend plot (`BR-06-05`).
- **Deuda viva** — single series trend, area in `--warning`, direct last-point label: the
  outstanding balance at each month's close (`FR-06-21`).
- **Pedidos hechos vs llegados** — the only two-series plot, with a text legend (`Hechos`
  `--accent` / `Llegados` `--accent-cool`) and hover (`FR-06-09`, `BR-06-06`). "Arrived" means an
  order has at least one item that has **left the `NONE` delivery state** (`AC-06-07`).

> **Chart-rendering contract (load-bearing).** Each chart's `viewBox` is
> `0 0 {measured container width} 220`, measured with a `ResizeObserver`, so **one SVG user unit
> is one CSS pixel** and every declared px size below is real. Axis text is **12px**, the
> design-system floor for chart type. Markers and axis labels **thin themselves** rather than
> overlap: point markers disappear once spacing drops under 14px (only the hovered point keeps
> one, so the crosshair still has a target), and axis labels thin to a 36px minimum spacing while
> always keeping the final month. When the range spans more than one year, the axis prints the
> year at the first tick and wherever the year changes, as a `<tspan>` under the month, and the
> tooltip header carries the year too. The system-level rules behind all of this live in
> [interface-patterns.md § 16](../../../design/interface-patterns.md); this section only records
> that the Dashboard is their first consumer.

The grid is `repeat(auto-fit, minmax(min(100%, 460px), 1fr))` with an `18px` gap: the column
count comes from a **minimum card width**, not from viewport breakpoints, because the content
column also narrows when the app sidebar expands. Given the page's `max-w-6xl` cap this resolves
to **two columns on desktop** (~478px of plot, ~2.18:1) and one column below ~1000px, and never to
three. Four charts is what makes that two-column grid close evenly, see §10.

Beyond the line, each chart card carries four gridlines, an axis-label row, markers per point, an
optional area polygon and last-point label, a hover crosshair, and a floating tooltip; the whole
SVG is one `role="img"` with an aria-label naming the series and its month count.

**ZONA 4b · Movimiento de productos** (`top-info`, span-6). Eyebrow `list · "Movimiento de
pedidos"` (the visible `h2` is visually hidden — the eyebrow is the label). Below the eyebrow, a
`.mini-tabs` switcher (`Últimos` / `Próximas llegadas` / `Atrasados` with a count `badge`) drives
three `.activity-pane`s (`FR-06-10`):

- **Últimos** (up to five by purchase date): `.activity-item` rows — `StoreAvatar s32` + store name
  - `MonoCode` `ORD-…` + amount + date. The FX-pending Surugaya row shows `¥ 9.800` and
    `"12 jun · FX pendiente"` (order currency, not a misleading base figure). Footer link
    `"Ver todos los productos →"`.
- **Próximas llegadas** (next 30 days): up to five rows with an `info` chip `"llega {fecha}"` (`truck`),
  footer `"Ir a entregas →"`.
- **Atrasados** (overdue): up to five rows, with a badge for the full late count. Rows with a `warning` chip `"atrasado Nd"` (`alert-circle`), footer
  `"Revisar atrasados →"`.

**ZONA 4c · Próximos pagos** (`top-warning`, span-6). Eyebrow `alarm-clock · "Próximos pagos"`,
title `"Lo que toca pagar"`. A list of up to five dated open balances (`FR-06-18`): each row is a
`StoreAvatar` · amount (`num`) · a due-date chip. A single left-aligned `"Ver pedidos →"` link
closes the zone — **no divider and no total footer**.

**The chip describes the row's date, not the row's position** (`FR-06-18b`, revised 2026-08-11).
Three states, each true on its own (revised 2026-12-25): `vencido {fecha}` (`warning`,
`alarm-clock`) when the window's last day is past; `vence pronto, {fecha}` (`warning`,
`calendar-clock`) when the window has started or starts within the 30-day lookahead "próximas
llegadas" already uses; `vence {fecha}` (`info`, `calendar`) beyond it. The date is the window's
first day through that day and its last day after that. The earlier rule gave the
`warning` `"vence pronto"` chip to whatever sat at index 0, which is a statement about the sort
order dressed as a statement about time: with the list sorted ascending, the top row is the oldest
window, so the chip read "vence pronto" precisely when the payment was most overdue.

Received products are outside the upcoming payment list and the open debt figures. Their outstanding balances appear under **Pagos que no registraste**, which links to received products with a positive balance.

**ZONA 5 · Colección** (`s8-card-warm top-warm`, span-12). Eyebrow `boxes · "Tu colección"`,
title `"El panorama completo"`, a `"Ver tiendas →"` link (`FR-06-11`, `FR-06-20`). Body:

- **Por estado del pedido** — a slim **stacked status bar** (`.status-bar`: `sg-open` /
  `sg-transit` / `sg-done` / `sg-cancel`) plus a chip legend `Abierto` (accent, `circle-dot`) ·
  `En camino` (info, `truck`) · `Completo` (success, `circle-check`) · `Cancelado` (neutral,
  `ban`), each with its count.
- **coll-row ×2** — four distribution blocks laid out as **two rows of two columns** (`.coll-row`)
  so the bar lists get the full column width. **Row 1 (two donuts):** **Gasto por categoría · dinero** (donut
  with the committed total in its center + legend rows; the center value is **abbreviated** when
  large — `S/ 234.3K`, `S/ 1.2M` — so it always fits the ring, with the full grouped amount on a
  hover `title`) · **Productos por estado de entrega** (a
  second donut, item quantity split by delivery state — `Entregado` `--success` / `En camino`
  `--info` / `Listo en tienda` `--accent-warm` / `Pendiente en tienda` neutral, empty states
  dropped; center shows the product count. Labels are shared with the item-delivery `StatusChip`).
  **Row 2 (two ranked bar lists):** **Productos por categoría · conteo** (count bars, `FR-06-20`) ·
  **Tiendas top** (a ranked `.dist-row` list, `StoreAvatar s24` + amount). In both bar lists the
  name sits in a fixed-width column so every bar starts at the same x and spans the remaining
  width; long names truncate with a native `title` tooltip for the full text.

### Removed store

When moderation removed a store (`FR-06-30`), the rows that name it add one line under the
existing text, with the icons and colors of
[FDD-05 · Removed store](../frd-05-order-payment-shipment/fdd-05-order-payment-shipment.md#removed-store).
Nothing else in the row moves, and a row of any other store is untouched.

| Surface                                              | What it adds                                                                                                  | Why                                                                                                                                                                                     |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Activity rows (three tabs) and upcoming payment rows | **Tienda no disponible** / **Tienda retirada** (`Store unavailable` / `Store removed`) under the product name | Up to five rows can share the store, and beside the amount or the chip a phone would break the sentence into two or three lines in each. The row opens Pedidos, which has the sentence. |
| **Tiendas top**                                      | The full sentence on its own line, aligned with the store name                                                | Each store fills one row, so nothing repeats, and the line has the full width. The row is no longer a link, since the store's page answers not found.                                   |

In **Lo que toca pagar** the line takes the full width of the row, below the name and the date chip
and aligned with the name: the chip leaves the name column of a phone narrower than one of the words.

It is always visible text, never a tooltip, and it wraps instead of truncating. The quick-arrival
window opened from an activity row names the store in its subtitle without the message. The prototype
does not draw this state.

### 2.3 State variants

- **Empty / first-run** (`#d6-dashboard-empty`): see §5.1 and §5.2 — every zone in a calm
  empty/CTA state, no fake data (`FR-06-22`).
- **Over-budget** (`#d6-dashboard-over-budget`): only the budget zone changes — fill goes
  `is-over` (red **plus** a diagonal hatch), chip becomes `destructive` `"122% · pasado"`,
  remainder flips to a destructive `"S/ 430 de más"`, a caption states the hatch marks the
  excess without relying on color, and the foot drops the daily pace for the reset date and the
  restart amount (§2.2). The prototype isolates the budget card plus a stub of the
  Desembolso card for focus; in production the full grid renders with only the budget zone in
  this state.
- **No-budget** (`#d6-dashboard-no-budget`): the budget zone swaps the meter for a `.config-cta`
  block — a `target` icon-tile, an explanatory line, and a primary CTA `"Configurar
presupuesto"` → settings (`FR-06-06`). No meaningless percentage is shown, and no pace or reset
  foot either. The CTA is pinned to the card's bottom (`mt-auto`), where a configured card keeps
  its foot, so beside Tu rango the action lines up with the album link instead of floating.
- **Loading** (`#d6-dashboard-loading`): the content column is `aria-busy="true"` and the grid is
  filled with `Skeleton` shapes mirroring the zone silhouettes (KPI/hero, gauge, bar block, list
  rows). SSR-delivered — no fake client fallback (see [states.md](../../../design/states.md)).
- **Mobile** (`#d6-dashboard-mobile`): see §7.

---

## 3. Visual treatment

The Dashboard introduces **no new tokens, palettes, surfaces, or type ramps.** It consumes the
Velvet system as-is. This section records only how the FRD _applies_ the system; the definitions
live in [visual-foundations.md](../../../design/visual-foundations.md) and
[tokens-css.md](../../../design/tokens-css.md).

### 3.1 Color roles

| Role in this FRD                                | Token / class                                                | Where                                          |
| ----------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------- |
| KPI-tile accents (fixed 4-color order)          | `--accent` / `--accent-cool` / `--accent-warm` / `--success` | KPI strip top edges + icon tiles               |
| Cash zone section identity (primary decision)   | `s8-card-accent` (top-accent)                                | Zona 1                                         |
| Budget zone section identity                    | `s8-card-cool` (`--accent-cool`)                             | Presupuesto                                    |
| Punctuality / trends / collection identity      | `--success` / `--accent-warm`                                | Puntualidad, Tendencias, Colección top edges   |
| Paid segment / on-time / budget OK / spend line | `--success` (paid) / `--accent` (spend)                      | paidbar, punt donut, meter `is-ok`, gasto line |
| Pending / late / budget warn / debt line        | warning-tone (`--warning` mixes)                             | paidbar pending, punt donut late, deuda line   |
| Committed-per-month series                      | `--accent-cool`                                              | comprometido-por-mes line chart                |
| Placed vs arrived series                        | `--accent` / `--accent-cool`                                 | hechos-vs-llegados line chart                  |
| Budget over (> 100%) + FX warning               | `--destructive` / `--warning`                                | meter `is-over` (+ hatch); `.fx-warning`       |
| Upcoming/overdue activity + nearest payment     | `--info` / `--warning`                                       | activity chips, próximos-pagos chips           |
| Collection status distribution                  | accent / info / success / neutral                            | `.status-bar` + legend chips                   |

Chart series draw from these same semantic tokens; there is no `--chart-*` set and no categorical
palette (see [visual-foundations.md → Chart series colors](../../../design/visual-foundations.md)).
Three of the four trend charts are single-series, so their color is section identity rather than an
encoding, and the **same accent recurring in separate cards is deliberate**: `--accent` means
"gasto" in one card and "hechos" in another, and the two are never read against each other. Only
"hechos vs llegados" puts two series in one plot, and it carries a text legend so the pair is
never distinguished by hue alone ([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).

The **Chip-Eyebrow + Top-Accent** pattern is the system's section-identity device — see
[interface-patterns.md](../../../design/interface-patterns.md). Status is **never** carried by
color alone: every percentage/status chip is icon + label, and the over-budget meter adds a
**diagonal hatch** so "over" is distinguishable without color
([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).

### 3.2 Typography

- Zone protagonist figures use the large `kpi-amount` ramp (weight 700, tight tracking) — the
  Dashboard's equivalent of the order/delivery hero amount.
- `kpi-label` is the uppercase, wide-tracked muted caption above each figure.
- Order identifiers `ORD-…` in activity/payment lists render in **JetBrains Mono**
  ([ADR 0007](../../../design/decisions/0007-text-muted-outdoor-code-mono-reassignment.md)).
- All monetary and count values use the `.num` tabular-figures treatment so columns align.
- Eyebrow chips and section kpi-labels use uppercase + wide tracking per the system.

### 3.3 Shape, radius & elevation

Standard system values, no overrides: cards at the standard radius, pills/chips and bars fully
rounded, KPI tiles and the `.mini-chart` on `--surface-elevated` with hairline borders,
border-first elevation (the system is border-led, not shadow-led). Charts are border-free
hand-rolled SVG (line charts) or CSS bars (mini-chart, dist bars, status bar); donuts are SVG
rings; the budget meter is a rounded track filled with a token color.

---

## 4. Components consumed

Everything below already exists in the catalog — see
[components.md](../../../design/components.md). The Dashboard is an **assembly of existing
components**; it must not fork or reinvent any of them.

| Component                               | Tier   | Role in FRD-06                                                                                                                              |
| --------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sidebar`, `Header`                     | module | App shell chrome (PUSH sidebar, lang/theme topbar)                                                                                          |
| (page heading)                          | n/a    | Greeting `<h1>` at the shared hero scale + base-currency meta, rendered inline; the shared `AppPageHero` component was removed as dead code |
| `StatusChip`                            | core   | Budget/status chips, activity chips, status distribution (ADR 0002)                                                                         |
| `StoreAvatar`                           | core   | `s32` in activity/payment rows, `s24` in "tiendas top"                                                                                      |
| `MonoCode`                              | core   | `ORD-…` identifiers in activity/payment lists                                                                                               |
| `Button` (`link` / `primary` / `ghost`) | core   | "Ver pedidos →" links, empty-state CTAs, "Configurar presupuesto"                                                                           |
| `ViewTransitionLink`                    | core   | activity/payment row / zone link → owning surface                                                                                           |
| `StoreTombstoneNotice`                  | module | Line that says moderation removed the store of a row ([Removed store](#removed-store))                                                      |
| `Skeleton`                              | core   | loading-state silhouettes                                                                                                                   |
| `EmptyState`                            | module | empty/first-run zone states, no-budget configure block                                                                                      |

**Dashboard-specific presentational pieces** (candidates for promotion to
[components.md](../../../design/components.md) **if reused elsewhere** — flagged here, not defined
as FDD-local system rules, not yet added to the catalog):

| Piece              | What it is                                                                                                                                                                                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KpiBlock`         | `kpi-label` + `kpi-amount` + optional `kpi-sub` — the zone protagonist                                                                                                                                                                                                                                                                                                    |
| `BudgetMeter`      | rounded track + status-banded fill (`is-ok` / `is-warn` / `is-over` + hatch)                                                                                                                                                                                                                                                                                              |
| `Bar` (mini-chart) | the framed CSS mini bar chart (surface + baseline axis + faint gridlines)                                                                                                                                                                                                                                                                                                 |
| `LineChart`        | hand-rolled SVG line/area chart (`DashboardLineChart`): measured 1:1 `viewBox`, 12px axis type, density-aware markers/labels, multi-year axis, legend, last-point label, hover crosshair/tooltip. Consumes `points: DashboardChartPoint[]` (month label + year) rather than a bare `labels: string[]`, because the axis needs the year to disambiguate a multi-year range |
| `Donut`            | SVG ring chart (fixed-size in collection; **adaptive `is-fluid`** in punctuality)                                                                                                                                                                                                                                                                                         |
| `RangeControl`     | trigger + popover (preset chips + custom from→to calendar) scoped to the trend charts                                                                                                                                                                                                                                                                                     |
| `PaidBar`          | the segmented paid-vs-pending bar with dot legend                                                                                                                                                                                                                                                                                                                         |
| `FxPartialNotice`  | the `.fx-warning` banner                                                                                                                                                                                                                                                                                                                                                  |
| `StatusStackedBar` | the slim collection status bar + chip legend                                                                                                                                                                                                                                                                                                                              |
| `PaymentsTable`    | the itemized upcoming-payments list (avatar · amount · due chip)                                                                                                                                                                                                                                                                                                          |

These are **chart/metric presentation primitives**, not new design-system tokens. New data needs
(Phase B, not design): a single `getDashboardAggregate` query payload plus the range-scoped trend
series. These are implementation contracts, not design surfaces.

---

## 5. Interactions & states

### 5.1 Cross-cutting states

Owned by the system — see [states.md](../../../design/states.md) and
[ADR 0013](../../../design/decisions/0013-cross-cutting-state-system.md). FRD-06 instances:

- **Loading** (`#d6-dashboard-loading`): per-zone `Skeleton` silhouettes inside an
  `aria-busy="true"` content column. SSR-delivered, no client fallback.
- **Empty / first-run** (`#d6-dashboard-empty`): a full-screen calm empty state — see §5.2.
- **No-budget** (`#d6-dashboard-no-budget`): budget-zone configure affordance instead of a
  percentage.
- There is **no Dashboard-specific 404 / route-error mock** — those are system screens and live
  in `docs/design`, not here.

### 5.2 Empty / first-run state (`FR-06-22`)

For a brand-new collector with nothing recorded, no budget, and nothing owed, **every zone shows
a calm empty or CTA state — never fake data**:

- **KPI strip**: the four tiles keep their tinted edges/icons but show `0` / `S/ 0` in muted text.
- **Caja y obligaciones**: `A pagar este mes` reads `S/ 0,00` (muted) above an `.empty-zone`
  (`piggy-bank`) `"No debes nada por ahora"` with an explanatory line.
- **Presupuesto**: the `.config-cta` block (`target` icon) with `"Configurar presupuesto"` →
  settings — same affordance as the no-budget state.
- **Puntualidad**: a quiet `.empty-zone` (`clock` ring) `"Aún no hay entregas para medir la
puntualidad."`
- **Tendencias**: the range picker is **inert/disabled**; each of the four charts shows a small
  `.empty-zone sm` `"Aún no hay datos suficientes."`
- **Movimiento de productos**: an `.empty-zone` (`package-plus`) `"Todavía no registraste productos"`
  with the primary CTA `"Agregar productos"` → the add form.
- **Próximos pagos**: an `.empty-zone` (`calendar-check`) `"No tienes pagos próximos"`.
- **Colección**: an `.empty-zone` (`sparkles`) `"Tu colección aparecerá aquí"` with a ghost CTA
  `"Explorar tiendas"` → stores.

The two "first action" CTAs (create first order, explore stores) are the intended activation path;
the stores link uses the preference-driven URL helper, not a hardcoded `/stores` (`FR-06-16`).

### 5.3 FX partial-totals warning (`FR-06-13`, `AC-06-05`)

When at least one order reads as needing FX reconciliation (currency ≠ base, not cancelled, and its
stored rate missing or recorded against a different base currency — the derived condition shared
with the orders list, `needsFxReconciliation` in `src/lib/fx/reconciliation.ts`, ADR 0024),
base-currency roll-ups **exclude** those orders and the cash zone shows a `warning`-toned
`.fx-warning` banner (`role="status"`): an `alert-triangle` icon, the explanation that totals are
**partial until reconciliation**, and a `"Reconciliar tipo de cambio"` link to the orders
reconciliation flow. The prototype seeds two FX-pending orders so the banner is visible by
default; the Surugaya order also appears in the recent-activity list captioned `"FX pendiente"` and
shown in **order currency** (`¥`) rather than a misleading base-currency figure. The banner's
presence is what makes Caja taller, which the Puntualidad card's adaptive donut absorbs (§2.2).

### 5.4 Range picker (`FR-06-12`, `AC-06-06`)

The trend section owns a single **date-range picker** pinned to its header, applying **only** to
its four line charts. It is a trigger + popover:

- **Trigger** (`.range-trigger`, `aria-haspopup="dialog"`, `aria-expanded`): a `calendar` icon, a
  label (default `"Últimos 6 meses"`), and a chevron.
- **Popover** (`role="dialog"`): a **Rangos rápidos** group of preset chips — `3 m`, `6 m`
  (default active), `12 m`, `Año en curso` (YTD), `Todo` — then a separator and a **Rango
  personalizado** single-month calendar (prev/next nav, Monday-first grid) that selects a
  **from → day → to** range, gated by an `"Aplicar rango"` button that stays disabled until both
  ends are chosen. Picking a preset resets any custom selection and re-labels the trigger; both
  paths re-render all four charts and close the popover with focus returned to the trigger.

Selecting a range re-renders **only** the trend charts. It does **not** touch the current-month
figures (a pagar este mes, presupuesto/desembolsado este mes) or the collection roll-ups — those
are fixed to the active period (`FR-06-12`).

> Note: the prototype regenerates plausible monthly points deterministically per range purely to
> demonstrate that the control drives its charts and nothing else, and reconciles the last point of
> the spend and debt charts to the card figures. Real series come from the aggregation payload.

### 5.5 Activity tabs and quick arrival

The tabs in **Movimiento de productos** switch between recent, upcoming, and overdue products. Each row opens its product in Pedidos. Upcoming and overdue rows also offer **Llegó**, which opens **Ya me llegó** without leaving Resumen. After saving, the activity lists refresh.

### 5.6 Motion

Inherited from the system — see [motion.md](../../../design/motion.md) and
[ADR 0014](../../../design/decisions/0014-motion-system-and-view-transitions.md). Bars, the budget
fill, and chart lines animate on the emphasis curve; tab and preset changes are opacity/transform
only; reduced-motion is honored at the system level. The prototype approximates inter-screen
transitions with a CSS fade+slide — the canonical View Transitions API is an implementation
concern.

---

## 6. Copy & voice

Voice is constant and tone is per-surface — see [ux-copy.md](../../../design/ux-copy.md). The
Dashboard keeps the canonical glossary (`pedido ↔ order`, `entrega ↔ delivery`, `tienda ↔ store`)
— see [glossary.md](../../glossary.md). Strings live in `src/i18n/locales/{es,en}/dashboard.json`.

Key strings (es), by surface and tone:

| Surface               | Tone                   | String                                                                                                                                      |
| --------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Greeting              | warm, personal         | `"Hola, Alex"` + meta `"jueves 18 jun · todo en S/ (soles)"`                                                                                |
| Cash zone title       | direct, plain          | `"Lo que tienes que tener listo"`                                                                                                           |
| A pagar — overdue sub | concrete               | `"Incluye S/ 520,00 ya atrasados de productos cuya llegada estimada ya pasó."`                                                              |
| Deuda sin fecha note  | reassuring             | `"Además, S/ 760,00 en productos sin fecha de llegada estimada, informativo y fuera de los totales por mes."`                               |
| Budget OK chip        | encouraging            | `"65% · vas bien"` + `"Quedan S/ 710"`                                                                                                      |
| Budget over chip      | factual, not scolding  | `"122% · pasado"` + `"S/ 430 de más"`                                                                                                       |
| Budget cycle helper   | clarifying             | `"Consumido en el ciclo actual."` (the reset date moved to the card's foot)                                                                 |
| Budget foot           | concrete, forward      | `"Hasta S/ 30.76 por día para no pasarte"` + `"Reinicia el 1 ene, en 13 días."` → `"Ajustar presupuesto"`                                   |
| No-budget CTA         | inviting               | `"Pon un tope mensual y te avisamos con color cuando te acerques."` → `"Configurar presupuesto"`                                            |
| Punctuality helper    | plain                  | `"1 llegada sin fecha estimada o sin entrega registrada queda fuera del cálculo."`                                                          |
| Trends scope note     | clarifying             | `"El rango de la derecha aplica solo a estos gráficos."`                                                                                    |
| Trends clamped window | matter-of-fact         | `"Tu historial empieza en {month}, así que los gráficos parten de ahí."`                                                                    |
| Comprometido card     | plain, non-accounting  | `"Comprometido por mes"` + `"El valor de los productos que hiciste cada mes, los pagues cuando los pagues."` + `"Comprometido en el rango"` |
| FX warning            | calm, actionable       | `"… Sus saldos quedan fuera de estos totales hasta reconciliarlos, así que las cifras son parciales."` → `"Reconciliar tipo de cambio"`     |
| Overdue activity chip | neutral-urgent         | `"atrasado 12 d"`                                                                                                                           |
| Nearest payment chip  | gentle-urgent          | `"vence pronto"`                                                                                                                            |
| Empty · cash          | reassuring             | `"No debes nada por ahora"`                                                                                                                 |
| Empty · movimiento    | encouraging            | `"Todavía no registraste productos"` → `"Agregar productos"`                                                                                |
| Empty · colección     | inviting               | `"Tu colección aparecerá aquí"` → `"Explorar tiendas"`                                                                                      |
| Collection zone title | celebratory-restrained | `"El panorama completo"`                                                                                                                    |
| Order-value KPI label | distinct from spend    | `"Valor de productos"` (+ tooltip: `"Suma del valor de todos tus productos activos: lo que ya pagaste más lo que aún debes."`)              |

Use factual copy for money figures and encouragement for first-run states. Quick arrival uses the shared arrival copy.

---

## 7. Responsive

Mobile-first; desktop is extra room (decálogo #10). Breakpoint behavior is the system's — see
[interface-patterns.md → Responsive](../../../design/interface-patterns.md). FRD-06 specifics:

- **Grid → single column** below `1024px`: the 12-col grid collapses so every zone is full width,
  stacked in reading order (KPI → cash → punctuality → budget → tu rango → trends → movimiento →
  próximos pagos → colección). The stack follows the DOM, which follows the desktop rows, so the
  visual order and the keyboard / screen-reader order never disagree. The cash zone stays first because it carries the decision the collector
  opens the app to make.
- **Mobile** (`#d6-dashboard-mobile`): the full stack, rebuilt for a ~390px column (rendered in a
  412px phone frame). Same zones and same values, restacked:
  - **KPI strip** goes **2×2** (`grid-template-columns: repeat(2, 1fr)`).
  - **Cash zone** keeps its mini bar chart, paidbar (with the dot legend stacked vertically),
    deuda-sin-fecha note, and FX warning.
  - **Puntualidad**, **Presupuesto** and **Tu rango** become separate stacked cards; the
    punctuality donut is a fixed `170px` centered ring (the adaptive rule is a desktop-row concern
    only).
  - **Tendencias**: the four line charts render **full width, stacked**, as static SVG; the range
    picker degrades to a **read-only** `range-trigger` (an `img`-labelled "Últimos 6 meses" chip),
    no popover.
  - **Movimiento de productos**: same tabs, made horizontally scrollable (`overflow-x:auto`).
  - **Colección**: the status bar + the three distribution blocks stack in a single column.
    No zone is hidden on mobile — density is reduced, not content.

---

## 8. Accessibility (FRD-06 specifics)

Baseline is WCAG 2.2 AA in both themes (decálogo #8). System-wide a11y rules live in
[interface-patterns.md → Accessibility](../../../design/interface-patterns.md). What matters
specifically here:

- **Status never by color alone**: every budget/status/activity chip is icon + label, and the
  over-budget meter adds a diagonal **hatch** so "over" is perceivable without hue
  ([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).
- **Charts are labelled**: the `.mini-chart`, `.budget-meter`, `.status-bar`, both donuts, and the
  four line charts are each `role="img"` with an `aria-label` stating the values / series /
  percentage (and "excedido" on the over-budget meter); legends are text, not color-only.
- **Range picker is keyboard-operable**: the trigger exposes `aria-haspopup="dialog"` +
  `aria-expanded`; the popover is `role="dialog"`; presets are a labelled button group; calendar
  days are real `role="gridcell"` buttons; `Escape` closes and returns focus to the trigger.
- **Activity tabs**: the `.mini-tabs` use `role="tablist"/"tab"/"tabpanel"` with `aria-selected`;
  panes toggle `is-active`; the overdue count is a real text `badge`, not a dot.
- **Activity / payment links** expose a meaningful accessible name (store + identifier) and a
  visible focus ring; the whole row is a single focusable link.
- **Removed store**: in the activity and payment rows the message is the accessible description of
  the row link, whose own label replaces the row text. A top store without a link keeps its amount
  and product count as text for screen readers.
- **Loading**: the content column sets `aria-busy="true"` while skeletons are shown.
- **Read-only is honest**: nothing that looks actionable mutates; every actionable control either
  navigates or re-renders local presentation, so there are no hidden side effects for AT users.

---

## 9. Sources & provenance

- **Pixel truth**: [`./prototype/dashboard.html`](./prototype/dashboard.html) (self-contained;
  opens standalone in light + dark; default palette Velvet; six anchors: `#dashboard`,
  `#d6-dashboard-empty`, `#d6-dashboard-over-budget`, `#d6-dashboard-no-budget`,
  `#d6-dashboard-loading`, `#d6-dashboard-mobile`).
- **System rules**: [`docs/design/`](../../../design/README.md) — visual-foundations, tokens-css,
  interface-patterns, components, motion, states, ux-copy, and ADRs 0002/0005/0006/0007/0013/0014.
- **Functional contract**: [`frd-06-dashboard.md`](./frd-06-dashboard.md) and its blueprint
  [`bp-01-dashboard-aggregation-and-surface`](./bp-01-dashboard-aggregation-and-surface/bp-01-dashboard-aggregation-and-surface.md).
- **Upstream domains read (not redefined here)**: orders / payments / FX from
  [`FRD-05`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md); delivery state and
  arrival punctuality from [`FRD-08`](../frd-08-delivery-management/frd-08-delivery-management.md);
  base currency, budget, and budget reset day from
  [`FRD-07`](../frd-07-user-settings/frd-07-user-settings.md).
- **Workshop raw material (historical)**: the Velvet system and shell chrome were originally
  produced by the redesign subproject; this FDD + the prototype are the durable record and stand
  on their own.

## 10. Implementation deviations from this record

The dashboard shipped across [`BP-01 · WO-01…WO-06`](bp-01-dashboard-aggregation-and-surface/bp-01-dashboard-aggregation-and-surface.md). Where the built screen departs from the prototype above, it is recorded here so this document stays the truth of what exists. Each deviation is argued in its owning Work Order.

- **Zone tone `cool`, not `info`** (`WO-05`, Movimiento). The prototype uses a `top-info` edge, but the design system's `Eyebrow` / top-accent vocabulary has no `info` tone, and `PLAYBOOK §9.17` forbids inventing one without an ADR. The zone uses the frozen `cool` tone, whose meaning ("system / data") fits an activity list. **Update the prototype, not the code**, unless an ADR adds `info` to the tone vocabulary.

- **"Desembolsado este mes" lives in the head of the "Gasto por mes" chart card** (`WO-04`), not folded into the Presupuesto figure. The prototype folds it in on the assumption that the budget cycle equals the calendar month, which only holds when `budgetResetDayOfMonth` is 1. `FR-06-07` requires the **calendar-month** total while `BR-06-03` keeps the budget on its own cycle, so the two figures legitimately differ. The prototype's `kpi-sub` line "Es la misma plata desembolsada este mes" is therefore **not** implemented.

- **ZONA 5 renders the `FR-06-13` partial-totals notice** (`WO-06`), which the prototype omits. `WO-06` requires it on the money-based breakdowns, and the `.fx-warning` CSS is documented as "reused on cash + collection zones". The design record's intent overrides the prototype's omission.

- **The KPI overview strip ships with `WO-06`.** The zone table models it as its own zone, but no Work Order named it in scope. Its four figures are exactly `WO-06`'s totals (orders, products, committed per `BR-06-05`, stores), and this record places those totals **only** in the strip, never repeated inside ZONA 5 — so the strip is their required home.

- **The status bar excludes cancelled orders** (`WO-06`), so its segments sum exactly to the "Pedidos" tile (`BR-06-07`). The prototype's illustrative `Cancelado 2` segment would make the bar disagree with the total it sits beneath. Legend chips reuse the canonical `StatusChip` (ADR 0002) instead of the prototype's bespoke `circle-dot` / `truck` / `circle-check` / `ban` mapping.

- **Categories are ranked, capped at four, and folded into "Otros"** (`WO-06`). The prototype shows exactly four; the catalog has sixteen. Spend-by-category and count-by-category rank independently, because an item without a `unitPrice` contributes quantity but no committed value.

- **Puntualidad measures the date recorded on the delivery** (`WO-05`). An arrival recorded with "Ya me llegó" stores its arrival date there; an older or corrected record can carry a separate shipping date, and then that one counts, so a product that arrived on time but shipped late reads as outside the window. The tooltip says so, and the legend reads "En plazo / Fuera de plazo" rather than the prototype's "A tiempo / Tarde". Arrivals with no estimated window or no delivery record are reported separately, never guessed into a bucket.

- **The top block is two paired rows, not Caja beside a right-hand stack** (2026-12-19, §2.2). The
  prototype's `right-stack` (Presupuesto over Puntualidad, later plus Tu rango) left a hole of up
  to ~530px under Caja once the progression widget joined it, because a stack of three
  data-driven cards cannot track Caja's height. Shipped: Caja + Puntualidad (adaptive donut), then
  Presupuesto + Tu rango (Presupuesto full width while progression is off). Measured at 1280 and
  1440px both rows end on the same line. **Update the prototype, not the code.**

- **A `loading.tsx` skeleton mirrors the grid** (`ADR 0013`). The page loads every order in one aggregation pass; the prototype has no loading state. Its second top row is **one full-width placeholder**, not a budget/rank pair: whether `Tu rango` renders depends on the progression preference, which the loading boundary cannot read without a database round-trip, and a reserved slot that collapses when the preference is off would shift everything below it.

- **The page-heading date reads as the locale formats it.** The prototype writes `jueves 18 jun`; `Intl.DateTimeFormat` renders `viernes, 10 jul` in `es` and `Friday, Jul 10` in `en`. The comma belongs to the locale, and removing it would mean hand-rolling a weekday table per language. The date comes from `generatedAt` in the collector's timezone, since it is a real instant rather than a domain date.

- **Per-order amounts read in the base currency wherever they can be converted** (`FR-06-13`, `FR-06-14`). The order's own currency is the fallback, used only when the order is FX-pending, and the row is then marked `· FX pendiente` — matching the prototype's `¥ 9.800` row. This governs both Movimiento and Lo que toca pagar, which had disagreed with each other.

- **"Desembolsado este mes" and "Gasto por mes" now include delivery shipping cost**, not just order payments (`FR-06-07`, `FR-06-08`, `BR-06-04`, `BR-06-09`). The prototype's `S/ 1,290` figure predates this and reflects order payments only. Delivery cost is folded into the same total rather than drawn as a second series — plotting a typical shipping cost against a typical order total on one axis would be disproportionate.

- **Tendencias ships four charts in a two-column grid, not three in a row** (`WO-04`, `FR-06-24`). The prototype's `.charts-grid` puts three charts side by side, which measured ~1.37:1 per plot: too cramped for a month-bucketed line, and it is what forced the type down in the first place. Two columns give ~478×220 ≈ 2.18:1, between Tufte's ~1.5:1 and Cleveland's banking-to-45° ~2.5:1. Two columns with three charts would leave a half-empty trailing row, and **stretching the trailing card full width was rejected**: an item that differs in size within a group reads as not belonging to it and as more important (NN/g's Gestalt similarity and visual-hierarchy principles), which would have been false of a third trend line. "Comprometido por mes" is an honest fourth metric, so the row closes evenly. The trailing-card rule is a house rule, recorded as one in [interface-patterns.md § 16](../../../design/interface-patterns.md). **Update the prototype, not the code.**

- **The charts render 1:1 against a measured container, not a fixed `600×220` viewBox** (`WO-04`). The prototype's fixed viewBox with `width:100%` scales the type along with the drawing; shipped, that produced 5.5px axis labels in the three-column grid and 5.0px on a phone. The component measures its container with a `ResizeObserver` and sets `viewBox="0 0 {measuredWidth} 220"`, and the axis font was raised 11px → 12px, the system floor for chart text. There is no CSS alternative (`vector-effect: non-scaling-size` is unimplemented everywhere), which is why every mainstream charting library measures. **Update the prototype, not the code.**

- **Column count is min-width-driven, not breakpoint-driven** (`WO-04`). The prototype expresses the charts grid in viewport breakpoints. The shipped grid uses `repeat(auto-fit, minmax(min(100%, 460px), 1fr))`, because the content column also narrows when the app sidebar expands: a viewport rule handed an 820px tablet two 320px plots. This changes §7's mobile description only in mechanism, not in result — mobile still stacks to one full-width column.

- **A clamped trend window is disclosed under the section header** (`FR-06-25`, `BR-06-11`). The prototype has no such line because it regenerates a full window per preset. Shipped, a preset that was trimmed to the collector's first recorded month says so, so "Últimos 12 meses" never sits above six months of data. Interior empty months are still plotted as zeros.
