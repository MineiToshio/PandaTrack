---
id: FDD-03
type: FDD
slug: collector-app-shell
title: Collector App Shell — Feature Design Document
status: ACTIVE
parent: FRD-03
last_updated: 2026-12-25
prototype: ./prototype/collector-app-shell.html
design_system: ../../../design/README.md
demo_anchors:
  - "#dashboard"
---

# FDD-03 · Collector App Shell — Feature Design Document

> **What this document is.** The FDD is "the prototype in words": the durable, text
> form of the visual and interaction design for FRD-03, so the feature's design is
> reconstructible without depending on the redesign subproject. It
> pairs with the self-contained prototype at [`./prototype/collector-app-shell.html`](./prototype/collector-app-shell.html)
> (a non-authoritative sketch) and is governed by the design system in
> [`docs/design/`](../../../design/README.md) (the system rules).
>
> **Three-source rule.** This document **references** the design system for system-wide
> rules (tokens, components, motion, states, copy voice), **describes** what is specific
> to the Collector App Shell, and **cites the prototype** for visual reference. When this
> FDD and the design system disagree on a system-wide rule, `docs/design/` wins. The shipped
> shell wins over this FDD, and this FDD over the prototype.
>
> **Language.** Prose is English (repository docs convention); user-facing copy is quoted
> verbatim in Spanish (`es` is the default locale). The `en` equivalents live in the shell
> and dashboard namespaces under `src/i18n/locales/en/*.json`.

---

## 1. Overview & screens covered

The Collector App Shell is **not a screen — it is the chrome every other collector
workspace inherits.** It is the stable app frame that wraps every authenticated `(app)`
route: a left navigation **sidebar**, a **top bar**, and a single **content column**. When
FRD-05 (Orders), FRD-08 (Deliveries), FRD-04 (Stores), and Settings render their list /
detail / wizard grammar, they render _inside this shell_. The shell's job is to disappear:
clarity over novelty, one predictable frame so a returning user always knows where
navigation, breadcrumbs, language, theme, and their account live.

The collector lands on **Pedidos** (`/{locale}/orders?view=pending`) after signing in without a destination, on opening the installed app with a session, and from the "go home" actions of the error and not-found pages (`FR-03-13`). The
shell has no content of its own; the prototype frames it around the `#dashboard` sketch, whose
content belongs to [FDD-06](../frd-06-dashboard/fdd-06-dashboard.md).

### Screens in this FDD

| #   | Screen                         | Route               | Prototype anchor |
| --- | ------------------------------ | ------------------- | ---------------- |
| 1   | App shell around one workspace | every `(app)` route | `#dashboard`     |

The shell has five regions: sidebar, top bar, content frame, bottom bar and drawer.

Workspaces feed the shell a per-page title / middle crumb through `SetHeaderTitle.tsx` (a
client component that writes the current header title via context and clears it on unmount),
so the otherwise route-derived top-bar title can be made dynamic (e.g. a store name on a
detail route).

Requirements traced throughout: `FR-03-01 … FR-03-15`, `BR-03-01 … BR-03-05`,
`AC-03-01 … AC-03-08` (see [`frd-03-collector-app-shell.md`](./frd-03-collector-app-shell.md)).
The shell's layout, sidebar push behavior, and breadcrumb top bar are governed by
[ADR 0003](../../../design/decisions/0003-demo-decisions.md); the constrained content header
by [ADR 0011](../../../design/decisions/0011-mobile-detail-secondary-actions.md); the
account-area styling by [ADR 0012](../../../design/decisions/0012-account-destructive-action-styling.md).

---

## 2. Layout & structure per screen

The shell is the system's normative app frame — see
[interface-patterns.md → The collector app shell](../../../design/interface-patterns.md).
This FDD does not redefine it; it records the anatomy as the prototype assembles it. In the
prototype the whole frame is a single rounded card (`.app-shell`, `border-radius: 24px`,
`box-shadow: var(--shadow-2)`) that becomes a CSS grid at `≥1024px`
(`grid-template-columns: 240px 1fr`).

### 2.1 The sidebar (`.app-sidebar`)

A vertical column on `bg-surface-elevated` with a `border-right`, top to bottom in the
**inviolable order** the system mandates:

```
app-sidebar-brand        Logo mark (demo-brand-mark "P") + "PandaTrack"
app-nav-link (×6)        Pedidos · Resumen · Entregas · Tiendas · Progreso · Ajustes
app-sidebar-footer       account affordance (avatar + username) + collapse control beneath
```

