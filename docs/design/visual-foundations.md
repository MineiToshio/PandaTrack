# Visual Foundations

This document is the source of truth for the PandaTrack **Velvet** visual foundations: the theme model, the semantic color tokens, typography, spacing, border radius, surfaces and elevation, gradients, and the rules that hold the system together. Every value here is normative. Components consume the semantic tokens defined below — never hardcoded colors, sizes, or radii. The literal CSS-variable declarations (the `oklch(...)` values) live in [`tokens-css.md`](tokens-css.md) and in `src/app/globals.css`; this file documents the contract, the intent, and the durable reasoning.

## Number and currency formatting

**Canonical number layout is locale-INDEPENDENT: period (`.`) decimal + comma (`,`) thousand
separators** — `1,240.00`, never `1.240,00`. This is the US/Peru convention and applies regardless
of the user's UI language. The one exception is **form inputs**, which stay ungrouped so the raw
value round-trips through the parser (see "Decimal inputs" below).

### Monetary amounts

- All monetary **display** goes through the helpers in `src/lib/currency.ts`:
  - `formatAmount(minorUnits, currencyCode)` → `{value} {code}` (e.g. `888.50 USD`, `43,000 CLP`)
  - `formatAmountSymbolOnly(minorUnits, currencyCode, locale)` → `{symbol}{value}` (e.g. `$496.00`, `S/ 51,248.00`)
  - `formatAmountWithSymbol(...)` → `{symbol}{value} {code}` when the symbol is ambiguous (e.g. `$496.00 USD`)
  - `formatAmountSymbolOnlyCompact(minorUnits, currencyCode, locale)` → an **abbreviated** headline for space-constrained containers (e.g. a donut center): `S/ 234.3K`, `$1.2M`. Below `1000` major it keeps the exact value (`$888.50`); at/above it, it uses K/M/B/T compact notation with at most one decimal, so the string width stays bounded and always fits. Always pair it with the full `formatAmountSymbolOnly` value as a hover `title` so the exact amount stays reachable. Use it **only** where full grouping would overflow — never for list rows, table cells, or KPI tiles, which show the full grouped value.
- All three full-layout display helpers force `"en"` locale + `useGrouping: true` in `Intl.NumberFormat`, so the
  decimal is always a period and thousands are grouped with commas, regardless of UI language. Large
  aggregates (dashboard totals, store totals) therefore stay readable.
- **Inputs are the exception:** `formatCentsForInput(minorUnits, currencyCode)` prefills form fields
  **without** grouping (a comma would break the currency-aware parser). Counts shown next to money
  (dashboard KPI tiles) use `Number#toLocaleString("en")` so they group the same way.
- The `locale` argument to the symbol variants is used only to resolve the currency's narrow symbol (e.g. `S/` for PEN in `es`); it does **not** affect the number layout.

#### Storage vs presentation (decimals per currency)

- **Storage is uniform:** every money value is persisted as an integer minor unit scaled `×100` for **every** currency, so FX arithmetic stays internally consistent and no data migration is needed.
- **Presentation follows the ISO 4217 exponent.** `getCurrencyDecimals(currencyCode)` returns the fraction-digit count each currency shows and accepts: `0` for zero-decimal currencies (CLP, JPY, KRW in the catalog) and `2` for the rest. The formatters above read this, so `43,000 CLP` renders with no decimals while `888.50 USD` keeps two.
- A whole-major amount for a zero-decimal currency always lands on a multiple of `100` in minor units; `isWholeMajorAmount(minorUnits)` checks this and backs the input, parser, and server-validation rules below.

### Decimal inputs (prices, payment amounts)

- Use `type="text" inputMode="decimal"` for price and payment inputs — **not** `type="number"`.
  - `type="number"` renders the value using the OS locale (comma in Spanish/European) which conflicts with the period standard.
  - `type="text" inputMode="decimal"` keeps display under our control while still showing the numeric keyboard on mobile.
- Keep text editable while typing with `sanitizeDecimalInput(value, currencyCode)` or `sanitizeRateInput(value)` from `src/lib/decimalInput.ts`. Keep malformed or overprecise values visible for correction. Never truncate or strip arbitrary characters.
- Parse the complete value with `parseDecimalToMinorUnits(value, currencyCode)` for money or `parseRateInput(value)` for rates. Accept one decimal comma or point within the allowed precision (six places for rates). Accept groups of three with a decimal point (`1,234.50`). Reject ambiguous amounts (`1,234`) and fractions in whole-unit currencies.
- Validate with `isValidPositiveDecimal(value, currencyCode)` from the same module before submitting — rejects empty, zero, trailing-dot (`"25."`), non-numeric values, and any decimal for zero-decimal currencies.
- **Validation order**: client-side first (immediate field error, no server round-trip), server-side second (Zod schema as safety net against bypassed JS). Zero-decimal currencies additionally get a `superRefine` "whole major amount" rule in `orderValidation`/`deliveryValidation` (the `*_FRACTIONAL_SUBUNITS` codes). Never rely on server validation alone for user-facing feedback.
- **Never** format a number with `toLocaleString()` or `Intl.NumberFormat` without explicitly passing `"en"` as the locale.

### Ratings and other decimals

- Use `.toFixed(1)` or `.toFixed(2)` for display — these always produce period-separated output.
- Do not pass them through `Intl.NumberFormat` with a non-`"en"` locale.

## Color System

### Theme model

Light and dark are **siblings, not inversions.** Every token has an independently calculated value for each mode. There are no tokens that "flip" and there is never a `filter: invert(1)`. The two modes are designed to feel like the same product viewed under different light, not like a photo and its negative.

Two hard constraints anchor the whole palette:

- **Never pure black or pure white.** The light canvas is a warm lead-violet "old letter paper", not hospital white; the dark canvas is a deep night blue-violet, not `#000`. `--text-on-accent` is near-white with a faint chroma in light mode and violet ink in dark mode.
- **WCAG 2.2 AA is inviolable** for every foreground/background pair. Body, labels, and chip text meet ≥4.5:1; UI components, focus rings, and functional borders meet ≥3:1; text over `--accent` targets ≥4.5:1. `--text-muted` is held to 4.5:1 even at 12–13px so that timestamps and helper text stay legible at the smallest sizes the system renders.

The theme toggle exposes **only `light` and `dark`** — there is no separate "system / auto" token set; the two values above are the entire surface.

### The Velvet palette

**Velvet is the default palette.** It is a nocturnal atelier: deep violet in light (a lead-violet canvas with the feel of antique letter paper) and a night blue-violet in dark. The character is "collectible / hobby warmth" — premium and elegant without being childish or clinical.

The Velvet base hue is approximately **h≈285 in light** and **h≈265 in dark** for surfaces and text, with the accent landing at **h≈290** in both modes.

Four alternative palettes share the **exact same semantic token names** and differ only in their values:

