# Task: Clients, vendors, sales orders and purchase orders do what HisabKitab does

Status: active (phases 0 to 5 and quotes live since 2026-12-18; masters copied from HisabKitab 2026-12-19; sending, document copy and the rest still open)
Owner: Dikho Global Media LLP (owner) with a coding agent
Started: 2026-12-16
Last updated: 2026-12-19

## Goal

Staff can do in Dikho what they do in HisabKitab today for clients, vendors,
sales orders and purchase orders: the same features with the same results, in
Dikho's own design (`docs/DESIGN.md`).

Dikho already has all four modules, so this is an upgrade, not a new build.

## Why now

The owner runs the business on HisabKitab and wants Dikho's main CRM modules to
match it. HisabKitab was explored on 2026-12-16 by using it: the lists, forms,
row menus, import windows and settings of these modules, plus a test client,
vendor, purchase order and quote.

## Non-goals

- Dikho's own features stay: media and sub media, brand, campaign dates, order
  type, courier, approvals, and the profit summary on purchase orders.
- Only what HisabKitab does is matched. Its look, wording and code are not
  copied.
- Left out unless the owner asks: stock movements and the negative stock warning
  (opening stock and re-order level came with items, 2026-12-17), sharing a party with other companies (ADR 0005, one
  organization per instance), e-invoices, e-way bills, GST returns and TCS.
- Staying in HisabKitab for now (owner, 2026-12-16): purchase bills, payments,
  party balances and statements, and credit limits. Delivery challans were
  offered and not chosen.

## Acceptance criteria

- [ ] Every row marked phase 1 to 3 below works in Dikho, or has a recorded
      decision not to build it.
- [ ] A purchase line never appears in a sales order, its total or its invoice.
- [ ] An order total equals its lines plus charges, CESS, add/less and round
      off, and the list, details panel, PDF and Android app show the same one.
- [ ] Existing orders keep their totals after the migrations.
- [ ] Editing an order in Android 1.1.1 does not lose its new fields or change
      its total wrongly.
- [ ] Without the matching permission, an action is hidden in the app and
      refused by RLS.
- [ ] `npm run check` and `scripts/db/verify-local.sh` pass, and the preview
      harness is checked in light and dark, down to 360px wide.

## Fix first: purchase lines are treated as sales lines

A purchase line also carries its sales order's `sales_order_id` (the column
cannot be empty). Three web reads load lines by that id without leaving the
purchase lines out:

| Read | What goes wrong |
| --- | --- |
| `SalesOrdersPage.jsx:748`, details panel | The vendor's line is listed as a client item, and a warning suggests opening and saving the order |
| `SalesOrdersPage.jsx:230`, edit form | Saving with no changes adds the vendor cost to the order total. Removing the extra line deletes it from the purchase order |
| `generateTaxInvoice.js:12`, tax invoice | The client's PDF lists what Dikho pays the vendor, and its lines no longer add up to its total |

Reproduced on 2026-12-16 in `scripts/preview/crm.html` with sample data. Saving
SO/2026/0001 unchanged took its total from 1,47,500 to 2,53,700. Removing the
extra line instead left PO/2026/0001 with a total of 1,06,200 and no lines.

It affects staff who can view purchase orders; RLS hides purchase lines from
everyone else. `PurchaseOrdersPage.jsx:610` and the Android app
(`sales_orders_controller.dart:137`) already filter correctly. `origin/main`
has the same code.

Fixed in code on 2026-12-16, not deployed (see Work completed). An order whose
total was already raised shows "The items add up to..." in its details panel,
and opening and saving it puts the total right. A purchase order that lost its
line needs the line added again.

Still to do once it is live: look for sales orders whose stored total differs
from the sum of their own sales lines, and for purchase orders with no lines.
Live orders have not been checked.

## What HisabKitab does and where Dikho stands

Phases are explained under Plan. "Later" means it stays in HisabKitab for now,
and "Ask" means the owner decides first.

### Clients and vendors

HisabKitab keeps one list of parties (ledgers): clients are in the Customers
group, vendors in the Supplier group.