- **Brand (top):** the `Logo` wordmark — the one place Zilla Slab appears
  ([components.md](../../../design/components.md)).
- **Navigation:** each link is an icon and a label; the active one carries an accent-tinted state
  layer and `aria-current`. Icons: `ShoppingBag` (Pedidos), `LayoutDashboard` (Resumen), `Package`
  (Entregas), `Store` (Tiendas), `Trophy` (Progreso), `Settings` (Ajustes). **Progreso** disappears
  while the collector hides their progression. Administrators also get a grouped admin section.
- **User footer (`.app-sidebar-footer` / `ShellAccountMenu`):** the account trigger
  (avatar + username) with the **collapse control (`.app-sidebar-collapse-btn`) directly
  beneath it.** The avatar never moves to the top bar (BR-03-04).

**Three sidebar states (FR-03-03 — shipped: PUSH toggle + FLOAT hover; cf. ADR 0003):**

| State             | Width   | Behavior                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Expanded          | `240px` | Full nav with labels; default.                                                                                                                                                                                                                                                                                                  |
| Collapsed (rail)  | `64px`  | Icons only; labels hidden (`font-size: 0`), brand mark compacts, footer compacts. The prototype rotates the collapse chevron `180deg`; the shipped control swaps `PanelLeftClose`/`PanelLeftOpen` icons instead (no rotation — see §3.3).                                                                                       |
| Collapsed + hover | `240px` | In the **prototype** the rail pushes (`:has(.app-sidebar:hover)` grows the grid column). In the **shipped React shell** the collapsed rail **floats** on hover/focus: it widens to `240px`, raises its `z-index` and casts a shadow over the content, and does **not** shift the content column. Only the pinned toggle pushes. |

The prototype's grid column animates (`grid-template-columns 220ms cubic-bezier(0.2,0,0,1)`)
so the frame slides predictably. **Accepted divergence (Sergio confirmed 2026-06-16):** the shipped
shell intentionally reflects only the pinned `expanded` state into `--sidebar-current-w` (so the
toggle = PUSH), while hover/focus-expand is FLOAT (overlay). This is the desired behavior — the
prototype/ADR 0003 PUSH-on-hover is superseded by the shipped FLOAT-on-hover; no change to `src/`.
See `frd-03-collector-app-shell.md · FR-03-03`. The pinned collapse state **persists in the browser**; FR-03-07 reflects it through the shared `--sidebar-current-w` CSS variable on the
content grid.

### 2.2 The top bar (`.app-topbar`)

A horizontal bar at the top of the content column. Its contract is deliberately **narrow**
(ADR 0011): `[☰] + breadcrumb + title` on the left, language and theme toggles on the right,
and **nothing else** — no back navigation, no overflow (`⋯`) menu, no account avatar.
Contextual actions (secondary actions, back links, CTAs) belong to `<main>`, not the shell
header.

```
app-topbar     [☰ only when there is no bottom bar] · breadcrumb chain · presentational title │ spacer │ lang · theme
```

- **Breadcrumbs:** ancestors are links (`--text-muted`, hover to `--text-primary`), the
  current segment is plain `--text-primary` `font-weight 500`, separators are chevrons at
  `opacity 0.5`. The breadcrumb is navigation; a screen's back-link is a separate shortcut
  inside `<main>` (interface-patterns.md → Breadcrumbs).
- **The title is presentational, not a document heading** — exactly one primary `h1` lives in
  `<main>`, so the outline keeps one title per view.
- **Language** and **theme** toggles sit on the right from `lg`; below it they live in the drawer.

### 2.3 The content frame (`.app-content`)

The single main content column to the right of the sidebar. It owns the page: a constrained
width (`max-width: 1280px` on `main`, generous `padding`), and it is where every workspace
renders. It keeps bottom padding so the bottom bar and the floating add button never cover the
end of a page.

### 2.4 Bottom bar and drawer (below `lg`)

**Bottom bar** (`FR-03-15`): a `nav` labelled "Secciones" with five equal targets, icon over label:
**Pedidos**, **Resumen**, **Entregas**, **Tiendas**, **Más**. The current item uses the accent and
`aria-current`; **Más** is current on Progreso and Ajustes and opens the drawer. While the bar
shows, the header has no menu button.

The bar is hidden below the orders and deliveries lists (detail, creation and edit screens, whose
own action bar owns the bottom edge), on the new store form, and while the collector types on a
touch device. It sits above the safe-area inset, and the floating add button (Resumen and Pedidos)
sits above it.

