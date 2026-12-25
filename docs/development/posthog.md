# PostHog Implementation Notes

## Purpose

Technical reference for analytics instrumentation in PandaTrack.

## Current architecture

- Client init: `src/instrumentation-client.ts`
- Server client: `src/lib/analytics/posthog-server.ts`
- Event names: `src/lib/constants.ts` (`POSTHOG_EVENTS`)
- Declarative attributes helper: `src/lib/analytics/posthogDataAttributes.ts`

## Client-side tracking pattern

The private layout supplies the validated internal user ID. `PostHogPageviews` synchronizes that identity before pageviews and client effects run. The SDK keeps identity in memory. Sign-out closes the capture gate before the request, and changes in another tab or returning to a protected tab trigger session revalidation. Pageviews and explicit interactions waiting on revalidation share an ordered queue. Each event stays with the account that was visible when it occurred and is released after that account is confirmed. Signing out or confirming an account mismatch discards the old account’s queue. Public navigation uses an anonymous identity, with successful email authentication captured under the account ID returned by the auth endpoint.

Autocapture, session recording, and PostHog exception capture are disabled. Declared click events continue to work. The SDK's `before_send` gate checks the account and strips query strings, fragments, and sensitive properties from events, including pageleave and person properties. It replaces dynamic store slugs and order or delivery IDs with route placeholders in URLs, pathnames, referrers, and explicit route properties. See the [PostHog JavaScript SDK configuration](https://posthog.com/docs/libraries/js/1.x.x).

1. Add event constant under `POSTHOG_EVENTS`.
2. Attach analytics to clickable elements via:
   - `posthogEvent` and optional `posthogProps` (Button/AnchorLink)
   - or direct `data-ph-event`/`data-ph-props`
3. Global click delegate in `instrumentation-client.ts` captures events.

## Server-side tracking pattern

Use `getPostHogClient()` in server actions for conversion-critical events.
Typical sequence:

- `capture` event with useful properties
- use `session.user.id` as the distinct ID for authenticated collector events

## Arrival and photo intake measurement

- `delivery_quick_arrival_logged` sets `entry_point` to the launcher’s `source`: `actions_card`, `mobile_actions`, `dashboard_activity`, or `order_list`. Legacy or unrecognized inputs are recorded as `unknown`.
- `delivery_store_arrival_logged` uses `entry_point: "orders_store_view"`.
- The formal delivery wizard was retired on 2026-12-11. Its events (`delivery_create_flow_opened`, `delivery_created`, and `order_create_delivery_clicked`) are historical. Use the two arrival success events above to measure newly recorded arrivals.
- For photo conversion, count successful attempts with a committed `image_intake_usage.productConfirmation` receipt once per attempt. Keep receipt IDs and notes out of event properties. Product payment and cancellation opens are emitted from the detail controls. Store payments no longer report a manual paid count.

## Product workspace

The current product list emits `purchased_product_opened` (with `from_history: true` when the row is a received or cancelled product, so searches that reach the history can be told apart), `product_payment_opened`, and `product_cancel_opened`. `orders_list_filtered` carries `view` (the Estado states, comma-joined) and, for a search, `scope` (the states the search covered: every state unless a state or a pending-only filter was set); the search text is never sent. The add form uses `purchase_product_line_added` and `product_inline_store_created`. Store expansion and successful writes retain their existing event names.

## Events added and retired on 2026-12-24

Added:

| Event                              | Properties                                              | Fired by                                                |
| ---------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| `app_shell_bottom_nav_clicked`     | `item`                                                  | The bottom bar                                          |
| `orders_cash_strip_clicked`        | `target`, `active`                                      | The figures and chips above the Orders list             |
| `order_paid_preset_selected`       | `preset`                                                | "¿Cuánto pagaste?" in the add form                      |
| `orders_unrecorded_notice_clicked` | `surface`, `store_count`                                | "Registrar pago" on the received-without-payment notice |
| `dashboard_figure_link_clicked`    | `figure`                                                | Any Resumen figure that opens its list                  |
| `delivery_arrival_corrected`       | `added`, `removed`, `date_changed`, `reverted_payments` | Saving a corrected arrival                              |

Changed meaning:

- `order_create_method_selector_opened` is kept and now counts taps on any "Add" control (there is no selector), so the series is not cut.
- `image_intake_result_confirmed` is emitted when a purchase filled from photos is saved.
- Undoing an arrival emits `delivery_reopened`, and undoing that emits `delivery_reopen_undone`.
- Quick arrival events no longer carry `had_shipped_date`, `currencyCode` or `hasExchangeRate`.

Retired (no emitter since 2026-12-24; the constants are still declared): `order_create_method_selected`, `order_prices_approximate_toggled`, `order_initial_payment_split_toggled`, `order_split_merge_modal_opened`, `product_inline_store_opened`, `image_intake_group_split`, `image_intake_group_merged`, `image_intake_group_evidence_toggled`, `image_intake_group_rows_toggled`, `image_intake_product_add_opened`, `image_intake_product_sheet_hint_shown`, `image_intake_product_sheet_requested`, `image_intake_category_set` and `dashboard_unrecorded_payments_link_clicked`.

## Pending emission

These 13 proposed events are excluded from the active registry until their product flows acquire emitters.

| Namespace    | Event names                                                                                                                                                                                                                                                                                                                                                     |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Settings     | `settings_account_email_change_modal_opened`, `settings_account_email_change_submitted`, `settings_account_password_change_submitted`, `settings_account_password_set_submitted`, `settings_profile_username_saved`, `settings_profile_display_name_saved`, `settings_profile_avatar_uploaded`, `settings_profile_avatar_removed`, `settings_preferences_saved` |
| Orders       | `order_create_discarded`, `orders_list_page_changed`                                                                                                                                                                                                                                                                                                            |
| Photo intake | `image_intake_opened`, `image_intake_completed_manually_clicked`                                                                                                                                                                                                                                                                                                |

## Environment variables

- `NEXT_PUBLIC_POSTHOG_KEY`
- `NEXT_PUBLIC_POSTHOG_HOST`

## Guardrails

- Do not hardcode event strings outside `POSTHOG_EVENTS`.
- Keep props minimal and useful.
- Do not let analytics failures block user success flows.
