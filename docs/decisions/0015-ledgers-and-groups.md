# 0015: One ledger table with groups, as in HisabKitab

Status: Accepted (2026-12-17; the database update is written and tested, not applied)
Date: 2026-12-17

## Context

On 2026-12-17 the owner decided that the foundation is built first, and that where the
old Dikho system and HisabKitab disagree, HisabKitab's layout, functionality and
structure are followed. Dikho keeps its own name, colours and style.

HisabKitab has one list of ledgers. Every ledger is in a group, and a group can have a
parent group. A client is a ledger in Customers, a vendor one in Supplier; banks, taxes,
income and expenses are ledgers too. The group decides which fields the form shows.
Dikho has separate `clients` and `vendors` tables, and nothing for the other accounts.

## Decision

1. `ledger_groups` holds name, parent and whether it is built in (built-in groups cannot
   be changed or deleted). `ledgers` holds every party and account, each in one group.
2. One form and one list serve all ledgers. Clients and Vendors stay in the menu as that
   list, limited to their group, so people find them where they were.
3. The form is a full page, in HisabKitab's order: name and group, party details, tax,
   other details, opening balance, with Save, Save and new, and Back at the bottom.
4. Dikho's own vendor fields (media, sub media, bank account, type, alias) stay, in a
   section of their own.
5. `clients` and `vendors` stay, and stay the only place for a party's details: Android
   1.1.1, the public vendor form, the Email Hub and existing orders use them. Every row
   has one ledger. On each write the database copies the name, status and opening balance
   from the party to its ledger, whoever wrote it. Only the group is the ledger's own.
   There is no writing back, so the two cannot drift apart.
6. Permissions `clients.*` and `vendors.*` keep deciding who may use those two groups.
   Other ledgers need permissions of their own.
7. Build order: groups and ledgers, receipts, payments and journals, units, item groups,
   items. Orders come after them.

## Consequences

- The uncommitted updates `20261217120000_client_details.sql` and
  `20261217150000_vendor_details.sql` stay as they are and go first;
  `20261217180000_ledgers.sql` comes after them.
- The shared form, list, import and export code (`src/features/parties/`,
  `src/lib/partyRecord.js`, `src/lib/partySheet.js`) carries over.
- A client or vendor with entries in the books cannot be deleted, only made inactive.
- `save_client()` and `save_vendor()` replace the opening bills on every save. Matching a
  receipt to an opening bill needs those bills to keep their ids first.

## Receipts, payments and journals

On 2026-12-17 the owner decided that Dikho records these too, like HisabKitab. This
replaces the 2026-12-16 decision to leave payments and balances in HisabKitab. Ledgers
therefore carry double-entry lines from the start, and a closing balance is worked out
from the opening balance and those lines, never typed in or stored by hand.

- An entry is a voucher with two or more lines. Debit equals credit, and a line has one
  side. A receipt debits one bank or cash ledger; a payment credits one.
- Receipts, payments and journals are numbered separately, from 1 in each financial year
  (April to March). A number can also be typed, and is used once a year.
- Nothing dated on or before the lock date can be added, changed or deleted.
- A voucher can be changed or deleted, as in HisabKitab. What it said before is kept in
  `voucher_history`.
- Vouchers are written only by `save_voucher()` and `delete_vouchers()`. One opened form
  saves one voucher, however often it is sent.
- The tables `payments` and `payment_allocations` from before were never used by a screen
  and stay unused.
