---
title: "ADR 0044 - Direct product allocations"
date: 2026-12-22
status: accepted
session: "Retiring the transitional purchase model"
owner: "PandaTrack product owner"
trigger: "Product records are authoritative and payment destinations have already been reviewed."
updates: "prisma/schema.prisma, src/lib/data, docs/development/product-model-cutover.md"
extends: "0043"
---

# 0044: Direct product allocations

> **Update (2026-12-23):** [ADR 0045](0045-pay-products.md). The direct allocation model now backs a dedicated payment screen. A separate payment attempt stores the receipt and retains its key after undo or deletion. Product balances cap new payments and receipt settlement. Existing allocations and historical transfers keep their storage shape.

## Context

The store ledger contains cash assigned to multiple products. Recalculating those destinations could overwrite live edits. Migrations commit before the application build finishes. The owner can pause all writes during the switch.

## Decision

Release A expands the existing destinations once. One positive line references one product, with the original transfer, owner, timestamp and consumed-credit link. Retain the parent ID on the first product in bytewise ID order. New intake may apportion an amount before writing direct lines. Release only the cancelled product's assignments when choosing credit. Preserve unassigned cash and show received balances separately from pending debt.

Reopening reverses only the parcel's settlement transfers. Undo validates current membership, scope and available balances and restores exact payment and line identities, dates, note and FX in one transaction. Confirmation retries use the owned image attempt's immutable receipt. Historical points eligibility uses only the mirror boolean and product batch. Manual marks, adjustment entries and text in notes never create money or medals.

## Physical retirement

Release B drops the obsolete order, item, history, payment, parcel join, split and adjustment tables.
Allocations retain only their direct product target. The image receipt is the retry identity.
The historical points operation retains `isHistoricalMirror` as its sole payment provenance.
Medals retain source and unlock date. Notification subjects are `STORE` and `DELIVERY`.

The migration checks current data under lock. It refuses unconverted references, unused storage
that has gained data, inconsistent active parcel membership and unsupported notifications.
Historical header state cannot validate a product that has since moved, arrived or been cancelled.
The archived backups are the recovery source for retired records.

## Alternatives and consequences

A bridge that accepts two kinds of undo would support uninterrupted writes. The agreed freeze makes that extra release unnecessary. Drain old undo requests first. Preserve readable storage for the serving binary and explicitly select every surviving field needed by A. A is the minimum compatible binary during and after B. Verify the generated A client against B before promotion, including enum reads and writes.

This supersedes the transitional storage and rollout in [0043](0043-product-centric-model-retire-order.md), header targets in 0025 and 0028, manual coverage in 0026, the order-based portions of 0032, 0033 and 0042, and the adjustment model in 0034. The [runbook](../../development/product-model-cutover.md) defines the recovery boundary.
