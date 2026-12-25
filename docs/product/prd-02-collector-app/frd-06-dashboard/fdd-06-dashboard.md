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

> **What this document is.** The FDD is "the prototype in words": the durable, text
> form of the visual and interaction design for FRD-06, so the feature's design is
> reconstructible without depending on the redesign subproject. It pairs with the
> self-contained prototype at [`./prototype/dashboard.html`](./prototype/dashboard.html)
> and is governed by the design system in [`docs/design/`](../../../design/README.md).
>
> **Authority.** The shipped screen, then this FDD, then the prototype. For system-wide rules
> (tokens, components, motion, states, copy voice) `docs/design/` wins.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in
> `src/i18n/locales/en/dashboard.json`.

---

## 1. Overview & screens covered

The dashboard, **Resumen**, is the collector's monthly summary. It is not the first screen after
sign-in: that is Pedidos ([ADR 0049](../../../design/decisions/0049-orders-home-and-figures-match-their-list.md)).
It turns purchases, payments and deliveries into what is owed, what is coming and what has been
spent, converted to the base currency wherever possible. A figure that a list can explain is a link
to exactly that list.

It keeps no data of its own. Its two actions, **Registrar pago** and **Llegó**, open the owning
flows in place (payment and arrival). There are no dashboard forms or wizards.

### Screens in this FDD

| #   | Screen                    | Route                 | Prototype anchor            |
| --- | ------------------------- | --------------------- | --------------------------- |
| 1   | Dashboard (default)       | `/{locale}/dashboard` | `#dashboard`                |
| 2   | Dashboard · empty account | `/{locale}/dashboard` | `#d6-dashboard-empty`       |
| 3   | Dashboard · over budget   | `/{locale}/dashboard` | `#d6-dashboard-over-budget` |
| 4   | Dashboard · no budget     | `/{locale}/dashboard` | `#d6-dashboard-no-budget`   |
| 5   | Dashboard · loading       | `/{locale}/dashboard` | `#d6-dashboard-loading`     |
| 6   | Dashboard · mobile        | `/{locale}/dashboard` | `#d6-dashboard-mobile`      |

The requirements are in [`frd-06-dashboard.md`](./frd-06-dashboard.md). Status-chip mapping is
governed by [ADR 0002](../../../design/decisions/0002-status-chip-mapping.md); the tinted icon tile
by [ADR 0005](../../../design/decisions/0005-dashboard-microstat-icon-tile.md); the icon and label
status contract by [ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md).

---

## 2. Layout & structure per screen

The screen sits inside the collector App Shell (sidebar, top bar, and below `1024px` the bottom
bar), described in [FDD-03](../frd-03-collector-app-shell/fdd-03-collector-app-shell.md). Only the
content column is specified here. The active navigation item is **Resumen**.

### 2.1 Dashboard (`#dashboard`)

**Header.** `<h1>` "Resumen" with a meta line: the weekday, day and month in the collector's time
zone, then "todo en {currency}" (date only while there is no base currency). From `1024px` up it
carries **Agregar compra** on the right; below that the floating action button covers it.

**Grid.** One column below `1024px`, twelve columns from there. DOM order is the reading order and
the stacking order.

| Order | Zone                                    | `lg` (≥1024px) | `xl`        |
| ----- | --------------------------------------- | -------------- | ----------- |
| 1     | Totals and received-without-payment     | 12             | 12          |
| 2     | Caja y obligaciones                     | 6              | 6           |
| 3     | Próximos pagos                          | 6              | 6           |
| 4     | Movimiento de productos                 | 6              | 6           |
| 5     | Por tienda y por categoría              | 6              | 6           |
| 6     | Tendencias                              | 12             | 12          |
| 7     | Puntualidad                             | 6              | 4 (6 alone) |
| 8     | Presupuesto                             | 6              | 4 (6 alone) |
| 9     | Tu rango (only while progression is on) | 12             | 4           |

Cards that share a row stretch to the same height. "6 alone" is the case with progression hidden:
punctuality and budget then split the last row.

### 2.2 Zone anatomy