| Feature | HisabKitab | Dikho today | Phase |
| --- | --- | --- | --- |
| GSTIN lookup | Runs at 15 characters and fills name, address, state, city, PIN code, PAN, entity type and registration type. An invalid number gets an inline error | Built (`useGstinLookup.js`, `/gstn/:gstin`), but only the public vendor form uses it | 1 |
| Duplicate GSTIN | Warns and names the existing party; saving is still allowed | No warning, and no unique rule in the database | 1 |
| Addresses | Several billing addresses, each with its own name and GSTIN, plus a shipping (client) or dispatch (vendor) address that can copy billing | Client: one. Vendor: one in the form, though the table holds several | 1 |
| Contact | Contact person, two phones, email | One phone | 1 |
| Tax details | PAN, entity type, CIN for companies. Registration starts as Unregistered; Regular and Composition need a GSTIN | PAN, registration, GSTIN date | 1 |
| Credit period | Days or months | Vendor: days from invoice date or campaign end. Client: none | 1 |
| Opening balance | Debit or credit, optionally bill by bill. Vendors start on credit | Vendor: an amount without debit or credit. Client: none | 1 |
| Documents | Upload, up to 2 MB | Vendor: one, up to 10 MB. Client: none | 1 |
| Save and add another | Yes | No | 1 |
| List tools | Sort, search in a column, status switch in the row, status and group filters, hide zero balances, balance as on a date, pages of 10, 25, 50 or 150 | Client: search. Vendor: search and filters. No sorting; status changes only in the form | 1 |
| Excel import | .xlsx, .xls or .csv with a sample file. Can fetch details by GSTIN, and can update existing parties matched by name (blank cells keep the old value) | No | 1 |
| Excel export | Yes | Built for both (`partySheet.js`) | 1 |
| Delete | One or many | No | 1 |
| TDS | Vendor: applicable or not, TDS ledger, rate | Percentage and section, clients and vendors | Have |
| Credit limit | Client: by amount, number of invoices or both; warn or block | No | Later |
| Closing balance, statement | Balance in the list and in order forms. The name opens a statement with debit, credit and running balance for a date range, to print, share or export | No | Later |
| Other fields | Interest rate, broker and brokerage, transporter, price list, licence details, GST return status, custom fields | No | Ask |

### Items

| Feature | HisabKitab | Dikho today | Phase |
| --- | --- | --- | --- |
| Item list | Name, category, goods or service, description, images, SKU | Each order line is typed by hand | 2 |
| Units | Primary and secondary, with decimals | No | 2 |
| Tax | HSN/SAC search, GST rate, CESS, reverse charge | No HSN/SAC on orders | 2 |
| Prices | MRP, sale and purchase price per unit, with discounts | No | 2 |
| GST rates | NA, Exempt, No supply, 0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 13.8, 18, 28, 40 | 0, 5, 12, 18, 28 or a custom rate. `invoice_lines` accepts only the first five | 2 |

### Order form

HisabKitab's quote and purchase order share one design. Its sales order could
not be opened (see Not seen).

| Feature | HisabKitab | Dikho today | Phase |
| --- | --- | --- | --- |
| Number | Series with prefix, number and suffix: manual, automatic, automatic with override, or automatic for several users. Can restart each financial year | Typed by hand; a repeated number is not caught | 2 |
| Title | Chosen from a list that can be added to | Fixed | 3 |
| Party | Any client or vendor, can be added from the form, with current balance | SO: client, saved by name and not by id. PO: vendor and vendor address, both required | 3 |
| Link to a sales order | None: a purchase order stands alone | Required on every purchase order | 3 |
| Validity | Valid for a number of days or months | No | 3 |
| Address | Billing address picked from the party | PO: vendor address. SO: none | 3 |
| Item lines | Item, description, unit, HSN/SAC, quantity, unit price with or without tax, two discounts, GST rate, total | Name, amount before tax, GST type, GST rate, tax | 3 |
| Amount-only lines | A second layout with an account, HSN/SAC, amount and GST rate | Closest to what Dikho has | 3 |
| GST split | CGST with SGST, or IGST, worked out | Picked by hand on every line | 3 |
| Footer | Additional charges in rupees or percent with their own GST, CESS, add/less, round off, terms, file upload | None of these on the order | 3 |
| Saving | Save, save and add another, save and print | Save | 3 |
| Bank account | Picked on a quote | Fixed on the invoice template | 4 |

### Order list and life cycle

