---
id: WO-01
type: WORK_ORDER
slug: private-shell-and-responsive-navigation
title: Private Shell and Responsive Navigation
status: ACTIVE
parent: BP-01
last_updated: 2026-03-21
source_features:
  - FEAT-0011
implementation_status: IMPLEMENTED
---

# WO-01 Private Shell and Responsive Navigation

> **Update 2026-12-24.** The shell gained a bottom bar below `lg`; **Más** and the header menu button both open the drawer. Current behavior: [FRD-03 · Orders as home](../../frd-03-collector-app-shell.md#orders-as-home-and-bottom-bar-2026-12-24).

## Summary

Build the private collector shell with desktop sidebar behavior and touch-friendly bottom navigation and drawer.

## In Scope

- desktop shell
- expanded and collapsed sidebar
- bottom bar below `lg` on eligible routes and drawer navigation for touch devices

## Out of Scope

- business-domain implementations under the shell

## Requirements

- `FR-03-01`
- `FR-03-03`
- `FR-03-04`
- `FR-03-15`

## Blueprints

- `BP-01`

## E2E Acceptance Tests

- Signed-in private routes render inside the shell
- Mobile and tablet show the bottom bar on eligible routes. **Más** opens the drawer. The header menu button opens it on the other routes.