Zones 2 to 9 share one card: a bordered surface with a 3px top edge in the zone's tone, a chip
eyebrow, an `h2` title and an optional trailing element.

**Totals** (no card). Four tiles, each with a 3px colored top edge and a tinted icon: **Debes**,
**Pagado**, **Valor de productos** and **Productos**, whose label reads "Productos, {N} por llegar".
The whole tile is one link: Debes opens the orders with a balance, the other three what was bought
(pending and received). "{N} por llegar" is a second link, to the default orders list. Products are
counted as rows, not units. Cancelled products are outside all four.

Below the tiles, only when they apply:

- the received-without-payment notice: "**{amount}** de algo que ya te llegó, sin pago registrado.
  No cuenta como deuda. Por eso Debes y Pagado no llegan a sumar el Valor de productos.", with
  **Registrar pago**. With one store the button opens the payment sheet for it; with several it
  links to the received orders with a balance.
- without a base currency: "Los importes aparecen cuando eliges tu moneda base." and "Elegir moneda
  base" (amounts read `—`);
- the FX warning when some products cannot be converted (§5.3).

**Caja y obligaciones** (accent tone). Title "Lo que tienes que tener listo", trailing link "Ver lo
que debes". Stacked:

1. **A pagar este mes**, the large figure, linked when above zero.
2. When something is overdue: "Incluye {amount} ya atrasados de productos cuya llegada estimada ya
   pasó.", the amount linked.
3. **Próximos meses**: a framed bar chart of the next three months with amount and month under each
   bar. A month with an amount links to its list. With nothing dated: "Sin pagos con fecha estimada
   en los próximos 3 meses."
4. Each only when above zero: "Además, {amount} con fecha estimada después de {month}.", "Además,
   {amount} en productos sin fecha de llegada estimada, informativo y fuera de los totales por
   mes.", and "Además, {amount} que pagaste en productos cancelados y no recuperaste, fuera de las
   cifras de arriba." with "Ver cancelados". The first two amounts are links.

**Próximos pagos** (warning tone). Title "Lo que toca pagar". Up to five rows: store avatar, store
name, product name, balance and a date chip. Overdue rows come first, then by date. Received
products and products without an estimated date are not listed. The chip states a fact about the
row's own date:

| State                                   | Chip                   | Tone      |
| --------------------------------------- | ---------------------- | --------- |
| Last day of the window already passed   | "vencido {date}"       | `warning` |
| Window starts within 30 days or started | "vence pronto, {date}" | `warning` |
| Later                                   | "vence {date}"         | `info`    |

A row opens the pending orders filtered by that product and balance. Footer link "Ver pedidos".

**Movimiento de productos** (cool tone). Pill tabs **Últimos**, **Próximas llegadas** and
**Atrasados** (with a count badge when above zero), five rows each. A row shows avatar, store name
and product name, plus:

- Últimos (by purchase date): amount and purchase date; in the product's own currency with "FX
  pendiente" when it cannot be converted. Footer "Ver todos los productos".
- Próximas llegadas (window starting within 30 days): chip "llega {date}". Footer "Ver lo que falta
  llegar".
- Atrasados: chip "atrasado {days} d". Footer "Revisar atrasados".

Rows of the last two tabs carry **Llegó**, which opens the arrival modal of
[FDD-08](../frd-08-delivery-management/fdd-08-delivery-management.md). Below `640px` the chip drops
under the product name. A row opens the orders list filtered by that product.

**Por tienda y por categoría** (success tone, eyebrow "Tus compras"). Two ranked bar lists.

- **Por tienda**: up to six stores, by amount bought, plus "{n} tiendas más". Each row has the
  amount bought ("Al menos {amount}" or "Sin convertir" when FX is missing), a bar and the debt
  note: "Debes {amount}", "Debes al menos {amount}", "Debes, sin convertir" or "Sin deuda". The row
  opens that store's purchases; the debt is its own link to what is pending there.
- **Por categoría**: up to six categories by value plus "Otros", each with its value, a bar and
  "{n} unidades". A row opens the purchases of that category. "Sin categoría" and "Otros" are not
  links.