| Palette    | Character                              |
| ---------- | -------------------------------------- |
| **Velvet** | Premium "elegant night" — **default**  |
| Lilac      | Cheerful diary without losing elegance |
| Plum       | Editorial boutique with presence       |
| Lagoon     | Analytical calm, dashboard-leaning     |
| Forest     | Sustainable / herbarium / collected    |

Switching palette changes token _values_, never token _names_. Status colors do **not** change with the palette (see below). All contrast and usage rules in this document apply to every palette; Velvet is documented as the reference set.

### Semantic tokens

The literal `oklch(...)` values for every token (light and dark) live in [`tokens-css.md`](tokens-css.md) and `src/app/globals.css`. Below is the contract: what each token means, where it is allowed, and where it is banned. Velvet values are quoted inline where they carry meaning; treat the CSS mirror as authoritative for the exact numbers.

#### Surfaces

| Token                | Velvet light                 | Velvet dark                  | Use                                                                                                                                                                                                                                     |
| -------------------- | ---------------------------- | ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--background`       | `oklch(93% 0.020 285)`       | `oklch(10% 0.028 265)`       | Root app canvas. Never inside cards or sub-surfaces.                                                                                                                                                                                    |
| `--surface`          | `oklch(96.5% 0.014 285)`     | `oklch(13% 0.028 265)`       | **Container / recessed** surface: a panel whose children are themselves cards, a card whose content is chiefly controls, a well inset into an elevated card. Never a leaf card sitting on the canvas. Never as an accent.               |
| `--surface-elevated` | `oklch(95% 0.016 285)`       | `oklch(16% 0.030 265)`       | **Raised** surface: the default fill for anything that sits directly on the canvas (list card, table shell, detail hero, KPI tile, wizard step), for overlay chrome (sheet, drawer, popover, modal panel), and for inputs and controls. |
| `--surface-overlay`  | `oklch(8% 0.020 285 / 0.55)` | `oklch(4% 0.020 265 / 0.65)` | Only the modal scrim, sheet backdrop, command-palette overlay. Never as a content background.                                                                                                                                           |

#### Choosing between `--surface` and `--surface-elevated`

The two are **not** a plain low/high pair, because their relative lightness swaps between modes: in light `--surface` (96.5% L) is _lighter_ than `--surface-elevated` (95% L, the deliberate paper-overlap), while in dark `--surface-elevated` (16% L) is _lighter_ than `--surface` (13% L). So "elevated" cannot be read as "always one step up". What is stable is each token's **distance from whatever it sits on**, and that is what the choice is made on:

| Fill sitting on…                        | Light ΔL | Dark ΔL | Reads as              |
| --------------------------------------- | -------- | ------- | --------------------- |
| `--surface` on `--background`           | +3.5     | +3      | flat in dark          |
| `--surface-elevated` on `--background`  | +2.0     | +6      | raised in both        |
| `--surface-elevated` inside `--surface` | −1.5     | +3      | distinct sub-level    |
| `--surface` inside `--surface-elevated` | +1.5     | −3      | recessed well in dark |

A **+3 ΔL on the near-black dark canvas is at the threshold of perception**, and `--border` flattens in dark too (see [states.md](states.md)), so a leaf card filled with `--surface` loses its edges entirely in dark mode. Measured against the dark canvas the fill-to-fill ratio is `1.023:1` for `--surface` versus `1.061:1` for `--surface-elevated`, roughly a threefold difference in the part of the signal the eye actually has to work with. In light the same two land at `1.111:1` and `1.064:1`, both plainly visible and both backed by a `--border` that still carries contrast there, which is why the dark measurement is the one that decides.

Apply in this order:

1. **Sits directly on the page canvas → `--surface-elevated`.** List card, table shell, detail hero, KPI tile, section card, wizard step, empty state, sidebar. This is the default in the authenticated app.
2. **Is a panel that holds its own sub-cards → `--surface`.** This keeps the `background → surface → surface-elevated` ladder monotonic in dark and gives the sub-cards something to read against. Canonical implementation: `DashboardZoneCard` (zone panel on `--surface`, its chart cards and micro-stat tiles on `--surface-elevated`).
3. **Is a card whose content is chiefly inputs or controls → `--surface`.** Inputs, selects, secondary buttons, and chips all fill with `--surface-elevated`; their container must therefore drop to `--surface` (`<Card variant="outlined">`) or the control dissolves into it.
4. **Is a well recessed into an elevated card → `--surface`.** Inline form band, image well, toggle knob, calendar day cell.
5. **Is overlay chrome → `--surface-elevated`,** always: modal panel, sheet body, right drawer, popover, dropdown.

**Anti-pattern:** a leaf card on the canvas filled with `--surface`. It is nearly invisible in dark mode. Rules 1 and 3 do not conflict: rule 3 is about a container that must let its controls read, rule 1 about a card that must let itself read against the canvas. When a card would qualify for both, it is a form card and rule 3 wins.

There is intentionally no `--surface-warm` token: `--surface` is already a warm lead-violet, an extra warm surface would be imperceptible and would break the `background → surface → surface-elevated` ladder. When a sub-card needs warm differentiation, mix the accent into the surface (`color-mix(in oklch, var(--accent-warm) 14%, var(--surface))`).

#### Borders

| Token             | Role                                                                                                                                                            |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--border`        | **Decorative** divider, card outline, idle input. Low contrast (~1.5–1.7:1). Never the sole functional separation between two semantic zones.                   |
| `--border-strong` | **Functional**, ≥3:1. Focused input pre-ring, separator between semantic zones, avatar-fallback border, any border that carries meaning. Never pure decoration. |

If a border must do real separating work, escalate from `--border` to `--border-strong`.

#### Text

