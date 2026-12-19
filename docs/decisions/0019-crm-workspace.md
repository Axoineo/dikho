# 0019. Shared web CRM navigation and page structure

Status: Accepted

Date: 2026-12-19

## Context

Operators switch between sales, purchasing, finance and communication during one task.
Separate navigation icons and page headers made the same concepts look different.
Independent toolbar layouts put search, selection and feedback in different places.

## Decision

Keep presentation metadata in [workspaceNavigation.js](../../src/components/workspaceNavigation.js).
The sidebar and the shared header use the same destination icons from
[Icon.jsx](../../src/components/Icon.jsx). Keep route definitions, access decisions
and feature flags in their existing owners. A new display entry cannot grant access.

Use [CrmUi](../../src/components/crm/CrmUi.jsx) to assemble list screens.
PageHeader owns page identity. ActionTray groups secondary commands. RecordList
places the tools and feedback above a scrolling list. The feature supplies its own
fields, rows, action handlers, access conditions and paging. Long forms keep
FormPage. Inboxes, editors and analytics keep their task-specific content layouts.

For complete record sets, [RecordTools](../../src/components/crm/RecordTools.jsx)
owns the view selector, search and column filters. The caller supplies available
columns before [browser preferences](../../src/components/crm/useRecordColumns.js)
are applied. Orders, invoices and quotes share a
[document grid](../../src/features/orders/DocumentList.jsx) and
[editor actions](../../src/features/orders/DocumentActions.jsx).
Their pages retain their own status definitions, permission checks, navigation,
record mutations and exports. Keep catalogue and ledger rows separate because
their active switches, prices and balances have different meanings.

## Consequences

Changes to the shared frame apply across modules. A route with a different icon
from its parent needs an explicit entry before the parent in the lookup. Tables
can still have different columns and phone summaries. Test narrow widths with
both full and restricted permissions because the number of actions changes.

## Alternatives considered

Per-feature CSS copies already drifted. A single configurable grid would need to
own server paging, local filtering, fixed columns and infinite scroll. Keeping
those responsibilities in their existing features limits the impact of visual changes.

## Verification

Follow the [design guide](../DESIGN.md) with fictional records. Check that the same
icon appears in the menu and heading, the drawer and rail are keyboard reachable,
and primary actions remain visible when filters wrap. Verify loaded, empty, failed,
selected and read-only views.