**Tendencias** (warm tone, eyebrow "Gráficos"). Header: "El rango de la derecha aplica solo a estos
gráficos." and the range picker (§5.4). When a preset was trimmed to the first recorded month, a
status line says "Tu historial empieza en {month}, así que los gráficos parten de ahí." Three chart
cards, sharing a row where each can be at least `290px` wide and wrapping below that:

- **Gasto por mes**: paid on products plus delivery costs, area in `--accent`. Above the plot,
  "Desembolsado este mes" (a link when products were paid this month) and, with shipping, "Incluye
  {amount} de envíos." Each month with an amount is a link. Footer "Productos con pagos este mes".
- **Deuda viva**: the balance at each month's close, area in `--warning`. Footer "Ver lo que debes"
  while there is debt.
- **Productos hechos vs llegados**: two lines with a text legend ("Hechos" `--accent`, "Llegados"
  `--accent-cool`). Footer "Ver todos los productos".

An empty series shows "Aún no hay datos suficientes." instead of the plot and the footer.

The plot is hand-rolled SVG measured with a `ResizeObserver`, so its `viewBox` is 1:1 with CSS
pixels, 220px tall, with 12px axis type. Markers and month labels thin out as the card narrows, and
the year is printed when the range spans more than one. See
[interface-patterns.md § 16](../../../design/interface-patterns.md).

**Puntualidad** (success tone). Title "Llegadas dentro de plazo", with an info tooltip "Cómo medimos
esto". A donut splits "En plazo" (`--success`) from "Fuera de plazo" (`--warning`), with the on-time
percentage in the center, a text legend and the link "Ver entregas". Arrivals that cannot be judged
are counted in a note: "{n} llegadas sin fecha o sin llegada estimada quedan fuera del cálculo."
With none judged, the card says only "Aún no hay entregas para medir la puntualidad."

From `1024px` the donut is the card's flexible element: it takes the leftover height of its row,
between `120px` and `220px`, and is positioned out of flow so it never makes the row taller. Below
that it is `170px`.

**Presupuesto** (cool tone). Title "Este ciclo". The consumed amount (a link) followed by "de
{amount}", each `nowrap`, then "Consumido en el ciclo actual, contando envíos.", the meter, a status
chip and the remainder ("Quedan {amount}" or "{amount} de más").

A foot pinned to the bottom, above a hairline, with "Ajustar presupuesto" (settings, Preferences
tab):

| Case                          | Foot text                                                                     |
| ----------------------------- | ----------------------------------------------------------------------------- |
| Money left, two or more days  | "Hasta {amount} por día para no pasarte" / "Reinicia el {date}, en {n} días." |
| Last day of the cycle         | "Hoy es el último día del ciclo" / "Mañana vuelves a empezar con {amount}."   |
| Over budget, or spent exactly | "Reinicia el {date}, en {n} días" / "Ahí vuelves a empezar con {amount}."     |
| Some spend waiting for FX     | "Reinicia el {date}, en {n} días." (no daily pace)                            |

The daily figure is what is left over the days left, today included, rounded down to the smallest
amount the currency displays.

**Tu rango** (accent tone, only while progression is on). Rank name as title, "Rango {n} de 10",
emblem, points with "+{n} este mes", the bar to the next rank, "Últimas medallas" (five ticks, four
on phones) and "Ver el álbum {unlocked} de {total}". The card opens `/{locale}/progress`. Its
anatomy is fixed by
[FDD-12 § 2.1](../frd-12-collector-progression/fdd-12-collector-progression.md).

### 2.3 State variants

- **Empty account** (`#d6-dashboard-empty`): with no product recorded at all, the header (without
  its button) and one empty card replace the grid (§5.2).
- **Over budget** (`#d6-dashboard-over-budget`): only the budget card changes. The meter is red with
  a diagonal hatch, the chip reads "{percent}% · pasado", the remainder "{amount} de más" in the
  destructive color, a caption says "La trama diagonal marca el exceso aunque no distingas el
  color." and the foot drops the daily pace.