| Token              | Role                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--text-primary`   | Body, headings, central dashboard numbers, the label of a focused input. Never for secondary metadata.                                                                                                                                                                                                                                 |
| `--text-secondary` | Subtitles, field labels, short descriptions, breadcrumbs. **Code identifiers (`PT-XXXXXX` and derivatives) live here** — they are the outdoor-critical case and need the higher contrast (see [ADR 0007](decisions/0007-text-muted-outdoor-code-mono-reassignment.md)). Use only when a nearby `--text-primary` defines the hierarchy. |
| `--text-muted`     | Timestamps, uppercase eyebrows, helper text 11–13px, non-identifier inline mono. Holds **4.5:1 even at 12–13px**. Never for primary body, the first visible label of a field, or code identifiers (those go in `--text-secondary`).                                                                                                    |
| `--text-on-accent` | Foreground over solid accent fills (primary CTA, accent-solid badge, selected day/check) and the existing solid status controls. Near-white in light, dark violet ink in dark. Never use it over a translucent accent tint; tinted chips and selected navigation keep `--accent` text.                                                 |

`--text-on-accent` is `oklch(99% 0.005 285)` in light and `oklch(15% 0.02 290)` in dark. The dark ink preserves the bright Velvet accent used by links, progress bars, toggles, and selected states while making solid controls legible. This replaces the former near-white-in-dark exception: AA has no exception for the primary CTA. Components consume the token; nothing hardcodes `text-white`. See [ADR 0041](decisions/0041-solid-accent-foreground-contrast.md) for the alternatives and consumer review.

##### Primary button contrast contract

The shared `Button` recipe uses `--accent` for the fill and `--text-on-accent` for text. Hover and active paint a `--text-primary` overlay using `--state-hover-mix` / `--state-pressed-mix` (light 6% / 12%, dark 8% / 14%). Its `::after` covers both the fill and the label; calculate both composites, not just text against an altered fill. The guard also checks an uncovered label in case content stacking changes.

| Theme | Text, rest | Text, hover | Text, active | Fill / canvas, rest / hover / active | Focus / canvas |
| ----- | ---------- | ----------- | ------------ | ------------------------------------ | -------------- |
| Light | 7.62:1     | 7.15:1      | 6.67:1       | 6.37 / 6.73 / 7.11:1                 | 3.46:1         |
| Dark  | 7.73:1     | 7.08:1      | 6.28:1       | 8.08 / 8.67 / 9.14:1                 | 3.84:1         |

These are full-precision OKLCH-to-sRGB calculations with channel clipping, then sRGB alpha compositing and WCAG relative luminance. They are reference calculations, not screenshot pixel measurements; browser gamut mapping and rasterization can differ slightly. The primary text minimum is 4.5:1 and fill/focus minimum is 3:1 on each of `--background`, `--surface`, and `--surface-elevated`. `src/test/primary-button-contrast-guard.test.ts` reads `globals.css` and the actual shared primary and destructive button recipes to enforce those thresholds in both themes, including hover and active.

Destructive button text also passes in every guarded state: light 5.48 / 5.28 / 5.07:1 and dark 6.81 / 6.20 / 5.50:1 (rest / hover / active). These results do not extend to the light solid warning/success overrides, whose pre-existing contrast limitations are recorded in ADR 0041.

The legacy `--eyebrow-bg` is a 35% accent tint over the canvas. Its `--eyebrow-fg` alias uses `--text-primary` (8.00:1 light, 9.98:1 dark), not `--text-on-accent`, which is reserved for solid fills. `--accent` itself would yield only 3.61:1 light and 4.40:1 dark on this tint. The Tailwind `--color-eyebrow-fg` alias remains intact, and the same contrast guard covers this pair in both themes.

Native disabled buttons keep `--text-muted` on `--surface-elevated`, `--border`, and no shadow or opacity (6.17:1 light, 5.76:1 dark text). Inactive controls are exempt from WCAG contrast minima; their subdued treatment stays separate from the enabled CTA. Existing disabled anchors retain the primary pair because their recipe only applies `aria-disabled` pointer/opacity rules.

#### Accents

| Token           | Velvet light          | Velvet dark           | Role                                                                                                                                                                                                                                                                                                 |
| --------------- | --------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--accent`      | `oklch(46% 0.20 290)` | `oklch(74% 0.19 290)` | Primary CTA, primary link, focus-ring base, progress bar, avatar fallback (14% bg tint / 28% border tint). Never category icons or non-interactive decoration.                                                                                                                                       |
| `--accent-warm` | `oklch(64% 0.20 22)`  | `oklch(80% 0.15 25)`  | **Decorative only.** Achievement halo, "accent soft" chip tint, and the dashboard micro-stat **icon-tile** (soft-tint circle with a warm Lucide glyph inside — see [ADR 0005](decisions/0005-dashboard-microstat-icon-tile.md)). Never text over `--background`, never a CTA, never a metric figure. |
| `--accent-cool` | `oklch(58% 0.10 215)` | `oklch(74% 0.11 215)` | **Icon color only, always with an adjacent label** ([ADR 0006](decisions/0006-color-blindness-icon-label-contract.md)): category Lucide icons, and inline info when it coexists with `--accent`. Never a background, border, text color, CTA, focus, semantic status, or icon-only-without-label.    |

`--accent-warm` cannot carry small text on the light canvas (it fails AA there across palettes), which is exactly why it is reserved for non-text decoration. The metric figure it "owns" (the dashboard slot for upcoming payments) is rendered in `--text-primary` with a warm icon-tile decorator, not in warm color.

`--accent-cool` (a soft blue-grey, h215) lives close to `--info` (h245) in normal trichromatic vision but collapses to the same region under deuteranopia/protanopia. Moving the hues does not fix this; the robust mitigation is structural — see the color-blindness contract below.

#### Status (shared across all palettes)