**Drawer** (`AppNavDrawer`): a left panel dialog with backdrop listing Pedidos, Resumen, Entregas,
Tiendas and Progreso (if visible), then preferences and the account affordance, where **Ajustes** lives
(BR-03-05, BR-03-06). Closing it returns focus to whatever opened it. The header's `[☰]` opens it
on the screens without a bottom bar.

---

## 3. Visual treatment

The shell introduces **no new tokens, palettes, surfaces, or type ramps.** It consumes the
Velvet system as-is; the definitions live in
[visual-foundations.md](../../../design/visual-foundations.md) and
[tokens-css.md](../../../design/tokens-css.md). This section records only how the shell
_applies_ the system.

### 3.1 Color roles

| Role in this FRD                         | Token / class                                | Where                                    |
| ---------------------------------------- | -------------------------------------------- | ---------------------------------------- |
| Shell canvas                             | `--background`                               | behind the `.app-shell` card             |
| Sidebar surface                          | `--surface-elevated` (`bg-surface-elevated`) | `.app-sidebar`                           |
| Shell card / content surface             | `--surface`                                  | `.app-shell` body, `.app-content`        |
| Sidebar / top-bar dividers               | `--border`                                   | sidebar `border-right`, top-bar edge     |
| Active nav row, bottom bar item, focus   | `--accent`                                   | `app-nav-link.is-active`, `--focus-ring` |
| Nav / control hover state layer          | `color-mix(--text-primary, --state-hover)`   | nav link, collapse btn, lang/theme hover |
| Active-route / current-crumb text        | `--text-primary`                             | active nav label, breadcrumb `.current`  |
| Ancestor crumb, inactive nav, muted meta | `--text-muted` / `--text-secondary`          | breadcrumb links, idle nav labels        |

The sidebar surface is **`--surface-elevated`** (FR-03-06), one step above the content card,
so the navigation reads as chrome distinct from the page.

### 3.2 Typography

- The brand wordmark uses **Zilla Slab via `Logo`** — the only Zilla Slab in the app.
- Nav labels and the breadcrumb current segment are body weight; the current crumb is
  `font-weight 500`.
- The top-bar title is a presentational line, not an `h1` ramp — it must not compete with the
  page's single primary heading.
- The shell itself carries no large display numerals.

### 3.3 Shape, radius & elevation

Standard system values, no overrides. The notable shell-specific choice is the **outer
frame**: the prototype wraps the whole shell in a single rounded card
(`border-radius: 24px`, `box-shadow: var(--shadow-2)`, `overflow: hidden`) so the app reads
as one contained surface. Elevation is border-led (the sidebar is separated by a
`border-right`, not a drop shadow). The disposable prototype rotates a single collapse
chevron (`rotate(180deg)`); the **shipped** collapse control instead swaps between two
distinct Lucide icons — `PanelLeftClose` (expanded) and `PanelLeftOpen` (collapsed) — with
no rotation.

---

## 4. Components consumed

Everything below already exists in the catalog — see
[components.md](../../../design/components.md). The shell is an **assembly of existing module
components**; it must not fork or reinvent any of them.