- **No budget** (`#d6-dashboard-no-budget`): the card is titled "Aún sin definir" and shows a
  `target` icon, "Pon un tope mensual y te avisamos con color cuando te acerques. Sin presupuesto no
  hay porcentaje que mostrar." and the button "Configurar presupuesto" at its foot.
- **Loading** (`#d6-dashboard-loading`): skeletons for the title, four tiles, four half-width cards,
  one full-width card and two half-width cards. There is no placeholder for Tu rango.
- **Mobile** (`#d6-dashboard-mobile`): see §7.

---

## 3. Visual treatment

No new tokens, palettes, surfaces or type ramps. See
[visual-foundations.md](../../../design/visual-foundations.md) and
[tokens-css.md](../../../design/tokens-css.md).

### 3.1 Color roles

| Use                              | Token                                                        |
| -------------------------------- | ------------------------------------------------------------ |
| Total tiles (Debes to Productos) | `--accent` / `--success` / `--accent-warm` / `--accent-cool` |
| Zone tones                       | accent, warning, cool, success and warm, as in §2.2          |
| Spend line, cash bars            | `--accent`                                                   |
| Debt line                        | `--warning`                                                  |
| Store bars / category bars       | `--accent-cool` / `--accent`                                 |
| Budget meter                     | `--success` / `--warning` / `--destructive` plus hatch       |
| Date and arrival chips           | `--info` / `--warning`                                       |

Color never carries a status alone: chips pair icon and text, the two-series chart and the donut
have text legends, and the over-budget meter adds a hatch.

### 3.2 Typography

Zone figures are large, heavy, tight-tracked and tabular. Figure captions and list headings are
uppercase, wide-tracked and muted. Product names in the activity and payment rows use the mono face.
Month labels under the cash bars are 11px; chart axes are 12px.

### 3.3 Shape, radius & elevation

Standard values: cards at `--radius-xl`, tiles on `--surface-elevated` with hairline borders, pills
and bars fully rounded, border-led elevation.

---

## 4. Components consumed

| Component                                       | Role here                                             |
| ----------------------------------------------- | ----------------------------------------------------- |
| `Heading`, `Eyebrow`, `Button`, `Chip`          | Header, card headers, actions, status and date chips  |
| `StoreAvatar`                                   | 32px in activity and payment rows, 24px in store rows |
| `EmptyState`                                    | Empty account, cash, activity, payments and charts    |
| `Skeleton`, `Tooltip`, `ProgressBar`            | Loading, punctuality method, rank progress            |
| `DateRangePickerInput`                          | Trend range                                           |
| `UnrecordedReceivedNotice`                      | Received without a recorded payment                   |
| `QuickArrivalModal`, `RankEmblem`, `MedalStage` | Arrival and progression, owned by FRD-08 and FRD-12   |

See [components.md](../../../design/components.md). The pieces private to this screen (totals, zone
card, bar chart, line chart, donut, budget meter, ranked rows, figure and zone links) live in the
route's `_components`; promote one to the catalog only if a second screen needs it.

---

## 5. Interactions & states

### 5.1 Cross-cutting states

Owned by the system: [states.md](../../../design/states.md) and
[ADR 0013](../../../design/decisions/0013-cross-cutting-state-system.md). Loading is a route
skeleton in an `aria-busy` column; errors use the app group's error boundary.

### 5.2 Empty states (`FR-06-22`)

**Empty account**: "Todavía no registraste productos" / "Agrega tu primera compra y aquí verás
cuánto debes, qué viene y cuánto llevas pagado." with **Agregar compra**.

Once any product exists, the grid renders and each zone handles its own gap:

| Zone              | Copy                                                                                                                |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| Próximos pagos    | "No tienes pagos próximos"                                                                                          |
| Movimiento, a tab | "Todavía no hay productos recientes.", "No hay llegadas en los próximos 30 días.", "No tienes productos atrasados." |
| A trend chart     | "Aún no hay datos suficientes."                                                                                     |
| Puntualidad       | "Aún no hay entregas para medir la puntualidad."                                                                    |
| Presupuesto       | the no-budget card                                                                                                  |

