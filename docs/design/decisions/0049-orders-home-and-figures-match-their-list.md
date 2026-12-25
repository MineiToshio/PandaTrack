---
title: "ADR 0049 - Pedidos is the home screen and every figure matches the list it opens"
date: 2026-12-24
status: accepted
session: "Simplification of the whole app before launch"
owner: "Product owner"
trigger: "The app opened on a dashboard of figures that could not be followed to the products behind them"
updates: "docs/product/prd-02-collector-app, docs/design"
extends: "0033"
---

# 0049: Pedidos is the home screen and every figure matches the list it opens

- Status: Accepted
- Date: `2026-12-24`
- Owner: Product owner
- Related feature: FRD-03 (app shell), FRD-05 (orders), FRD-06 (dashboard)

## Context

Collectors open the app to see what they are waiting for and what they owe. That answer lives in the orders list; the dashboard was the landing screen and held charts and totals with no way to see which products made them.

## Decision

- **Pedidos (`/orders?view=pending`) is the screen the app opens on**: after signing in, from the installed app and from "go home" actions.
- The dashboard stays, simplified, as **Resumen**. It is a destination, not the entrance. _(2026-12-25: it is not simplified; see the update below.)_
- **A money or count figure that offers a link uses the same predicate as the list it opens**, so the number and the rows agree. A figure with no list that could explain it is plain text. _(2026-12-25: applies to Pedidos, not to Resumen.)_
- **Debt is overdue only after the last day of its arrival window**, not from its first. On the last day it is not overdue yet.
- What was received without a recorded payment is shown apart and is never added to a debt figure (ADR 0033).

## Alternatives considered

1. Remove the dashboard.

- Pros: one less screen.
- Cons: the monthly view, the budget and the trends have nowhere else to live.
- Why not chosen: the owner keeps it, smaller.

2. Keep the dashboard as home and add links to it.

- Pros: smaller change.
- Cons: the first screen is still a report rather than the work.
- Why not chosen: the list is what gets opened.

3. Count overdue from the first day of the window.

- Pros: warns earlier.
- Cons: calls late a purchase whose window has not closed.
- Why not chosen: it reports debts as late when nothing is late yet.

## Consequences

### Positive

- Every figure can be checked against its rows.

### Negative / tradeoffs

- Each new figure needs a list filter that expresses it.
- Upcoming-payment and arrival reminders still count from the first day of the window; only the screens and the late reminder use the last.

## Rollout notes

- Migration or implementation notes: no schema change. New list parameters: `ready`, `due`, `paidFrom`, `paidTo`. _(2026-12-25: `paidFrom`, `paidTo` and the `overdue`, `none` and later-months values of `due` were removed with the only links that used them; `due` takes a month.)_
- Monitoring considerations: `orders_cash_strip_clicked`. `dashboard_figure_link_clicked` was withdrawn on 2026-12-25 with the simplified Resumen.

## Update 2026-12-25

The product owner tried the app and decided that **Resumen is the previous dashboard in full; only its name changes**. The simplified layout of 2026-12-24 was not kept.

- Still in force: Pedidos is the entrance; the screen is called Resumen and is not the entrance; on Pedidos every linked figure opens the list that adds up to it; debt is overdue only after the window's last day, on Resumen too; the received-without-payment notice appears on Pedidos and the store page.
- Not in force on Resumen: its figures carry no promise of sharing a predicate with the list they link to; payments never recorded show as the line inside its cash zone, not as the notice.
- The figures above the Pedidos list are built from the dashboard's own sums, so the debt totals of both screens agree.

See [FRD-06 · Name and entry](../../product/prd-02-collector-app/frd-06-dashboard/frd-06-dashboard.md#name-and-entry-2026-12-25).

## References

- [ADR 0033](0033-store-debt-scoped-to-open-orders.md)
