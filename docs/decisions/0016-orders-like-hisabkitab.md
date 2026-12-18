# 0016: Sales and purchase orders worked out in the database, as in HisabKitab

Status: Accepted (2026-12-18; the database update is written and tested, not applied)
Date: 2026-12-18

## Context

The owner decided on 2026-12-17 that HisabKitab's layout, functionality and structure are
followed, with Dikho's own name, colours and style. HisabKitab's quote and purchase order
share one form: items with quantity, unit, HSN/SAC and GST rate (or ledgers with amounts
only), additional charges with their own GST, add / less after tax, an editable cess and
round off, terms, files, and Save, Save and new, Save and print. Its list adds up the
orders shown and offers close, cancel and duplicate.

Dikho kept a sales order's lines as one taxable amount each, and the totals as the client
sent them. Android 1.1.1 still works totals out from the lines alone.

## Decision

1. Sales orders and purchase orders stay in `salesorder` and `salesorderdocument` (a row
   with `vendor_address_id` is a purchase order), so Android, the tax invoice and RLS keep
   working. New columns hold the client, title, validity, the addresses and GSTIN as they
   were on the day, terms, bank, the GST split, cess, add / less and round off. A line holds
   item or ledger, description, HSN/SAC, unit, quantity, price and GST rate.
2. `save_order()` works out every amount (per-line CGST/SGST rounding, % charges of the
   item total, tax-inclusive prices, typed cess and round off) and writes the order, its
   lines and charges at once. `src/lib/orderTotals.js` does the same in the form; 5,000
   random orders gave the same 268,868 figures. A repeated request returns the saved order.
3. An order made by `save_order()` has a `layout`. Android may change its dates, stage and
   notes but not its money or party. Older orders keep their saved totals until someone
   saves them in the new form.
4. Closed and cancelled orders do not change. A cancelled order keeps its content (HisabKitab
   empties it) and counts for nothing in the list's totals.
5. One set of screens serves both kinds: list, form page, and a PDF page. The PDF and the
   tax invoice are drawn from scratch with pdf-lib in HisabKitab's layout; the printed
   template is no longer used. The page shows the PDF in a frame, so the CSP allows
   `blob:` in `frame-src` (only); `object-src` stays `'none'`.
6. `order_settings` holds the title, terms, contact line, rounding and bank a new order of
   each kind starts with, changed by whoever has `settings.manage`.

## Consequences

- The update must be applied before the dashboard that uses it: without it the order list
  still opens, but the form says a database update is needed.
- Items, ledgers, units and clients used by orders cannot be deleted; a sales order with a
  purchase order made for it neither.
- Not built now: Excel import of orders, discounts, broker, transport, consignee, dispatch
  address and custom fields (all off in the owner's HisabKitab setup), a logo or stamp on the
  PDF, booking a purchase, mail and WhatsApp. Real invoice numbers wait for the invoice phase.