| Component          | Tier    | Role in FRD-03                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sidebar`          | module  | The PUSH sidebar; collapsed rail expands on hover ([ADR 0003](../../../design/decisions/0003-demo-decisions.md))                                                                                                                                                                                                                                                           |
| `Header`           | module  | The top bar — breadcrumbs + lang + theme                                                                                                                                                                                                                                                                                                                                   |
| `BottomNav`        | private | The phone and tablet bar (§2.4)                                                                                                                                                                                                                                                                                                                                            |
| `Logo`             | core    | Brand wordmark at the sidebar top (the only Zilla Slab surface)                                                                                                                                                                                                                                                                                                            |
| `ShellAccountMenu` | module  | Lower-shell account trigger (avatar + username), shared between desktop sidebar footer and mobile drawer                                                                                                                                                                                                                                                                   |
| `AppNavDrawer`     | module  | The drawer behind **Más** and `[☰]`                                                                                                                                                                                                                                                                                                                                       |
| `ThemeToggle`      | core    | Light/dark control in the top bar, compact (26px segments) from `md` up and 44px segments below it, where the touch floor applies                                                                                                                                                                                                                                          |
| `LangToggle`       | core    | `es` / `en` switch in the top bar                                                                                                                                                                                                                                                                                                                                          |
| (page hero)        | n/a     | Private-app page intro header, rendered by the workspaces _inside_ the content frame (not by the shell). The shared `AppPageHero` component was removed as dead code: listing pages now use a bare `h1` at the shared hero scale and detail pages use a route-local hero (e.g. `OrderDetailHero.tsx`) — see [interface-patterns.md](../../../design/interface-patterns.md) |

The cross-app redesign patterns the shell **hosts but does not own** — the adaptive `Modal`,
the single-primary sticky action bar, and the Chip-Eyebrow + Top-Accent section card — belong
to the design system and to the individual workspace FDDs, not to FRD-03.

---

## 5. Interactions & states

### 5.1 Sidebar collapse, hover-expand & persistence (FR-03-03 / FR-03-07)

- **Collapse toggle:** the `.app-sidebar-collapse-btn` beneath the account trigger toggles
  the sidebar state between `expanded` and `collapsed`. In the prototype its chevron rotates
  `180deg`; the **shipped** control swaps two distinct Lucide icons instead — `PanelLeftClose`
  (expanded) and `PanelLeftOpen` (collapsed) — with no rotation (§3.3).
- **Hover/focus-expand:** while collapsed, hovering or focusing into the rail grows it to
  `240px`. In the prototype this PUSHes the grid; **in the shipped shell it FLOATs** (overlays
  the content with a raised `z-index` + shadow, content stays put). Leaving the hover / blurring
  out returns it to the `64px` rail. Expansion is never hover-only — focus reveals it too.
- **Persistence:** only the **pinned** collapse choice persists (`localStorage["appShellSidebarExpanded"]`,
  default expanded, read after mount) and is reflected on the content column through
  `--sidebar-current-w` (the `useSidebarState` hook). The transient FLOAT state is not persisted.
  Reopening the app restores the last pinned state.
- **Label reveal:** when the rail expands (by toggle or hover), labels fade in with a slight
  delay (`opacity 180ms … 60ms`) so they don't pop before the width has grown.

### 5.2 Navigation & active state

- The current route's `app-nav-link` carries `is-active`; at most one collector nav row is active at a time. Hover applies the shared state-layer mix; focus shows `--focus-ring`.
- The breadcrumb chain updates per route (ancestors as links, current as plain text); at the
  root only the presentational title is shown.

### 5.3 Top-bar controls

- **Theme toggle:** light/dark; the workshop's decision keeps `localStorage["theme"]` with
  `default system`, synced with settings (implementation detail, not a shell-specific design rule).
- **Language toggle:** switches `es` ⇄ `en`; the routed locale segment drives copy.
- **Más and `[☰]`:** open the drawer.

### 5.4 Cross-cutting states

The shell is persistent chrome and has **no list/empty/error states of its own** — those
belong to the workspaces it frames. System-wide state rules live in
[states.md](../../../design/states.md) and
[ADR 0013](../../../design/decisions/0013-cross-cutting-state-system.md).

### 5.5 Motion

Shell motion is restrained and system-level — see [motion.md](../../../design/motion.md):

- Grid column animates on collapse / hover-expand (`220ms cubic-bezier(0.2,0,0,1)`).
- Sidebar width + padding animate (`200ms`); labels fade with a `60ms` delay. (The prototype
  also rotates the collapse chevron `200ms`; the shipped control swaps icons instead — §3.3.)
- **Reduced motion:** the prototype gates non-essential animation behind
  `@media (prefers-reduced-motion: reduce)`; the collapse/expand collapses to an instant or
  fade with no spring. Hover/press, focus, and the transform/opacity rule are inherited
  unchanged from the system.

---

## 6. Copy & voice

Voice is constant and tone is per-surface — see [ux-copy.md](../../../design/ux-copy.md). The
shell's copy is almost entirely **navigation labels**, which use the canonical glossary
(`pedido ↔ order`, `entrega ↔ delivery`, `tienda ↔ store`) — see
[glossary.md](../../glossary.md). Strings live in the shell namespace under
`src/i18n/locales/{es,en}/*.json`.

Key strings (es), by surface:

| Surface                | Tone              | String (es)                | i18n key (`appLayout`) |
| ---------------------- | ----------------- | -------------------------- | ---------------------- |
| Nav · orders           | glossary noun     | `"Pedidos"`                | `nav.purchases`        |
| Nav · dashboard        | glossary noun     | `"Resumen"`                | `nav.dashboard`        |
| Nav · deliveries       | glossary noun     | `"Entregas"`               | `nav.deliveries`       |
| Nav · stores           | glossary noun     | `"Tiendas"`                | `nav.stores`           |
| Nav · progression      | glossary noun     | `"Progreso"`               | `nav.progress`         |
| Nav · settings         | glossary noun     | `"Ajustes"`                | `nav.settings`         |
| Bottom bar, last item  | quiet, functional | `"Más"`                    | `nav.more`             |
| Collapse control label | quiet, functional | `"Contraer barra lateral"` | `sidebar.collapse`     |
| Expand control label   | quiet, functional | `"Expandir barra lateral"` | `sidebar.expand`       |

The top-bar title is the same `nav.*` label.

---

## 7. Responsive

Mobile-first; desktop is extra room. Breakpoint behavior is the system's — see
[interface-patterns.md → Responsive](../../../design/interface-patterns.md). The shell's
responsive story **is the desktop ⇄ mobile navigation transformation**:

- **Desktop (`≥1024px`):** the `.app-shell` becomes a two-column grid
  (`240px 1fr`); the `.app-sidebar` is `display: flex` and persistent; the top bar shows the
  breadcrumb chain, lang, and theme. Collapse / hover-expand (§5.1) is a desktop-only
  affordance.
- **Mobile / tablet (`<1024px`):** the sidebar is hidden; navigation is the bottom bar plus the
  drawer (§2.4).
- The content frame is full-width on mobile and constrained (`max-width`) on desktop; each
  workspace owns its own internal responsive collapse (e.g. tables → cards), not the shell.

---

## 8. Accessibility (FRD-03 specifics)

Baseline is WCAG 2.2 AA in both themes. System-wide a11y rules live in
[interface-patterns.md → Accessibility](../../../design/interface-patterns.md). What matters
specifically for the shell:

- **Sidebar is a landmark:** the sidebar is an `<aside>` with `aria-label`
  (`accessibility.primarySidebar` = `"Barra lateral principal"`), so assistive tech can jump
  to the chrome. The inner `<nav>` carries its own `aria-label`
  (`accessibility.mainNavigation` = `"Navegación principal"`).
- **Active route is announced, not color-only:** the active nav row carries an active
  semantic (`aria-current`) in addition to the accent state layer — status is never carried by
  color alone ([ADR 0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md)).
- **Collapse control is keyboard-operable and labelled:** the collapse button's accessible
  name is `sidebar.collapse` = `"Contraer barra lateral"` when expanded and `sidebar.expand`
  = `"Expandir barra lateral"` when collapsed (see §6), and it has a discernible state.
- **Hover-expand has a keyboard-equivalent:** expansion is not hover-only — focusing into the
  collapsed rail or toggling the collapse control reveals the labels (FR-03-04's intent that
  the experience never depends on hover).
- **Breadcrumb is real navigation:** ancestor crumbs are focusable links; the current segment
  is plain text, not a link.
- **Bottom bar and drawer:** the bar is a labelled `nav`; **Más** and `[☰]` expose the drawer's
  expanded state; the drawer manages focus, closes with the keyboard and returns focus.
- **One primary heading per view:** the top-bar title is presentational, leaving the single
  `h1` to `<main>` so the heading outline stays correct for screen-reader navigation.
- **Skip link:** a skip-to-content link targets `#main-content` (`AppLayout`). Known gap: its
  copy `"Saltar al contenido"` is a hardcoded Spanish literal, not an i18n key, so it does not
  switch to `en`.

---

## 9. Sources & provenance

- **Prototype:** [`./prototype/collector-app-shell.html`](./prototype/collector-app-shell.html)
  (self-contained; opens standalone in light + dark; default palette Velvet; renders the full
  shell — `.app-shell`, `.app-sidebar`, `.app-nav-link`, `.app-sidebar-collapse-btn`,
  `.app-topbar`, plus the bottom bar and the drawer below `1024px`).
- **System rules:** [`docs/design/`](../../../design/README.md) — interface-patterns (the
  normative collector app shell), visual-foundations, tokens-css, components, motion, states,
  ux-copy, and ADRs
  [0003](../../../design/decisions/0003-demo-decisions.md),
  [0006](../../../design/decisions/0006-color-blindness-icon-label-contract.md),
  [0011](../../../design/decisions/0011-mobile-detail-secondary-actions.md),
  [0012](../../../design/decisions/0012-account-destructive-action-styling.md), and
  [0013](../../../design/decisions/0013-cross-cutting-state-system.md) and
  [0049](../../../design/decisions/0049-orders-home-and-figures-match-their-list.md).
- **Functional contract:** [`frd-03-collector-app-shell.md`](./frd-03-collector-app-shell.md)
  and its linked blueprint.
- **Workshop raw material (historical):** distilled from the redesign subproject; see git history. This FDD + the
  prototype are the durable record of the shell.
