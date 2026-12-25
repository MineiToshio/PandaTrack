---
id: FRD-03
type: FRD
slug: collector-app-shell
title: Collector App Shell and Orders-first Navigation
status: ACTIVE
parent: PRD-02
children:
  - BP-01
last_updated: 2026-07-23
source_features:
  - FEAT-0011
implementation_status: IMPLEMENTED
---

# FRD-03 Collector App Shell and Orders-first Navigation

## Orders as home and bottom bar (2026-12-24)

Product owner decisions of 2026-12-24 ([ADR 0049](../../../design/decisions/0049-orders-home-and-figures-match-their-list.md)). They define the current entry and navigation flow.

- `FR-03-13`: The default private destination is Pedidos, `/{locale}/orders?view=pending` (`ROUTES.appHome`). It applies after sign-in without a `returnTo`, to authenticated visits to the localized root, and to the "go home" actions of the error and not-found pages. A valid `returnTo` keeps the destination and query under the active locale. The installed app starts at `/`; signed-in collectors continue to Pedidos.
- `FR-03-14`: Desktop navigation order is Pedidos, Resumen (`/dashboard`), Entregas (all non-cancelled), Tiendas, Progreso, Ajustes. The mobile drawer places Ajustes in the account menu. Progreso is hidden when the collector hides their progression.
- `FR-03-15`: Below the `lg` breakpoint a bottom bar labelled "Secciones" shows Pedidos, Resumen, Entregas, Tiendas and **Más**. **Más** opens the drawer and is current when Progreso or Ajustes is the active area. While the bar is shown the header has no menu button. It is hidden on routes below the orders or deliveries lists and on `/stores/new` and while the collector types on a touch device. The content keeps room for it, the floating add button sits above it, and closing the drawer returns focus to whatever opened it. Its taps emit `app_shell_bottom_nav_clicked` with `item`.

`FR-03-13` supersedes the original dashboard-first entry (`FR-03-02`, `BR-03-01`).

### `AC-03-08` Signing in lands on Pedidos

- Given a signed-out collector with no `returnTo`
- When they sign in on a phone
- Then they land on the pending orders list, with the bottom bar showing Pedidos as current

## Overview

This FRD defines the private collector workspace shell that gives PandaTrack a stable app frame before the deeper collector workflows are filled in.

## Current State

### Implemented