| Token           | Velvet light          | Velvet dark           | Meaning                                                                                                                                                                                                                          |
| --------------- | --------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--success`     | `oklch(58% 0.15 152)` | `oklch(74% 0.16 152)` | Confirmed payment, completed delivery, achievement chip, success toast. Never non-semantic decoration.                                                                                                                           |
| `--warning`     | `oklch(70% 0.16 75)`  | `oklch(82% 0.15 75)`  | Overdue payment, "N days late". Never "waiting without urgency" (that is `--info`).                                                                                                                                              |
| `--destructive` | `oklch(54% 0.21 25)`  | `oklch(70% 0.18 25)`  | Delete confirmation, error feedback, destructive toast. Never decoration or "attention without risk".                                                                                                                            |
| `--info`        | `oklch(58% 0.14 245)` | `oklch(78% 0.13 245)` | "Pending, no urgency" — **chip always carries a `clock` icon + a text label** ([ADR 0006](decisions/0006-color-blindness-icon-label-contract.md)), neutral inline notice. Never a CTA, focus, category icon, or color-only chip. |

`--info` sits at **h245** (a franker blue) specifically to read distinctly from `--accent-cool` (h215) in normal vision. Status tokens are identical across all five palettes.

**Chip recipes.** Status chips are built with `color-mix`, not bespoke colors:

```css
background: color-mix(in oklch, var(--success) 14%, var(--background));
border: 1px solid color-mix(in oklch, var(--success) 28%, var(--background));
color: var(--success-chip-text); /* light: dedicated chip-text alias; dark: the status base token */
```

In light mode the base status color does not reach 4.5:1 on a 14% chip, so each status has a darker `--{status}-chip-text` alias for light; in dark the chip text is the base status token. These aliases are also shared across all palettes.

##### Status color as text

**`--{status}-chip-text` is the status TEXT token. The `-chip-` in its name records the first thing that needed it, not the only thing allowed to use it.** Any status-coloured string — a chip label, a line of copy in a dense row, an inline note — takes the alias. The base token is a fill and a border colour, and against `--surface` in the light theme it is nowhere near AA as text:

| pair (light, on `--surface`) | ratio      |
| ---------------------------- | ---------- |
| `--warning`                  | **2.46:1** |
| `--warning-chip-text`        | 8.42:1     |
| `--info`                     | **3.83:1** |
| `--info-chip-text`           | 8.06:1     |

Dark needs no alias for the same reason it never did — the base tokens land above 10:1 there, which is why `globals.css` collapses each alias to its base under the dark theme.

**The suite now catches the TOKEN, and still cannot catch the CONTRAST.** Both halves of this trap were walked into on the same feature ([ADR 0030](decisions/0030-arrival-window-shown-at-declared-granularity.md)): once with `--info` and once with `--warning`, and flipping the shipped line back to the raw token left all 3183 tests green. `design-token-guard`'s third scan closes that: it fails on `[color:var(--{warning,info,success,destructive})]` anywhere under `src/**/*.{ts,tsx}`, with a **zero budget** against an explicit per-file map of the pre-existing debt (46 files, 100 hits at the time of writing). The map is exact and self-verifying — a new hit in a listed file fails as loudly as one in a fresh file, a fixed file must be lowered or removed, and an entry whose file is gone fails rather than rotting into a rubber stamp — so the number can only go down.

What it does NOT do is compute a ratio. It knows which token is the text one; it cannot tell you whether a new colour pairing is readable, and it says nothing about a status colour applied through `style={{ color: … }}` or a CSS file. **Measure before you pair, and add the measurement to the entry if you exempt something.** The `-chip-` in the alias name is the only thing standing between a status colour and a 2.5:1 label.

**A chip does not exempt itself by carrying its own wash.** A 12% fill of the same hue lifts nothing: the orders list ran raw labels on their own washes at 2.23:1 (`--warning`), 3.33:1 (`--info`) and 3.14:1 (`--success`), against 7.62 / 7.00 / 6.13 with the alias. Tone and label colour are separate decisions — `warning`-toned is a statement about the tone, never a licence for the raw token on the label.

#### Medal rarity

FRD-12's medals use the five-grade print-run vocabulary fixed by [ADR 0036](decisions/0036-medal-rarity-visual-system.md): **normal, primera edición (first-print), edición limitada (limited), holográfica (holo), firmada (signed)**, ascending in rarity. ADR 0036 froze the vocabulary and the "no strong motion on the dashboard" rule but left the token values open; this section closes that gap. `--rarity-*` is a **new token family**, not a reuse of `--accent`/`--accent-warm`/`--accent-cool` (those keep their existing, narrower contracts), because a rarity ring has to stay visually distinct from status and accent color at a glance, on a component that already carries its own accent usage nearby (the album card, the dashboard tile).

Each grade owns two tokens: a **ring** (the medal artwork's border/graphic treatment; also the base for the chip fill and border via the same `color-mix` recipe status chips use) and a **chip-text** alias (the rarity label's text color). The ring is picked first, chosen for contrast against `--surface-elevated` (medal artwork sits on a card, per the [surface selection rules](#choosing-between---surface-and---surface-elevated) above); the chip-text alias is then solved for AA against the ring's own 14%-mixed chip background, exactly mirroring the `--{status}-chip-text` pattern already established for status. In dark mode the ring itself clears AA as chip text (same reason the dark status tokens need no alias, see "Status color as text" above), so **dark chip-text is the ring token itself**, no separate dark literal.

| Grade                  | Ring, Velvet light     | Ring, Velvet dark     | Chip-text, Velvet light | Chip-text, Velvet dark |
| ---------------------- | ---------------------- | --------------------- | ----------------------- | ---------------------- |
| `--rarity-normal`      | `oklch(48% 0.02 285)`  | `oklch(72% 0.02 265)` | `oklch(46% 0.02 285)`   | alias of the dark ring |
| `--rarity-first-print` | `oklch(50% 0.15 92)`   | `oklch(78% 0.14 92)`  | `oklch(46% 0.13 92)`    | alias of the dark ring |
| `--rarity-limited`     | `oklch(46% 0.035 230)` | `oklch(74% 0.03 235)` | `oklch(46% 0.035 230)`  | alias of the dark ring |
| `--rarity-holo`        | `oklch(50% 0.17 265)`  | `oklch(76% 0.16 268)` | `oklch(47% 0.15 265)`   | alias of the dark ring |
| `--rarity-signed`      | `oklch(48% 0.18 48)`   | `oklch(76% 0.16 48)`  | `oklch(47% 0.16 48)`    | alias of the dark ring |

Reasoning behind the five hues, low to high: **normal** stays a near-neutral echo of the base Velvet hue (matte, no seal, per ADR 0036 §2 — deliberately the least chromatic grade, close to `--text-secondary`'s hue without being a literal alias, since `--border-strong` in dark mode is a translucent `rgba()` and cannot serve as a solid OKLCH ring). **First-print** is a franker gold (h92) kept clear of `--warning` (h75); **limited**'s engraved-metal read comes from a low-chroma cool hue (h230) that stays legible as "silver" rather than a status color because its chroma (0.03-0.035) is a third of `--info`/`--accent-cool`'s. **Holo** sits at h265-268, between `--accent` (h290) and `--accent-cool` (h215), at high chroma for the iridescent read the ADR describes. **Signed**, the top grade, is a warm copper (h48) deliberately pushed clear of both `--destructive` (h25) and `--accent-warm` (h22) so a collector never reads "signed" as an error or decorative-accent color.

**Chip recipe** (identical formula to the status chips above, parametrized by grade):

```css
background: color-mix(in oklch, var(--rarity-{grade}) 14%, var(--background));
border: color-mix(in oklch, var(--rarity-{grade}) 28%, var(--background));
color: var(--rarity-{grade}-chip-text); /* light: dedicated alias; dark: the ring token itself */
```

The ring/border on the medal artwork slot itself consumes `var(--rarity-{grade})` directly (e.g. `border-color` or a `box-shadow` ring), not the chip recipe.

**Measured ratios** (WCAG 2.2, computed by converting each OKLCH pair to sRGB relative luminance; script and raw output kept for this change, not committed):

| Grade       | Ring vs `--surface-elevated` (light) | Ring vs `--surface-elevated` (dark) | Chip-text vs 14%-chip-bg (light) | Chip-text vs 14%-chip-bg (dark) |
| ----------- | ------------------------------------ | ----------------------------------- | -------------------------------- | ------------------------------- |
| normal      | 5.66:1                               | 7.83:1                              | 4.77:1                           | 7.49:1                          |
| first-print | 5.14:1                               | 9.70:1                              | 4.73:1                           | 9.10:1                          |
| limited     | 6.08:1                               | 8.48:1                              | 4.66:1                           | 8.07:1                          |
| holo        | 5.36:1                               | 8.57:1                              | 4.71:1                           | 8.14:1                          |
| signed      | 6.03:1                               | 8.52:1                              | 4.79:1                           | 8.12:1                          |

All ten pairs clear the thresholds this system holds itself to: **≥3:1** for the ring as a graphic element carrying information, **≥4.5:1** for the chip-text. The 14%/28% chip border itself is decorative framing exactly like the status chip border (documented "Decorative... never the sole functional separation" for `--border`), not the rarity signal on its own — **the rarity label's text is**, per the next paragraph.

**Color is never the only rarity signal.** Per [ADR 0006](decisions/0006-color-blindness-icon-label-contract.md) (extended to medal rarity by [ADR 0036](decisions/0036-medal-rarity-visual-system.md) §3), every medal shows its grade as a text label next to the ring/chip, on every surface, with no exception — a five-grade gradient is at least as hard to tell apart by color alone as the two-hue case ADR 0006 was written for. The `oklch(...)` values above are declared here as the contract and are now applied verbatim in `src/app/globals.css`, shipped with the medal album (FRD-12, WO-05).

#### Rank bands

The rank ladder (conquered, current, locked, top/cima) needs a state ramp, but no new brand color: every state maps onto a role this system already defines, so `--rank-band-*` is a **pure alias family**, declared once (not per theme) because each aliased token is already theme-aware.

| Token                        | Aliases                    | Why                                                                                                                                                                                     |
| ---------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--rank-band-conquered`      | `var(--success)`           | A reached rank is exactly the "achievement chip" use case `--success` already documents.                                                                                                |
| `--rank-band-conquered-text` | `var(--success-chip-text)` | Reuses the existing status chip-text alias verbatim (light dedicated value, dark = base, already theme-aware).                                                                          |
| `--rank-band-current`        | `var(--accent)`            | The "you are here" step is the same role `--accent` already plays for a progress bar; the node reuses the existing `.state-selected` recipe (`tokens-css.md` §6) rather than a new one. |
| `--rank-band-current-text`   | `var(--text-primary)`      | Selected items keep body text color; selection reads from fill + border, not from a tinted label (matches `selected` in the state-layer table above).                                   |
| `--rank-band-locked`         | `var(--border)`            | A future, unreached rank is exactly `.state-disabled`'s existing border role.                                                                                                           |
| `--rank-band-locked-text`    | `var(--text-muted)`        | Same `.state-disabled` recipe's text role; never `opacity`.                                                                                                                             |
| `--rank-band-top`            | `var(--accent-warm)`       | The ladder's ceiling is a decorative highlight, the same role `--accent-warm` already plays for the achievement halo. Ring/halo only, never text (see the accents table above).         |
| `--rank-band-top-text`       | `var(--text-primary)`      | `--accent-warm` cannot carry text (documented above); the top rank's label stays `--text-primary` like every other rank name.                                                           |