When every product is cancelled, cash shows zero with "No debes nada por ahora", movement shows
"Todavía no registraste productos" with "Agregar productos", stores show "Todavía no hay productos
para agrupar." and the range picker is disabled.

### 5.3 FX partial totals (`FR-06-13`)

A product in another currency without a usable rate for the current base currency
(`needsFxReconciliation`, ADR 0024) is left out of converted sums. Under the totals a warning
(`role="status"`) says "{n} productos guardaron su tipo de cambio con otra moneda base. Sus importes
quedan fuera de estos totales hasta reconciliarlos, así que las cifras son parciales." with
"Reconciliar tipo de cambio". Charts, stores, categories and budget add their own short partial
note or "Al menos" wording.

### 5.4 Range picker (`FR-06-12`)

The trigger shows the preset or the chosen range. The popover has the presets "Últimos 3 meses",
"Últimos 6 meses" (default), "Últimos 12 meses", "Año en curso" and "Todo", and a range calendar
(two months on desktop, one below `768px`). The first day sets the start, the second applies the
range and closes. "Limpiar rango" returns to the default. The selection is written to the URL and
only the three charts change; while it loads they show skeletons.

### 5.5 Tabs, links and actions

Activity tabs switch panes on the client. Everything else that is clickable is a link to the list or
surface that owns the data, except the range picker, **Registrar pago** and **Llegó**.

### 5.6 Motion

Inherited from [motion.md](../../../design/motion.md) and
[ADR 0014](../../../design/decisions/0014-motion-system-and-view-transitions.md); reduced motion is
honored. Activity and payment rows carry view-transition names. The Tu rango card does not animate.

---

## 6. Copy & voice

Voice and tone follow [ux-copy.md](../../../design/ux-copy.md) and the
[glossary](../../glossary.md). Strings live in `src/i18n/locales/{es,en}/dashboard.json`
(the notice in `cashStrip.json`, the rank card in `progress.json`); the ones on screen are quoted in
§2.2, §2.3 and §5. The tone is plain and factual, never scolding about debt or an exceeded budget.

---

## 7. Responsive

See [interface-patterns.md → Responsive](../../../design/interface-patterns.md). Specific here:

- Below `1024px` every zone is full width, in the order of the table in §2.1. Nothing is hidden.
- The totals are one column below `360px`, two from there and four from `1024px`. Tile icons hide
  below `640px` and between `1024px` and `1280px` to leave room for long amounts.
- Store and category rows wrap their amount under a long name.
- The shell shows the bottom bar and the floating **Agregar compra** button.

---

## 8. Accessibility (FRD-06 specifics)

Baseline is WCAG 2.2 AA in both themes.

- A linked figure's accessible name holds its label and value.
- A chart is `role="img"` with a descriptive label, or `role="group"` when its points or months are
  links, so they stay reachable. The donut and the meter are images with their percentages.
- The activity tabs follow the tabs pattern with arrow, Home and End keys.
- Activity and payment rows have one link named after the product and store; **Llegó** is a separate
  control whose name includes both.
- Links and small controls get a 44px target on touch.

---

## 9. Sources & provenance

- **Prototype**: [`./prototype/dashboard.html`](./prototype/dashboard.html), standalone, light and
  dark, six anchors (§1).
- **System rules**: [`docs/design/`](../../../design/README.md) and ADRs 0002, 0005, 0006, 0013,
  0014, 0024, 0049.
- **Functional contract**: [`frd-06-dashboard.md`](./frd-06-dashboard.md) and
  [`bp-01-dashboard-aggregation-and-surface`](./bp-01-dashboard-aggregation-and-surface/bp-01-dashboard-aggregation-and-surface.md).
- **Upstream domains**: [`FRD-05`](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md)
  (purchases, payments, FX),
  [`FRD-08`](../frd-08-delivery-management/frd-08-delivery-management.md) (arrivals) and
  [`FRD-07`](../frd-07-user-settings/frd-07-user-settings.md) (base currency and budget).