| Feature | HisabKitab | Dikho today | Phase |
| --- | --- | --- | --- |
| Status | Open, Expired, Partially Invoiced, Fully Invoiced, Cancelled, Closed | SO: Draft, Pending Approval, Approved, In Progress, Completed, Cancelled, set by hand | 3 |
| Row actions | Edit, view, PDF, duplicate, cancel, close, undo close. Closing and cancelling ask first. A cancelled row keeps only its number and date, and can only be deleted | Details and edit. Tax invoice on SO only | 3 |
| Filters | Status, party, date range | SO: search and status. PO: search | 3 |
| Columns and totals | Choose from 37 columns; a totals row above the list | Fixed columns, no totals row | 3 |
| Excel import | Item or amount-only layout, each with a sample file | No | 3 |
| PDF | Single document and list | SO: tax invoice. PO: none | 3 |
| Excel export, delete, bulk actions | Export, delete and email, for one or many | No | 3 (email: 6) |
| Billed and pending quantity | Shown on each purchase order | No quantities | SO: 5. PO: later, needs purchase bills |
| Convert | Quote to sales order, sale or delivery challan. Purchase order to bill; several can go into one | No | Quote to SO: 4. SO or quote to invoice: 5 |
| Send | Email, automatic WhatsApp, WhatsApp by hand | No | 6 |
| Lock | Older entries can be locked | No | Ask |

### Dikho's tax invoice today

Found while testing; it needs fixing in phase 3 whatever else is decided.

- It never prints the client's GSTIN, PAN or address, or any HSN/SAC. The order
  tables have no such columns, and nothing looks the client up.
- Every line says "1 PCS".
- The invoice number and date are the order's. `issue_invoice()` can already
  give real invoice numbers, but no screen uses it.
- CGST, SGST and IGST are not shown separately.

HisabKitab's PDF has the logo, a tax summary, the amount in words, bank details
with a QR code, terms and a signatory.

## Not seen in HisabKitab

- The Sale Order screen. This login gets "403 Access denied", also when turning
  a quote into a sales order.
- The warning or block when a sale goes over the credit limit. A quote over the
  limit saved without one.
- Billing part of a purchase order, and what happens when a party that is in use
  is deleted.

## Constraints and assumptions

- The Android app has its own screens for all four modules on the same tables.
  It works out order totals from the lines alone, so an order with charges or
  round off would lose them when edited there. It needs a release, or a guard
  in the database, before phase 3 goes live.
- The rule that a total is the amount before tax plus tax is in
  `docs/INVARIANTS.md`, `reconcileSalesOrderTotals`, `reconcilePOTotals`, the
  Android `reconcileTotals` and the `invoices_check` constraint. Charges, CESS,
  add/less and round off change all of them together.
- `writeRows` (sales and purchase orders) drops any column the database does not
  have and saves the rest without saying so. Make it fail loudly before adding
  columns, or new fields could be lost without anyone noticing.
- New tables need RLS, the `staff members only` policy and
  `public.apply_crud_policies(...)`. Migrations only go forward, and applying
  them to production needs the owner's explicit yes.

## Data model proposal

To review before the first migration.

- Keep `salesorder` and `salesorderdocument` and only add columns, so existing
  orders and the Android app keep working.
- Lines: item, description, HSN/SAC, unit, quantity, unit price, whether the
  price includes tax, discounts, GST rate, CESS. `taxable_amount` stays the
  amount before tax.
- Orders: client id, title, number series, valid until, billing and shipping
  address as they were on the day, terms, notes, charges, CESS, add/less, round
  off, and who closed or cancelled it and when.
- New tables: items, units, client addresses, number series, order charges and
  order files. Phases 4 and 5 add links between documents, for billed quantity.
- Numbers are given out by the database in one step, as `issue_invoice()` does
  with `invoice_sequences`, so two people saving together cannot get the same.
- A purchase order without a sales order needs `sales_order_id` to be optional
  on purchase lines.

## Plan

0. Fix the purchase line problem, shipped first in a small pull request.
1. Clients and vendors.
2. Items, units, HSN/SAC, GST rates and number series.
3. Sales orders and purchase orders, with PDFs and a correct tax invoice.
4. Quotes, estimates and pro-forma invoices, and turning one into a sales order or invoice
   (ADR 0018).
5. Sales invoices, posted to the books, made from scratch or from a sales order (ADR 0017;
   new tables, because the old ones were empty). Billed and pending quantity is still to do.
6. Sending orders, quotes and invoices by email and WhatsApp.
7. Copying the existing HisabKitab records, only after the owner has tested.

## Decisions made