**Measured ratios** confirm every reused pairing still clears its threshold in this new context:

| Pairing                                                  | Light   | Dark    | Threshold |
| -------------------------------------------------------- | ------- | ------- | --------- |
| `--rank-band-conquered` ring vs `--surface-elevated`     | 3.45:1  | 8.98:1  | ≥3:1      |
| `--rank-band-conquered-text` vs its 14%-mixed chip bg    | 5.45:1  | 8.54:1  | ≥4.5:1    |
| `--rank-band-current` ring vs `--surface-elevated`       | 6.77:1  | 7.62:1  | ≥3:1      |
| `--rank-band-current-text` vs the `.state-selected` fill | 12.59:1 | 15.63:1 | ≥4.5:1    |
| `--rank-band-locked-text` vs `--surface-elevated`        | 6.17:1  | 5.76:1  | ≥4.5:1    |
| `--rank-band-top` ring vs `--surface-elevated`           | 3.20:1  | 9.15:1  | ≥3:1      |

`--rank-band-locked`'s border itself is decorative framing (like `--border` everywhere else in this system), so it is not held to 3:1 on its own; the lock state is read from the muted label and (per ADR 0006's contract, extended by ADR 0036) an adjacent lock icon, not from the border alone.

`--rank-band-*` is declared in `src/app/globals.css`, once rather than per theme, and shipped with the `Progreso` section's rank ladder. `RankLadder` consumes it for the rung's leading band strip and its state labels; `RankEmblem` keeps only the `*-text` half, for the numeral it falls back to off the ladder. The emblem itself stopped consuming the ring half on 2026-08-26, when the plate around the artwork was removed: the ladder's state now lives in the rung's own chrome and words, never as a ring on the art (see `components.md` -> `RankEmblem`).

**`--locked-art-filter`** (§5c of `globals.css`) is the sibling token that recipe left behind: the `filter` a rank emblem or a medal is drawn with while it is not earned. It is a token and not a utility class for one reason — the recipe has to differ per theme, and a `filter` is a thing no colour variable can carry. Both values express the same idea against two grounds: saturation gone, **contrast kept**, so the piece reads as raw metal rather than as a washed-out smudge. Dropping the contrast, or dimming with `opacity`, is what made the previous `grayscale(1) opacity(.6)` look dead. It is never the only carrier of the state (`ADR 0006`): the word `"Bloqueado"`, a padlock chip, or both, always sit with it.

#### Focus and state layers