- shared private app layout
- Orders-first private entry
- desktop sidebar expand/collapse behavior with two distinct modes: the **manual collapse/expand toggle is PUSH** (it changes the pinned `expanded` state, which drives `--sidebar-current-w` and shifts the content column's `padding-left`); **hover-expand is FLOAT** (a collapsed rail widens to full width on hover/focus and overlays the content — it raises its `z-index` and casts a shadow, and never shifts the content column). The implementation reflects only the pinned `expanded` state into `--sidebar-current-w` (`AppLayout.tsx`); the transient hover state is local to the sidebar and intentionally does not push.
- bottom bar and touch-friendly drawer on mobile/tablet
- route-aware content header, with a breadcrumb, title, and mobile menu button on routes without a bottom bar; it does not host back navigation, an overflow menu, or the account avatar (see `FR-03-05` note)
- locale/theme controls in the desktop header and mobile drawer; the sidebar surface uses `bg-surface-elevated`
- lower-shell account trigger (`ShellAccountMenu`) in the desktop sidebar and mobile drawer, with account actions moved out of the content header, with `Settings` also in the desktop sidebar links
- tests for layout behavior and E2E app-shell navigation

### Removed during the redesign

- `MobileTabBar` (4-tab bottom bar) — built in an earlier pass and then removed; its token `--mobile-tab-bar-h` and `mobileTabBar.*` i18n keys were dropped. The current bar is `BottomNav`.
- The original generic floating action button (`FAB`) and its route-to-action helper were deleted outright, along with the `--fab-size` token. A narrower replacement, `CreateOrderFab` (`modules/CreateOrderFab/`), was later reintroduced and **is** mounted by `AppLayout` on eligible routes (`isFabEligibleRoute`); it still consumes the `--fab-h` / `--fab-offset` / `--z-fab` tokens, which remain live. Screens outside that eligibility keep their mobile primary CTA in a sticky action bar.
- The idle `MascotBubble` was unmounted from the app layout during the redesign and its component file has since been deleted, together with the `components.mascotBubble` i18n keys, the `--z-mascot` token, and the `mascot-menu-pop` / `.animate-mascot-menu` motion rules.

### Adopted cross-app redesign patterns

These are owned by the redesign design system (documented in `docs/design/PLAYBOOK.md` and the ADRs in `docs/design/decisions/`), not introduced as shell-specific functional requirements: the **adaptive `Modal`** (renders a centered dialog on desktop and a bottom sheet on mobile), the **single-primary sticky action bar** for detail/create/edit screens, and the **Chip Eyebrow + Top-Accent** section-card treatment.

## Functional Requirements

- `FR-03-01`: Signed-in routes must render inside a reusable collector app shell. **Implementation note:** route protection is enforced at the server layout boundary (`(app)/layout.tsx`) before the client shell renders: no session redirects to `/{locale}/sign-in`; an email-verification snapshot in state `blocked` redirects to the verify-email gate (carrying `ROUTES.appHome` in `returnTo`) before any `(app)` content is shown. Only `verified`, `not_applicable`, or `grace` states reach the shell.
- `FR-03-02` _(superseded by `FR-03-13`)_: The original entry was the dashboard. Resumen remains at `/{locale}/dashboard`.
- `FR-03-03`: The desktop sidebar must support expanded and collapsed states. **Redesign note:** implemented as two modes — the **manual toggle is PUSH** (shifts the content column) and **hover/focus-expand is FLOAT** (overlays the content and leaves it in place). The collapsed rail is `--sidebar-w-collapsed` (`4rem`, icons only); the expanded sidebar is `--sidebar-w-expanded` (`15rem`, icons + labels). Only the pinned (toggled) state pushes the content; hover-expand floats. The desktop sidebar exists only at `≥1024px` (`lg:flex`); below that it is hidden and navigation uses the bottom bar and drawer.
- `FR-03-04`: On mobile and tablet, open the drawer through **Más** on the bottom bar or the header menu button where the bar is unavailable.
- `FR-03-05`: The content header must support route-aware title and contextual chrome. **Redesign note (ADR 0011):** "contextual chrome" is intentionally limited to `[☰]` + breadcrumb + title. The header does not host back navigation, an overflow (`⋯`) menu, or the account avatar; contextual actions (secondary actions, back links, CTAs) live in the page content (`<main>`), not in the shell header.
- `FR-03-06`: Locale, theme, and account actions must be available from the shell. **Redesign note:** locale and theme toggles live in the header; the account trigger (`ShellAccountMenu`) lives in the lower shell area, not the header. The sidebar surface color is `bg-surface-elevated`. The earlier `FAB` is no longer mounted by the shell and its component has since been deleted.
- `FR-03-07`: Sidebar preference may be persisted locally in the browser. **Redesign note:** the pinned expand/collapse state is owned by the `useSidebarState` hook and persisted to `localStorage` under the key `appShellSidebarExpanded` (string `"true"`/`"false"`; default `expanded`). The value is read after mount (not during SSR) to avoid hydration mismatch, and is reflected on the content column through the `--sidebar-current-w` CSS variable. The transient hover-expand (FLOAT) state is **not** persisted.
- `FR-03-08`: Shell interactions should be instrumentable and shell failures should be observable without noisy duplication. **Redesign note:** the idle `MascotBubble` was removed from the shell (it competed with sticky action bars and added no flow value). Instrumentation is the `POSTHOG_EVENTS.APP_SHELL` namespace (see Analytics); failures are handled by two shell boundaries — `(app)/error.tsx` (captures to Sentry tagged `area: "app_shell"`, `role="alert"`, offers retry + go-home) and `(app)/not-found.tsx` (neutral, **no** Sentry capture — a missing page is not an error per ADR 0013).

- `FR-03-09`: Known collector routes highlight the entry for their first segment after the locale. Unmatched routes, including the admin area, leave collector entries unselected. The header falls back to Pedidos. Administrators get an **Administración** group with moderation, photo intake, progression, and audit links. The server layout supplies the visibility flag; `requireAdmin()` enforces access.
- `FR-03-10`: List navigation encodes restrictive defaults in the URL. Orders opens at `view=pending`, Deliveries at `status=all` from the navigation (a bare `/deliveries` shows everything except cancelled), and Stores defaults to `includeClosed=false` with valid saved country or product-type preferences when applicable. Bare list URLs normalize to the applicable default. Clearing uses an explicit unrestricted value. Back navigation from a detail page restores the originating list URL when available and uses the canonical list default otherwise.
- `FR-03-11`: The content header renders route-aware breadcrumbs derived from the pathname. First-level routes (locale + one primary segment) show a title only (no breadcrumb chain). Nested routes show the parent-area crumb as a link plus the current page as the (presentational) title, never duplicating the leaf in both crumb and title. Detail/edit pages may inject a dynamic middle crumb (entity name) and override the title through the shared header-title context (`HeaderTitleProvider` / `SetHeaderTitle`); the `:id` segment of a store/order edit path is skipped in favor of that injected entity crumb.
- `FR-03-12`: When the signed-in user is within the email-verification grace window (`grace` state), the shell renders a sticky `VerifyEmailBanner` above it and offsets the shell by `--app-banner-offset` (`56px`); the sidebar and sticky header re-anchor below the banner. Outside the grace window (verified / not applicable) no banner renders and the offset is `0px`. (The `blocked` state never reaches the shell — see `FR-03-01`.)

## Business Rules

- `BR-03-01` _(superseded 2026-12-24 by `FR-03-13`)_: Historical rule: the dashboard was the private starting point.
- `BR-03-02`: `Pre-orders` stay conceptually grouped under orders in MVP navigation.
- `BR-03-03`: Shell clarity matters more than novelty.
- `BR-03-04`: The content header owns page context, not primary account actions.
- `BR-03-05`: Lower-shell account affordances should stay aligned between desktop sidebar and mobile drawer.
- `BR-03-06`: Ajustes is available from the desktop sidebar and the account menu in both the sidebar and the mobile drawer.
- `BR-03-07`: The content header is presentational chrome and never the document's primary heading; exactly one `h1` lives in `<main>` per view so the heading outline stays correct.
- `BR-03-08`: A missing private page is a neutral 404 (no error capture), while a thrown shell render error is an alert that is captured once to Sentry; the two are distinct boundaries and must not be collapsed.

## Acceptance Criteria

### `AC-03-01`

- Given a signed-in user opens the collector workspace
- When the private layout renders
- Then the requested route appears inside the shared shell. The default entry opens pending orders.

### `AC-03-02`

- Given the user is on mobile or tablet
- When they navigate the private workspace
- Then the shell shows the bottom bar on eligible routes and opens the drawer from **Más** or the mobile header menu.

### `AC-03-03`

- Given the user navigates between first-level and nested routes
- When the header renders
- Then it adapts page context appropriately.

### `AC-03-04`

- Given the shell exposes account actions
- When the user is on desktop or mobile/tablet
- Then the account trigger appears in the lower shell navigation area rather than in the content header.

### `AC-03-05`

- Given the desktop sidebar is collapsed to the rail
- When the user hovers or focuses into it
- Then the rail widens to full width and overlays the content (FLOAT) without shifting the content column
- And when the user instead clicks the collapse/expand toggle, the content column shifts (PUSH) and the new pinned state persists across reloads.

### `AC-03-06`

- Given an unauthenticated request to an `(app)` route
- When the server layout evaluates the session
- Then the request is redirected to sign-in before any shell content renders
- And a user whose verification is `blocked` is redirected to the verify-email gate instead.

### `AC-03-07`

- Given the user navigates the mobile drawer
- When the primary route list renders
- Then it shows Pedidos, Resumen, Entregas, Tiendas and, if visible, Progreso, in that order. Ajustes is in the account menu.

## Screens and Data Contract

The shell wraps authenticated routes in the `(app)` group. Each workspace owns its content and data contract. See the [FDD](fdd-03-collector-app-shell.md) for the layout.

### Shell frame — `/{locale}/(app)/layout.tsx` (server) + `AppLayout` (client)

- **Purpose:** the stable app frame (sidebar + header + content column) every authenticated route inherits.
- **Guard / data loaded (server):** `getSession()` (redirects to sign-in when absent); `getVerificationSnapshot(userId)` (drives the `blocked` redirect, the `grace` banner, and a day-six reminder side-effect); then in parallel `getAppShellUserIdentity(userId)` (username / name / avatar for the account trigger, with a session-name fallback), `getCollectorPreferencesSnapshot(userId)` + `listCountryCodes` + `listActiveStoreProductTypeKeys` (to compute the preference-aware `Stores` nav href via `buildStoresNavHref`), and the `auth.signOut` label.
- **Client state (`AppLayout`):** pinned sidebar `expanded` (persisted), transient `floatingOpen` (hover/focus), mobile `drawerOpen`, and a mutable `currentUser` exposed through `ShellIdentityContext` so settings/avatar changes update the chrome live. Wraps children in `ToastProvider` and `HeaderTitleProvider`.
- **States:** authenticated/verified → plain shell; `grace` → shell + sticky `VerifyEmailBanner` + `--app-banner-offset: 56px`; `blocked` → never rendered (redirected); unauthenticated → never rendered (redirected). A skip link (`#main-content`) precedes the sidebar.

### Private entry — `/{locale}/orders?view=pending`

- The shell uses the pending Orders list as its default private destination. [FRD-05](../frd-05-order-payment-shipment/frd-05-order-payment-shipment.md) owns that list, and [FRD-06](../frd-06-dashboard/frd-06-dashboard.md) owns Resumen.

### Shell error boundary — `/{locale}/(app)/error.tsx`

- **Purpose:** catch render/runtime errors anywhere inside the authenticated shell.
- **Behavior:** client boundary; captures the error to Sentry once (`tags.area = "app_shell"`, `extra.digest`); renders an `EmptyState` (`appearance="page"`, `role="alert"`, destructive tone) with `Try again` (calls `reset()`) and `Go home` (→ pending Orders).

### Shell 404 boundary — `/{locale}/(app)/not-found.tsx`

- **Purpose:** unknown authenticated path.
- **Behavior:** neutral `EmptyState` (no Sentry capture per ADR 0013), keeps the shell chrome, offers `Back to home` (→ pending Orders).

> Cross-domain note: the public/locale-level backstop boundary (`src/app/[locale]/error.tsx`) and the app-wide error-coverage contract are owned by **FRD-10 Error Experience Hardening** ([frd-10-error-experience-hardening](../frd-10-error-experience-hardening/frd-10-error-experience-hardening.md)). The shell boundaries described here remain owned by this FRD.

## State Model

The shell has no persisted domain entity. Its stateful surfaces are UI/session states.

### Sidebar display state (client)

| State             | Width                          | Pushes content?   | Persisted? | Trigger                                                       |
| ----------------- | ------------------------------ | ----------------- | ---------- | ------------------------------------------------------------- |
| Expanded (pinned) | `--sidebar-w-expanded` (15rem) | yes               | yes        | default; collapse/expand toggle                               |
| Collapsed (rail)  | `--sidebar-w-collapsed` (4rem) | yes (offset 4rem) | yes        | collapse/expand toggle                                        |
| Collapsed + FLOAT | `--sidebar-w-expanded` (15rem) | **no** (overlays) | no         | hover or focus into the collapsed rail; reverts on leave/blur |

`--sidebar-current-w` mirrors only the pinned state (`expanded ? expanded-w : collapsed-w`); FLOAT is local to the sidebar (`z-40` + shadow over `z-20`) and never written to `--sidebar-current-w`. The pinned choice persists in `localStorage["appShellSidebarExpanded"]`; toggling clears any open FLOAT. Below `1024px` the sidebar is hidden entirely and this state is inert.

### Mobile drawer state (client)

`drawerOpen` (boolean), `false` by default. **Más** or the top-bar `[☰]` opens it. A backdrop click, `Esc`, the close button, or selecting a navigation link closes it. Focus returns to its opener. Hidden at `≥1024px`.

### Verification access state (server, render-time)

`VerificationAccessState ∈ { not_applicable, verified, grace, blocked }` from `getVerificationSnapshot`. Mapping to shell render:

| State            | Shell renders         | Banner | `--app-banner-offset` | Side effect                    |
| ---------------- | --------------------- | ------ | --------------------- | ------------------------------ |
| `not_applicable` | yes                   | no     | `0px`                 | none                           |
| `verified`       | yes                   | no     | `0px`                 | none                           |
| `grace`          | yes                   | yes    | `56px`                | day-six reminder (best-effort) |
| `blocked`        | no (redirect to gate) | —      | —                     | —                              |

## Error Contract

The shell performs no domain mutations, so it has no typed mutation error codes of its own; its "errors" are render/navigation outcomes:

- **Unauthenticated:** server `redirect` to `/{locale}/sign-in` (no error surfaced).
- **Verification `blocked`:** server `redirect` to the verify-email gate with a `returnTo` to pending Orders.
- **Unexpected render error inside the shell:** caught by `(app)/error.tsx`, captured once to Sentry (`area: "app_shell"`), recoverable via `Try again`/`Go home`. No duplicate noisy reporting.
- **Unknown path:** `(app)/not-found.tsx`, neutral, **not** captured to Sentry (ADR 0013).
- **Account sign-out:** delegated to `authClient.signOut`; on success routes to sign-in and refreshes (failures are owned by the auth client, not the shell).

The shell delegates all data-layer/typed errors to the workspace FRDs it frames.

## Analytics

The private layout supplies the validated internal user ID. The browser identifies the account before it sends shell events or pageviews. Sign-out resets the SDK before the request. A session change in another tab suspends private capture until the current session matches the rendered shell. Pageviews and explicit interactions queued during revalidation retain their order and count only if the same account is confirmed. Analytics normalizes dynamic store, order, and delivery paths before sending them.

Shell events live under `POSTHOG_EVENTS.APP_SHELL` in `src/lib/constants.ts`. Real event names:

- sidebar / nav: `app_shell_sidebar_toggled` (props: `state` collapsed/expanded, `viewport`, `route`), `app_shell_nav_clicked` (declarative `data-ph-event`; props: `destination`, `navigation_level: "primary"`, `viewport` on desktop, and `stores_href_kind` for the Stores row — `preference_filters` | `plain`).
- drawer: `app_shell_drawer_opened` (props: `viewport` mobile/tablet, `route`).
- account menu: `app_shell_account_menu_toggled` (props: `action` opened/closed, `surface` desktop/drawer, `route`), `app_shell_account_menu_item_clicked` (declarative; props: `destination` settings/sign-out/privacy/terms, `surface`).
- top-bar controls: `app_shell_theme_changed` (props: `route`), `app_shell_locale_changed` (props: `locale`, `route`).
- the `app_shell_mascot_hidden` / `app_shell_mascot_shown` events were removed from `POSTHOG_EVENTS` together with the `MascotBubble` component — see "Removed during the redesign".
- removed: `app_shell_placeholder_cta_clicked` (props were `source: "dashboard"`, `target` orders/stores). Its only emitter was the dashboard "coming soon" placeholder; the real dashboard replaced it, so the constant was deleted from `POSTHOG_EVENTS.APP_SHELL` rather than left defined with no emitter.

Sign-out additionally fires the auth-domain event `POSTHOG_EVENTS.AUTH.SIGNOUT` (the shell triggers it; the event is owned by the auth taxonomy, not `APP_SHELL`).

## Linked Blueprint

- `docs/product/prd-02-collector-app/frd-03-collector-app-shell/bp-01-collector-workspace-shell/bp-01-collector-workspace-shell.md`