- 2026-12-16 (owner): match HisabKitab's features and behavior.
- 2026-12-16 (owner): Dikho works beside HisabKitab for now. It does get sales
  invoices; purchase bills, payments and balances stay in HisabKitab.
- 2026-12-18 (owner): Dikho gives out the tax invoice numbers. Phase 5 numbers invoices
  with Dikho's own series (number series, as for orders). While HisabKitab still issues
  invoices too, its series and Dikho's must not share a prefix, so no number is used twice.
- 2026-12-16 (owner): sales orders follow HisabKitab's quote and purchase order
  design, because its Sale Order screen could not be opened.
- 2026-12-16 (owner): add quotes and estimates, invoices, and sending by email
  and WhatsApp.
- 2026-12-16 (owner): existing records are copied after the owner has tested.
- 2026-12-16 (owner): add Excel export, delete and bulk actions, each behind its
  permission. This replaces the 2026-10-28 decisions not to restore export and
  to keep orders non-deletable.
- 2026-12-17 (owner): build the foundation first. Where the old system and HisabKitab
  disagree, follow HisabKitab in layout, functionality and structure; the look stays
  Dikho's. This replaces "Dikho's own design" under Goal wherever they differ, and leads
  to one ledger table with groups: ADR 0015 (proposed).
- 2026-12-17 (owner): Dikho records receipts, payments and journals too. This replaces
  the 2026-12-16 decision to leave payments and balances in HisabKitab.
- 2026-12-18 (owner): a saved invoice can be edited, with history, until the books are
  locked for its date; cancel keeps the number with a reason. This replaces, for tax
  invoices, the rule that issued documents are not changed (ADR 0017).
- 2026-12-18 (owner): a saved invoice posts to the books; receipts settle invoices, with
  adjustments such as TDS, and the invoice form records money received.

Assumed by the agent, for the owner to correct:

- Clients and vendors stay two menu entries with their own permissions (ADR 0015).
- The item list is part of the order work, because HisabKitab's order lines pick
  from it.
- A purchase order can be saved without a sales order. When there is one, the
  link and the profit summary stay.
- 2026-12-18 (owner): set production up with what is built now. Credit and debit notes
  and delivery challans are left out for now.

## Open questions for the owner

None of these block phases 0 to 3.

1. Answered 2026-12-18: Dikho gives out the tax invoice numbers (see Decisions made).
2. Are interest rate, brokers, transporters, price lists, custom fields and the
   entry lock used in practice?

## Relevant sources

- Code: `src/features/{clients,vendors,sales-orders,purchase-orders,invoices}/`,
  `src/lib/gst.js`, `src/lib/writeRows.js`, `src/lib/useGstinLookup.js`,
  `dikho-mobile/lib/features/`.
- Rules: `docs/INVARIANTS.md` (Financial data), `docs/PERMISSIONS.md`,
  `docs/DESIGN.md`, ADR 0005, ADR 0007, ADR 0012.
- Database: `supabase/migrations/20261006150000_user_management.sql` (RLS for
  orders and lines).

## Work completed

- HisabKitab explored and compared with Dikho's code.
- Phase 0: `src/lib/salesOrderLines.js` is now the only read of a sales order's
  lines and leaves purchase lines out. The sales order panel and edit form, the
  tax invoice and the purchase order form all use it. Test:
  `tests/sales-order-lines.test.js`.

- Phase 1, clients: built, tested in the preview and on a real PostgreSQL (last section).