| Token / state  | Recipe                                                                                                                                                                                                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--focus-ring` | Accent-derived ring (`oklch(46% 0.20 290 / 0.7)` light, `oklch(74% 0.19 290 / 0.65)` dark). Outline of any `:focus-visible`. Never a fill, never on `:hover`. Alpha is composited against the adjacent surface before checking 3:1. |
| `hover`        | `color-mix(in oklab, var(--text-primary) 6%, transparent)` (light) / `8%` (dark), applied as an overlay above the control surface.                                                                                                  |
| `pressed`      | `color-mix(in oklab, var(--text-primary) 12%, transparent)` (light) / `14%` (dark), replacing the hover layer during `:active`.                                                                                                     |
| `selected`     | bg `color-mix(in oklch, var(--accent) 14%, var(--surface))`, border `color-mix(in oklch, var(--accent) 28%, var(--surface))`. Active filter chip, active sidebar item, selected list option.                                        |
| `disabled`     | text → `var(--text-muted)`, border → `var(--border)`. **Never `opacity`.** Low contrast is achieved with semantic tokens, not a global `opacity:.5`.                                                                                |

> **Color-space policy for this table.** `hover` and `pressed` mix the **neutral** `--text-primary`,
> so they use `in oklab` — same rule as any other neutral mix (an `oklch` mix on a low-chroma
> neutral drifts the hue toward pink; see the guard note under [tokens-css.md](tokens-css.md#css-variable-contract-velvet-design-system)).
> `selected` mixes the **brand** `--accent` and stays in `oklch`. This applies regardless of
> whether the mix is opaque or translucent (mixed toward `transparent`, as `hover`/`pressed` are):
> the automated regression guard (`src/test/design-token-guard.test.ts`) only flags **opaque**
> neutral `oklch` mixes, because that is the narrower, zero-false-positive check it can run
> mechanically — not because translucent neutral mixes are exempt from the rule. The literal
> recipes live in [tokens-css.md § 6](tokens-css.md#6-state-layers-reusable-color-mix-recipes).

### Categorical palette

There is **no categorical palette** in the system (see [ADR 0004](decisions/0004-categorical-palette-removal.md)). Category identity is carried by **Lucide icons in `--accent-cool` with an adjacent label**, not by per-category colors. Carrying unused color tokens would be visual and technical debt and would tempt accidental decorative use.

### Chart series colors

Charts do ship: the dashboard's "Tendencias" section renders four line charts (see [interface-patterns.md § 16](interface-patterns.md)), and the collection zone renders donuts and bars. They take their series colors from the **existing semantic tokens** — `--accent`, `--accent-cool`, `--warning`, `--success` — and introduce no `--chart-*` set.

In the **trend charts**, nothing here is a category:

- Three of the four trend charts are **single-series** (gasto por mes `--accent`, comprometido por mes `--accent-cool`, deuda viva `--warning`). A single line has nothing to be distinguished from, so its color is a section-identity choice, not an encoding.
- Only **pedidos hechos vs llegados** puts two series in one plot (`--accent` vs `--accent-cool`), and two is a contrast, not a scale.
- Each chart is self-contained in its own card, so the **same accent repeating across separate cards is deliberate**, not a category collision: `--accent` means "spend" in one card and "placed" in another, and the two are never read against each other.

The **collection zone is the exception, and it is a known deviation.** `CATEGORY_COLORS` in `DashboardCollectionZone.tsx` is a four-color categorical palette (`--accent`, `--accent-cool`, `--accent-warm`, `--success`) assigned **by rank** — `CATEGORY_COLORS[index]` over a list sorted by value, with a long tail folded into a neutral "other". Two consequences worth naming rather than leaving to be rediscovered:

- It is the improvised categorical set ADR 0004 says should be designed from scratch, so it is debt, not precedent. Do not copy it into a new chart.
- Assigning color by rank means **color does not follow the entity**: when one product type overtakes another, the two swap colors, and a reader comparing two dashboard visits sees the same hue meaning different things. The fix, when this is picked up, is to key color off a stable property of the category rather than its position in a sorted list.

ADR 0004's forward-looking clause is unchanged and still governs: the day a single plot needs **N mutually distinguishable categories**, a fresh `--chart-1…N` set is to be **designed from scratch** with proper data-viz calibration (perceptual uniformity, color-blind safety, ordered sequences), not improvised from the accents above and not revived from any historical reserve. Until then, color in a chart still obeys the system rule that meaning never rests on hue alone: every series carries a text legend, a direct value label, or a hover tooltip naming it ([ADR 0006](decisions/0006-color-blindness-icon-label-contract.md)).

## Typography

### Families

| Family                  | Token            | Role                                                                        |
| ----------------------- | ---------------- | --------------------------------------------------------------------------- |
| Inter Variable          | `--font-sans`    | Body, UI, forms, controls, lists, tables — every tier at or below Subtitle. |
| Inter Display           | `--font-display` | Display and Title (hero numbers, ceremonial headings, dashboard hero).      |
| JetBrains Mono Variable | `--font-mono`    | Code, mono badges, IDs, uppercase eyebrows, secondary tabular numerals.     |

Inter Display is the optical cut of the same Inter family activated at large sizes (via the `opsz` axis), so body and display never produce a metric jump. The font wiring lives in `src/lib/fonts.ts`.

Declared stacks:

- `--font-sans`: `"Inter Variable", "Inter", system-ui, -apple-system, "Segoe UI", sans-serif`
- `--font-display`: `"Inter Display", "Inter Variable", "Inter", system-ui, sans-serif`
- `--font-mono`: `"JetBrains Mono Variable", "JetBrains Mono", ui-monospace, "SFMono-Regular", Menlo, monospace`

**Zilla Slab is used only for the logo / wordmark.** It is wired as `--font-logo` and consumed exclusively by the Logo component, the favicon, and OG images (`src/lib/og.ts`). It must **never** be used for UI text — no headings, body, controls, cards, or any product copy. This is a hard boundary: the logo is the only place Zilla Slab appears.

### Type scale

Each tier exposes three Tailwind v4 sub-properties: `--text-{name}` (size), `--text-{name}--line-height`, and `--text-{name}--letter-spacing`. Weights are listed light / dark; the dark value is reduced to compensate for optical thickening (see "Weights").

| Tier     | Tailwind class  | Size                                | Line-height | Letter-spacing | Weight (light / dark)        | Family           | Use                                                        |
| -------- | --------------- | ----------------------------------- | ----------- | -------------- | ---------------------------- | ---------------- | ---------------------------------------------------------- |
| Display  | `text-display`  | `clamp(2.5rem, 4vw + 1rem, 3.5rem)` | 64px        | `-0.03em`      | 700 / 670                    | `--font-display` | Dashboard hero number, primary "next payment" amount.      |
| Title    | `text-title`    | 32px                                | 40px        | `-0.02em`      | 600 / 580                    | `--font-display` | Page titles, detail-section headings.                      |
| Subtitle | `text-subtitle` | 22px                                | 28px        | `-0.01em`      | 600 / 580                    | `--font-sans`    | Card headings, modal title, sub-section.                   |
| Body-L   | `text-body-lg`  | 17px                                | 26px        | `0`            | 400 / 400                    | `--font-sans`    | Hero descriptive subtitle, empty-state body, modal intro.  |
| Body     | `text-body`     | 15px                                | 22px        | `0`            | 400 / 400 (medium 500 / 480) | `--font-sans`    | Default body: card, paragraph, label, value.               |
| Caption  | `text-caption`  | 13px                                | 18px        | `+0.005em`     | 500 / 480                    | `--font-sans`    | Helper text, footnote, microcopy.                          |
| Mono-L   | `text-mono-lg`  | 15px                                | 22px        | `0`            | 500 / 480                    | `--font-mono`    | Codes shown in detail cards.                               |
| Mono     | `text-mono`     | 13px                                | 18px        | `+0.02em`      | 500 / 480                    | `--font-mono`    | Inline mono in body, mono badge, micro-stat tabular label. |
| Eyebrow  | `text-eyebrow`  | 11px                                | 14px        | `+0.08em`      | 500 / 480                    | `--font-mono`    | Ceremonial uppercase eyebrow.                              |

The body scale and heading scale are implemented in `src/components/core/Typography.tsx` and `src/components/core/Heading.tsx`. One dominant `h1` per screen; it must read as the strongest heading on the page, larger and heavier than in-page section `h2`s.

### Weights

Auxiliary weight tokens decouple components from raw numbers, so mode-specific weight reduction happens in one place:

```
--font-weight-regular: 400
--font-weight-medium: 500    (legacy definition, never consume in UI)
--font-weight-semibold: 600  (legacy definition, never consume in UI)
--font-weight-display: 700   (dark: 670)
--font-weight-title: 600     (dark: 580)
--font-weight-medium-body: 500 (dark: 480)
--font-weight-mono: 500     (dark: 480)
```

Components consume `var(--font-weight-display)` and friends — never a literal `font-weight: 700`. The only typographic differences between modes are these reduced display/title/body-medium/mono weights and body color resolving to 96% L (not 100%) in dark via `--text-primary`. Italics are prohibited in every tier.

Every non-regular UI weight uses a theme-aware token: `--font-weight-display`
for 700 (700 light / 670 dark), `--font-weight-title` for 600 (600 / 580), and
`--font-weight-medium-body` for 500 (500 / 480). Mono-family text with an explicit
non-regular weight, including uppercase mono eyebrows, uses `--font-weight-mono`
(500 / 480). Regular/400 stays unchanged; when declaring regular weight, prefer
`[font-weight:var(--font-weight-regular)]` over `font-normal`. Use the same
arbitrary-property form for other tokens, such as `[font-weight:var(--font-weight-title)]`.
Never use fixed bold or consume the legacy `--font-weight-semibold` /
`--font-weight-medium` variables in UI, including inline styles and SVG text.

`src/test/design-token-guard.test.ts` scans `src/**/*.tsx`, `src/**/*.ts`, and
`src/**/*.css`, including tests except the guard's own intentional regression
fixtures. It rejects fixed weight utilities (`font-normal`, `font-medium`,
`font-semibold`, `font-bold`, `font-extrabold`, `font-black`), arbitrary numeric
weights from 500 upward, inline `fontWeight` / CSS `font-weight` declarations,
JSX/SVG weight attributes from 500 upward, `bold` spellings, and references to
`--font-weight-semibold`, `--font-weight-medium`, `--font-weight-bold`,
`--font-weight-extrabold`, or `--font-weight-black`. Token definitions and
regular/400 declarations remain allowed. The explicit rendering exclusions are
`src/components/modules/OgImageTemplate.tsx`, `opengraph-image.tsx` files and
`src/app/apple-icon.tsx` (Satori cannot resolve CSS variables),
`src/app/_components/GlobalErrorContent.tsx` (must work without app CSS), and
`src/lib/integrations/resend.ts` (email-client compatibility).

### Letter-spacing and feature settings

| Tier                      | `font-feature-settings`  | Why                                                                                   |
| ------------------------- | ------------------------ | ------------------------------------------------------------------------------------- |
| Display / Title           | `"ss01", "cv11", "tnum"` | Inter Display editorial alternates, serif-free `1` for hero numbers, tabular nums.    |
| Subtitle / Body / Caption | (none by default)        | Neutral body. Activate `tnum` only when rendering figures via the `.numeric` utility. |
| Mono-L / Mono / Eyebrow   | `"calt", "ss01"`         | JetBrains Mono contextual alternates (separates `1` from `l`, `0` from `O`).          |

**Cross-cutting rule:** every figure the system renders uses `font-variant-numeric: tabular-nums` + `font-feature-settings: "tnum"`, exposed as the `.numeric` utility.

## Spacing

The base step is `--spacing = 0.25rem` (4px), with 8px as the default composition rhythm. Named scale:

| Token         | px  | Typical use                                                          |
| ------------- | --- | -------------------------------------------------------------------- |
| `--space-0`   | 0   | Reset; never to separate legible content.                            |
| `--space-px`  | 1   | Hairline borders.                                                    |
| `--space-0_5` | 2   | Fine typographic adjustments, badge-dot micro-padding.               |
| `--space-1`   | 4   | Icon-to-icon gap within a group.                                     |
| `--space-1_5` | 6   | Auxiliary.                                                           |
| `--space-2`   | 8   | Chip vertical padding, label-to-input gap.                           |
| `--space-3`   | 12  | Input/button internal padding, gap between fields in a row.          |
| `--space-4`   | 16  | Small card base padding, vertical gap between fields.                |
| `--space-5`   | 20  | Section-card internal padding on mobile.                             |
| `--space-6`   | 24  | Section-card internal padding on desktop; gap between section cards. |
| `--space-8`   | 32  | Gap between page blocks.                                             |
| `--space-10`  | 40  | Auxiliary; control-height baseline.                                  |
| `--space-12`  | 48  | Gap between thematic sections; desktop header height.                |
| `--space-16`  | 64  | Collapsed sidebar width; empty-state top padding.                    |
| `--space-24`  | 96  | Full-page empty-state vertical padding.                              |
| `--space-32`  | 128 | Landing hero vertical padding (desktop).                             |
| `--space-48`  | 192 | Landing splash only. Never inside the admin app.                     |

Binding applications:

- Section-card padding: `--space-6` (24px) desktop / `--space-5` (20px) mobile.
- Form field row gap: `--space-4`; label-to-input column gap: `--space-2`.
- Section-to-section gap: `--space-6` mobile / `--space-8` desktop.

### Layout magic numbers

These are shell contracts, not spacing. No component declares a literal `240px`, `64px`, or `440px` for layout — it references the token.

| Token                     | px    | Use                                                                    |
| ------------------------- | ----- | ---------------------------------------------------------------------- |
| `--sidebar-w-expanded`    | 240   | Expanded admin sidebar (push, not overlay, at `≥ lg`).                 |
| `--sidebar-w-collapsed`   | 64    | Collapsed sidebar (icons only).                                        |
| `--header-h`              | 56    | Sticky mobile header.                                                  |
| `--header-h-desktop`      | 64    | Sticky desktop header.                                                 |
| `--drawer-w`              | 440   | Right-side filter drawer (desktop); becomes a bottom sheet below `md`. |
| `--sheet-max-h`           | 92svh | Mobile bottom-sheet max height.                                        |
| `--modal-max-w`           | 512   | Centered modal default.                                                |
| `--modal-max-w-lg`        | 768   | Large centered modal (multi-step forms).                               |
| `--toast-max-w`           | 352   | Single-toast max width.                                                |
| `--container-max-w`       | 1280  | Admin page max width.                                                  |
| `--container-max-w-prose` | 672   | Prose / reading max width.                                             |

## Border Radius

Seven radius tokens:

| Token           | px  |
| --------------- | --- |
| `--radius-xs`   | 4   |
| `--radius-sm`   | 6   |
| `--radius-md`   | 8   |
| `--radius-lg`   | 12  |
| `--radius-xl`   | 16  |
| `--radius-2xl`  | 20  |
| `--radius-pill` | ∞   |

Per-component assignment:

| Component                                                 | Token                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------- |
| input, button                                             | `--radius-md`                                                                |
| icon button, chip / badge, mobile avatar                  | `--radius-pill`                                                              |
| list card, sub-card inside section, toast, popover / menu | `--radius-lg`                                                                |
| section card (form), centered modal, command palette      | `--radius-xl`                                                                |
| desktop avatar                                            | `--radius-lg`                                                                |
| mobile sheet                                              | `--radius-2xl` (top corners only: `var(--radius-2xl) var(--radius-2xl) 0 0`) |
| desktop filter drawer                                     | `--radius-xl` (left corners only: `var(--radius-xl) 0 0 var(--radius-xl)`)   |
| tooltip                                                   | `--radius-sm`                                                                |
| skeleton placeholder                                      | inherits from its component                                                  |

**Fine-detail note.** The Checkbox check mark is a hand-rolled glyph with a **1.5px stroke** — a deliberate sub-token detail that is not expressible as one of the seven radius tokens and must be preserved when the component is touched.

## Surfaces & Elevation

Elevation uses the same identifiers in both modes (`--elevation-1` … `--elevation-4`) with mode-specific values. **Light uses real soft shadows** with low-alpha cool slate (`rgba(20, 22, 30, …)`). **Dark uses composition, not real shadows** — an inset top highlight + a border ring + a punctual accent micro-glow. This keeps depth readable on the dark canvas without the muddy halos that real shadows produce there.

### Light (real soft shadows)

| Token           | Value                                                                  | Use                                             |
| --------------- | ---------------------------------------------------------------------- | ----------------------------------------------- |
| `--elevation-1` | `0 1px 2px rgba(20, 22, 30, 0.04)`                                     | List cards.                                     |
| `--elevation-2` | `0 4px 12px rgba(20, 22, 30, 0.06), 0 1px 2px rgba(20, 22, 30, 0.04)`  | Section cards, popover, dropdown, right drawer. |
| `--elevation-3` | `0 12px 24px rgba(20, 22, 30, 0.08), 0 2px 6px rgba(20, 22, 30, 0.06)` | Mascot bubble.                                  |
| `--elevation-4` | `0 24px 48px rgba(20, 22, 30, 0.12)`                                   | Command palette, expanded assistant.            |

### Dark (compositions, no real shadow)

Each dark elevation is an inset highlight plus a border ring, with `--elevation-3` and `--elevation-4` adding a faint accent / accent-cool glow:

- `--elevation-1`: `inset 0 1px 0 rgba(255,255,255,0.03)` + `0 0 0 1px var(--border)`.
- `--elevation-2`: `inset 0 1px 0 rgba(255,255,255,0.04)` + `0 0 0 1px var(--border-strong)`.
- `--elevation-3`: the above (stronger inset) + a `--accent` 6% micro-glow.
- `--elevation-4`: the above + an `--accent-cool` 12% wide glow.

(Exact composite declarations live in [`tokens-css.md`](tokens-css.md).)

### Per-component elevation

| Component                                                                 | Elevation                               |
| ------------------------------------------------------------------------- | --------------------------------------- |
| List card                                                                 | `1`                                     |
| Row hover                                                                 | `0` (uses a state layer, does not lift) |
| Section card (form), popover / dropdown, right drawer, neutral-undo toast | `2`                                     |
| Mascot bubble                                                             | `3`                                     |
| Centered modal (desktop)                                                  | `--modal-shadow` (bespoke, see below)   |
| Achievement toast                                                         | `3` + achievement halo (composition)    |
| Command palette                                                           | `4`                                     |

The achievement halo is an ad-hoc composition over `--elevation-3` (a warm ring + warm wide glow built from `--accent-warm`), not a reusable token.

**`--modal-shadow`** (ADR 0008 Semantic Depth) is a dedicated, bespoke token for the centered `<Modal>` desktop panel — warm-tinted `oklch(20% 0.02 50 / …)` real shadow in light, an inset highlight + border ring + `--accent` 5% micro-glow in dark. It intentionally differs from `--elevation-3` (which is neutral cool-slate in light) because the modal panel carries the Semantic Depth accent-glow language on its own. Exact declarations live in [`tokens-css.md`](tokens-css.md).

**Depth discipline.** Borders separate before shadows do. One main surface per region is expected; a second visual level is fine for grouped content; a third should be rare and justified. Do not nest cards inside cards inside cards — resolve dense content with whitespace, typography, dividers, and section headings rather than stacking bordered containers.

## Gradients

Gradients are part of PandaTrack's personality but signal emphasis; they are not a default fill.

**Appropriate:** hero sections, primary page-intro panels, spotlight containers, decorative glow backgrounds, highlighted headings or accents.

**Not appropriate as a default for:** standard cards, most forms, dense data areas, repeated list items, low-priority controls.

Rules:

- Keep gradients soft and layered, not loud.
- Prefer brand-adjacent blends built from `--accent`, `--accent-warm`, and the status / info tints rather than bespoke color stops.
- In the private app, gradients appear mainly on page intros, hero-like summaries, or elevated callout surfaces.

### Private-app page wash (authenticated shell)

The authenticated app may apply a **very soft vertical wash** to the root canvas — brand-adjacent stops (accent / accent-warm) at very low opacity, roughly the **~3%** range — so the UI keeps personality without forcing a different panel tint per section. Elevated panels rely on their own border, ring, and fill for contrast against this wash, not on one-off per-block background colors. When several sibling panels must read as one family on top of the wash, drive them from one shared class or component so opacity, border, and ring stay in sync. KPI / metric tiles in a horizontal row stay visually quiet (prefer a thin solid brand top edge over a gradient strip per tile) so the grid does not compete with the hero or the numbers.

## Layout primitives: z-index, breakpoints, motion

These foundation tokens exist and are normative, but their detail is owned by adjacent documents so this file stays focused on the visual language:

- **Z-index** — the stacking scale (`--z-sticky`, `--z-sidebar`, `--z-header`, `--z-mascot`, `--z-popover`, `--z-drawer`, `--z-sheet`, `--z-modal-backdrop`, `--z-modal`, `--z-toast`, `--z-command`, `--z-tooltip`) is declared in [`tokens-css.md`](tokens-css.md). Always use a token; never a literal `z-index` value.
- **Breakpoints** — the breakpoint tokens (`--breakpoint-xs` … `--breakpoint-2xl`, with PandaTrack's extra `xs` at 360px) live in [`tokens-css.md`](tokens-css.md); the mobile cutoff (`< md` mobile, `≥ md` desktop) and the responsive rules that consume them are in [`interface-patterns.md`](interface-patterns.md).
- **Motion** — durations, easings, the transform/opacity rule, reduced-motion policy, and View Transitions are owned by [`motion.md`](motion.md). Their literal CSS values are in [`tokens-css.md`](tokens-css.md).

## Rules & anti-patterns

- **Golden rule: ≤3–4 chromatic tokens visible per screen.** A typical screen uses `--accent` plus one status, optionally one punctual `--accent-warm` or `--accent-cool` element. Six or more visible colors at once means the screen is broken.
- **Light and dark are siblings.** Define every theme-dependent value for both modes; never invert.
- **Color is never the only signal.** Status and category meaning always pair color with an icon and a text label ([ADR 0006](decisions/0006-color-blindness-icon-label-contract.md)).
- **`--accent-cool` is icon-only.** Never a background, border, text color, or CTA.
- **`--accent-warm` is decorative.** Never small text on the canvas, never a metric figure, never a CTA.
- **Disabled uses the muted token, not `opacity`.**
- **No theme-blind colors.** `#fff`, `text-white`, `#000`, and literal hex in app UI are banned — always a semantic token.
- **No hardcoded spacing, radius, or layout sizes.** Reference the scale and the layout magic-number tokens, never literal `px` values.
- **No categorical color palette.** Category identity is a Lucide icon + label; any future data-viz palette is designed fresh ([ADR 0004](decisions/0004-categorical-palette-removal.md)).

> _Historical note: this Velvet system replaced an earlier indigo-and-amber design language. References to that prior palette in legacy material are historical only and must not be replicated in code._
