# PostHog Implementation Notes

## Purpose

Technical reference for analytics instrumentation in PandaTrack.

## Current architecture

- Client init: `src/instrumentation-client.ts`
- Server client: `src/lib/analytics/posthog-server.ts`
- Event names: `src/lib/constants.ts` (`POSTHOG_EVENTS`)
- Declarative attributes helper: `src/lib/analytics/posthogDataAttributes.ts`

## Client-side tracking pattern

`PostHogPageviews` requests the current Better Auth session on each pathname change before capturing the pageview. This keeps the first view after sign-in tied to the new account even if the cached session has not refreshed yet. It identifies the browser with `session.user.id`, the same internal ID used by authenticated server events, without sending email or name. On successful sign-out, `signOutClient` resets PostHog before navigation. A later visit with no session clears any persisted account identity before capturing an anonymous pageview.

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
- For photo-to-order conversion, join the attempt ledger to the order using the existing nullable `image_intake_usage.orderId`. New saves link the attempt during order creation, including saves through the manual form prefilled from photo review. Historical rows are not backfilled.

## Environment variables

- `NEXT_PUBLIC_POSTHOG_KEY`
- `NEXT_PUBLIC_POSTHOG_HOST`

## Guardrails

- Do not hardcode event strings outside `POSTHOG_EVENTS`.
- Keep props minimal and useful.
- Do not let analytics failures block user success flows.