- Masters copied from HisabKitab to live Dikho on 2026-12-19 (owner's go-ahead, through
  the app's own import windows): 28 clients (Customers group), 31 vendors (Supplier group),
  72 goods and 9 services. The ZZ TEST ledgers were left out. Before that, at the owner's
  request, the old test records were deleted: 6 clients, 4 vendors (and their ledgers),
  6 sales orders and 1 purchase order. Leads were kept. Afterwards: 67 ledgers, no orders.
- HisabKitab's own export did not import as it was. The importers know its headers but
  not some of its values, so the files were converted first: "GST Register Regular",
  entity types ending in "(C)", "(F)" and so on, units such as "PCS-PIECES", and the
  headers "Person Name", "Person Email", "Selling/Purchase Price Type" and "Opening Rate
  (Without GST)". Fixed in code the same day, not deployed: `src/lib/partySheet.js` and
  `src/lib/itemSheet.js` now read them, and the untouched export plans 135 of its 142 rows
  (before: 13). The 7 left are the inconsistent records below, each with its reason.
  Tests: the "own export" cases in `tests/client-sheet.test.js` and
  `tests/item-sheet.test.js`. A negative opening stock is refused as "at most 4 decimals",
  which is the wrong reason.
- Records HisabKitab had inconsistent were changed in the copy: 3 vendors marked
  Unregistered that have a GSTIN were imported as Registered, 1 marked Registered without
  a GSTIN as Unregistered, and 3 items with negative opening stock without opening stock.
  Not copied, as Dikho has no field for them: one client's credit limit and interest rate.

## Remaining work

- Set the invoice and quote number series in Settings (all four series start as Manual) and
  fill in each list's settings. The invoice prefix must differ from HisabKitab's while both
  issue invoices.
- Then what the sections below leave open: sending by email and WhatsApp, billed and pending
  on sales orders, purchase bills, reports, copying the HisabKitab orders, invoices and quotes, the Android
  invoice. Credit and debit notes and delivery challans are left out for now (owner,
  2026-12-18).

## Verification

| Check | Result | Evidence/notes |
| --- | --- | --- |
| Purchase line problem reproduced | yes | Local harness, sample data: panel, unchanged save, line removal and invoice PDF |
| Same steps after the fix | pass | One item in the panel, total stays 1,47,500, invoice has the client's line only, purchase order keeps its line and total, a raised total is corrected on save |
| HisabKitab totals | correct | 10 x 1,000 at 18% gave 11,800 |
| HisabKitab close, undo close, cancel | work | On a test purchase order |
| `npm run check` | pass | 2026-12-17: lint 0 errors, 415/415 tests, build, secret scan. Covers the pure rules of clients, not the screens, the migration or RLS |
| `scripts/db/verify-local.sh` | pass | 2026-12-17, PostgreSQL 18.7: all 30 migrations apply, all 5 SQL test files pass. `clients.sql` also caught 25 of 25 deliberately broken versions of the client migration |
| Client migration on untidy old rows, and applied twice | pass | Double, empty and very long names, odd statuses: old rows unchanged |
| The clients code on a real database | pass | Last section. Through a small stand-in for PostgREST and Storage, so Supabase's own services are not covered |
| Live database | applied and checked | 2026-12-18: the 8 migrations of this task are in production under their file names (37 in all). Read-only checks: 28 new tables with RLS on, the 26 functions with a safe `search_path` and no `anon` execute, 3 Storage policies each for `order_files`, `invoice_files` and `quote_files`, a ledger for each of the 6 clients and 4 vendors, quote permissions matching sales order ones in every template. Supabase's security advisor: only the expected "signed-in users can run security definer functions" warnings and leaked-password protection off |
| Live site | deployed | PR 75 merged 2026-12-18; manage.dikho.in serves the quote and invoice screens. Not clicked through signed in |

## Risks, blockers and rollback

- Risk: totals change in the web app, database and Android app together.
- Blocker: none for phases 0 to 3.
- Rollback: added columns and tables can stay unused; revert the web branch.

## Clients: where the build stands (2026-12-17)

Built and tested in the browser, uncommitted, on `feat/crm-hisabkitab-parity`: the
form, list (sort, filters, status switch, bulk actions, delete, export), details
panel and Excel import with an optional GST directory lookup
(`src/features/clients/`, `src/lib/clientRecord.js`, `src/lib/clientSheet.js`),
migration `20261217120000_client_details.sql` and `supabase/tests/clients.sql`.

Tested in the preview (`scripts/preview/crm.html?page=/clients`), where a stand-in
answers for the database: every field and action, wrong values, failed and offline
requests, keyboard, desktop and phone, light and dark, `role=viewer`, `db=old`,
`gst=v2`. The owner's 28 HisabKitab clients and their 12 shipping addresses were
brought in through the import and the form, compared field by field, opened and saved
unchanged, exported, changed in the file and imported again.

Tested on a throwaway PostgreSQL 18.7 with all migrations, by running the dashboard's
own client code against it as people with different rights:

- The same 28 clients through import, form and export.
- Every search, filter, sort and page, against answers worked out separately; lists of
  260 and 2,345 clients.
- Every field at its limit and one past it, 50 further addresses, 500 bills, and about
  2,200 random forms and 1,300 messy sheet rows. What the form accepts, the database
  accepts and gives back the same.
- Status, deleting, names in use, documents and their files. People who may only view,
  only add, not edit or not delete, or who are not staff, are refused and change nothing.
- The row the Android app 1.1.1 and the dashboard live today write: both keep working,
  and leave addresses, bills, documents and the balance alone.

That found four faults, all fixed: amounts with a third decimal were shown and sent
unrounded while the database rounds; values longer than their box, possible only from a
sheet, and bills adding up to more than the balance can hold were refused with a vague
message; so was a cell holding a null character or half an emoji.

Not done yet, in this order:

1. Import a file HisabKitab itself exported. The test file used the labels on its
   screens; the exact headers of its export are not known. A header the import does
   not know can be picked by hand.
2. Try Android 1.1.1 on a phone. A name already in use is now refused; the app answers
   "That could not be saved (409). Check the details and try again.", without saying
   that the name is the reason.
3. After the migration is applied, with the owner's go-ahead: save, import and delete
   one client and open one document on the live site. Supabase's own API and file
   server, and PostgreSQL 17, have not been tried.

The migration must be applied before the new dashboard goes live: saving and deleting
clients need its functions.

Left out on purpose: groups, use in other companies, brokers, transporters, price
lists, custom fields, alias and print name. Later, with invoices: credit limit, closing
balance and statement. One row of a sheet holds one shipping address, the one in use.
Without API Setu's V2 the GST directory gives no street address.

Seen on the way, for the order phase: the sales order and purchase order lists say "no
match" when they could not load.

The pop-up form described here became a page of its own on the same day (last section).

## Ledgers, groups and entries: where the build stands (2026-12-17)

The foundation the owner asked for first (ADR 0015). Built, uncommitted, not applied to
any shared database:

- Migration `20261217180000_ledgers.sql` and `supabase/tests/ledgers.sql`.
- Ledgers and Groups (`src/features/ledgers/`, `src/lib/ledgerRecord.js`); receipts,
  payments, journals and the lock date (`src/features/vouchers/`,
  `src/lib/voucherRecord.js`); the full-page form (`src/components/crm/FormPage.jsx`).

Tested: the migrations and their allow and deny checks on a throwaway PostgreSQL 18.7;
the screens in the preview, where a stand-in answers for the database: every field and
button, wrong values, a used number, a locked date, unequal sides, an answer lost on the
way and the form sent again, balances after each change, `role=viewer`, `db=old`, phone
and desktop, light and dark. Going offline was tried on Ledgers only. The screens have not
run against a real database, nor Supabase's own API.

HisabKitab has these and Dikho does not yet:

- Ledgers: Excel import and export, expense type with its GST switch, UPI QR code,
  statement of a ledger.
- Entries: "Settle invoices", documents, print and PDF, Excel import and export, choosing
  columns, previous and next arrows.

The Android app has no menu entries for these pages.

## Vendors, and both forms as pages (2026-12-17)

Built, uncommitted:

- Vendors use the same screens as clients (`src/features/parties/`), with their own fields
  in `src/features/vendors/`, `src/lib/vendorRecord.js` and `src/lib/vendorSheet.js`.
- Both forms are pages (`/clients/new`, `/clients/:id`, `/vendors/new`, `/vendors/:id`) with
  the group on them. The list comes back with its search, order, page and open row.
- The ledger of a client or vendor opens that form. A new ledger in one of their groups
  goes on as a new client or vendor with its name and group.

Tested in the preview, where a stand-in answers for the database: every field, wrong
values, going offline, a document that fails, changing the main address, bills, groups,
deleting, export and import, for both; `role=viewer`, `db=old`, phone width and dark for
vendors. `tests/vendor-record.test.js` and `tests/vendor-sheet.test.js` hold the rules.

Not tried: these screens against a real database or Supabase's own API, the owner's
HisabKitab vendors, the vendor half of a file HisabKitab exported. The migrations did not
change, so their SQL tests were not run again.

## Units, item groups and items (2026-12-17)

Built, uncommitted, not applied to any database:

- Migration `20261217210000_items.sql` and `supabase/tests/items.sql`.
- `src/features/items/`, `src/lib/itemRecord.js`, `src/lib/itemSheet.js`,
  `src/lib/barcode.js`. Item groups and ledger groups share one page (`GroupsPage`).

Tested in the preview, where a stand-in answers for the database: every field and button,
wrong values, names and SKUs used twice, a failed save, a failed image, copying, bulk
actions, columns, groups, units, import and export; `role=viewer`, `db=old`, phone width
and dark. `tests/item-record.test.js` and `tests/item-sheet.test.js` hold the rules.

The migrations and all 8 SQL test files passed on a throwaway PostgreSQL 18.7, with allow
and deny checks for each role. What the form sends for 34 items was saved by the real
`save_item()` and read back the same, second-unit rounding included.

Not tried:

- These screens against a real database or Supabase's own API, and PostgreSQL 17.
- A printed barcode has not been read by a scanner.
- A real HisabKitab item export; only its column names as seen on its screens.

Left out: alias, brand, print name, slab prices, schemes, a third unit and custom fields
(all off in the owner's account), use in other companies, Tally, SVG images (they can
carry scripts). Closing stock and last sale or purchase price need orders and invoices to
carry items first.

Next: number series (below), then orders that use items.

## Number series (2026-12-17)

Built, uncommitted, not applied to any database:

- Migration `20261217230000_number_series.sql` and `supabase/tests/number_series.sql`.
- Settings, Numbering (`src/features/settings/NumberingSettings.jsx`), the series and number
  on both order forms (`src/features/numbering/`), `src/lib/numberSeries.js`.

Tested in the preview, where a stand-in answers for the database: every field and button,
all four methods, a number taken meanwhile, a repeat, failed requests, adding and changing a
series from the order form, editing orders, deleting; `role=viewer`, `db=old`, 360px wide and
dark. `tests/number-series.test.js` holds the rules of the forms.

All 34 migrations and all 9 SQL test files passed on a throwaway PostgreSQL 18.7
(`scripts/db/verify-local.sh`), with allow and deny checks for each role. On the same
server, 20 connections saved 1,000 orders at once through two series with the same prefix:
1,000 different numbers, no gap. The form and the database fill in a prefix the same way on
every day from 2024 to 2028.

Not tried: these screens against a real database or Supabase's own API, PostgreSQL 17, and
the Android app on a phone (it now gets a 409 for a repeated number).

Different from HisabKitab on purpose: the month and year in a prefix come from the order's
date (there they are typed again by hand); a repeated number is refused; the start number has
digits only; a default series and one with orders cannot be deleted; titles come with the
order phase.

HisabKitab numbers the tax invoices today, in one series that runs on over the months.
`issue_invoice()` makes the same format but starts again each month. Open question 1 has to
be answered before phase 5.

## Orders (2026-12-18)

Built, uncommitted, not applied to any database:

- Migration `20261218120000_orders.sql`, `supabase/tests/orders.sql`, ADR 0016.
- `src/features/orders/` (list, form page, lines, totals, dialogs, PDF page and
  `orderPdf.js`), `src/lib/orderRecord.js`, `src/lib/orderTotals.js`; the tax invoice
  (`src/features/invoices/generateTaxInvoice.js`) now uses the same PDF builder, drawn from
  scratch: no printed template.
- CSP: `blob:` in `frame-src`, for the PDF shown in the page.

Tested in the preview: new sales and purchase orders, picking clients, vendors, addresses,
items and ledgers, adding a client, item or ledger from the form, both layouts, charges,
add / less, typed cess and round off, the sales order link and margin, settings, editing an
older order, close, reopen, cancel, duplicate, a refused save, `db=old`, `role=viewer`,
360px wide and dark; the PDF at A4 and A5 with 35 lines over several pages. Chromium shows a
PDF frame under the production CSP with `frame-src blob:` and `object-src 'none'`.
`tests/order-totals.test.js` and `tests/order-record.test.js` hold the rules. All 35
migrations and 10 SQL test files passed on PostgreSQL 18.7 before the local copy was
cleared; the update has not changed since.

Not tried: a real database, PostgreSQL 17, Android 1.1.1 against an order with a layout,
printing on paper, the old order pages (`SalesOrdersPage.jsx`, `PurchaseOrdersPage.jsx`),
which are no longer routed but still in the tree.

## Tax invoices (2026-12-18)

Built, uncommitted, not applied to any database:

- Migration `20261219120000_invoices.sql`, `supabase/tests/invoices.sql`, ADR 0017.
- `save_voucher()` in `20261217180000_ledgers.sql` (not applied anywhere) now lets a receipt
  debit adjusted ledgers such as TDS besides its one bank or cash line; before, a receipt
  settling an invoice with TDS was refused.
- `src/features/invoices/` (list, form page, settle table, API), `src/lib/invoiceRecord.js`,
  the line discount in `src/lib/orderTotals.js` and the order lines, the invoice PDF in
  `orderPdf.js`, a receipt that settles invoices in `VoucherForm.jsx`. The sales order
  "Tax invoice" button opens the order's invoice or starts one from it.
- Preview stand-in `scripts/preview/invoices-db.js`.

Tested in the preview: a new invoice with client details filled in, a % discount, IGST, part
payment on the form (it became a receipt), the list's sums and statuses, a receipt from the
row menu settling the rest with TDS and loading back, Paid afterwards, the PDF with discount,
PO, round off, Paid and Due, an edit with the total-change warning and "changed once",
cancel with a reason (read only afterwards, out of the sums), an invoice from an older sales
order (client details from the client, each free-text line asks for an item), a viewer, a
refused save, a date in locked books, 375px and 360px wide, dark. Fixed on the way: the
discount column overflowed on phones, the settle rows had no labels on phones, the payment
row was cramped. `tests/invoice-record.test.js` holds the rules; `npm run check` passed.

SQL tests (2026-12-18, PostgreSQL 18.7 downloaded again with the owner's yes): all 36
migrations apply and all 11 test files pass. `invoices.sql` covers the discount figures, the
posted entry (balanced, GST and round off on the system ledgers), numbering from a series,
repeated saves, changes with history and a stale save, money received on the form, a receipt
with TDS, every settlement limit, cancel and delete, a viewer, staff without permission, a
non-staff session, anonymous access, and the books lock. They found three things, now fixed:
receipts with TDS were refused, a stale save in the same transaction slipped through
(`updated_at` now uses the clock), and the number series test counted invoice series.

Not tried: a real database, Storage policies for `invoice_files`, Android,
printing on paper, Excel export of invoices. Not built: billed and pending quantity of a
sales order, credit notes, e-invoices, sending by mail or WhatsApp.

## Estimates and quotes (2026-12-18)

Built, uncommitted, not applied to any database:

- Migration `20261220120000_quotes.sql`, `supabase/tests/quotes.sql`, ADR 0018. The invoice
  migration (not applied anywhere) gained `sales_invoices.quote_id` and
  `sales_invoice_lines.quote_line_id`; the quotes migration adds their keys and checks.
- `src/features/quotes/` (list, form page, API), `src/lib/quoteRecord.js`, quotes in the PDF
  page, the menu, routes, access and number series. "Create invoice" and "Create sales
  order" start from a quote.
- Preview stand-in `scripts/preview/quotes-db.js`; the number and invoice stand-ins know
  quotes.

Tested in the preview: the list with Open, Expired, Partly invoiced, Fully invoiced and
Closed; the row menu of each; a quote's billed and pending with its invoice linked; an
invoice from a quote (only what is left: 1 of 2 boards, 10 banners with their 5% discount),
saved and linked line by line, after which the quote was Fully invoiced; close, reopen,
cancel and delete from the list; an empty save stopped with its messages; a new quote with a
client, an item, quantity 25, a ₹50 discount and 15 days (valid until worked out, PI_1035
given), saved and printed; a sales order from a quote, the discount taken off the price,
saved; a viewer (no new, no menu, read only); 360px wide in dark.

Fixed on the way:

- A discount typed on a new line, its kind never chosen, was left out of the totals and
  dropped on save, on invoices too: the select showed ₹ but the line had no kind. Lines
  without a kind are now ₹ (`orderRecord.js`, `invoiceRecord.js`, a test in
  `tests/quote-record.test.js`).
- A closed quote's list menu offered a sales order that its form did not.
- The cancel question said an invoiced quote would be closed; it is refused.
- The "Valid for" box was squashed on phones.

Checks: `npm run check` passed (505 tests, build, secret scan); `scripts/db/verify-local.sh`
on PostgreSQL 18.7: all 37 migrations apply and all 12 SQL test files pass. `quotes.sql`
covers the figures and valid-until, numbering, repeats and stale saves, line ids across
saves, billing through invoices (capped, cancelled invoices not counted, foreign lines
dropped, another client refused), close, reopen, cancel and delete rules, a viewer, staff
without permission, a non-staff session and anonymous access.

Not tried: a real database, Storage policies for `quote_files`, printing on paper, Excel
export. Not built: a sales order remembering its quote, delivery challans, sending by mail
or WhatsApp.
