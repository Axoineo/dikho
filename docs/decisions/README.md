# Architectural Decision Records

ADRs record durable decisions that future maintainers and coding agents should
not repeatedly rediscover.

## Format

Create the next zero-padded number:

```md
# NNNN: Decision title

Status: Proposed | Accepted | Superseded
Date: YYYY-MM-DD

## Context

What forced a decision and which constraints matter?

## Decision

What was chosen?

## Consequences

What becomes easier, harder or operationally important?

## Alternatives considered

Which credible alternatives were rejected and why?

## Verification

How do we know the decision remains correctly implemented?

## Superseded by

Link to a later ADR when applicable.
```

Do not rewrite the rationale of an accepted ADR to match later preferences.
Create a superseding ADR so the decision history remains understandable.

## Index

- [0001: Separate SPA hosting from the API Worker](0001-separate-spa-hosting-and-api-worker.md)
- [0002: Verified server path for public database writes](0002-verified-public-writes.md)
- [0003: D1 and R2 for WhatsApp operations](0003-whatsapp-d1-r2.md)
- [0004: Hard global budgets for public paid operations](0004-global-budgets.md)
- [0005: One organization per public-release instance](0005-one-organization-per-instance.md)
- [0006: Staff membership in Supabase app_metadata](0006-staff-membership-in-app-metadata.md) (role list superseded by 0007)
- [0007: User Management with per-action permissions](0007-user-management-and-permissions.md)
- [0008: Live Assist by consented tab sharing](0008-live-assist.md) (amended for the app by 0014)
- [0009: Email Hub](0009-email-hub.md) (provider and campaign sender amended by 0010)
- [0010: Email Hub with Google and Hostinger mailboxes; campaigns without SES](0010-email-hub-providers.md)
- [0011: Android app as a Flutter shell with a Cloudflare update service](0011-android-app.md)
- [0012: Native screens in the Android app, and hard minimum versions](0012-android-native-screens.md) (session ownership amended by 0013)
- [0013: The Android app signs people in and owns the session](0013-native-sign-in.md)
- [0014: Live Assist on phones shares pictures of Dikho's own screens](0014-live-assist-on-phones.md)
- [0015: One ledger table with groups, as in HisabKitab](0015-ledgers-and-groups.md)
- [0016: Sales and purchase orders worked out in the database, as in HisabKitab](0016-orders-like-hisabkitab.md)
- [0017: Tax invoices in the books, editable with history, as in HisabKitab](0017-invoices-like-hisabkitab.md)
- [0018: Estimates and quotes, billed by invoices, as in HisabKitab](0018-quotes-like-hisabkitab.md)
- [0019. Shared web CRM navigation and page structure](0019-crm-workspace.md)
