# 0017: Tax invoices in the books, editable with history, as in HisabKitab

Status: Accepted (2026-12-18; the database update passes its tests on PostgreSQL 18.7, not applied)
Date: 2026-12-18

## Context

The owner decided on 2026-12-17 that HisabKitab's layout, functionality and structure are
followed, with Dikho's own name, colours and style, and on 2026-12-18 that Dikho gives out
the tax invoice numbers. HisabKitab's sales invoice has the order form's items, charges,
add / less, cess and round off, plus a discount per line (₹ per unit, % of the unit price,
or an amount off the line), the client's PAN, place of supply, PO number and date, and
money received on the form. A saved invoice is in the books at once: the client owes the
total, receipts settle invoices (with adjustments such as TDS), and the list shows paid,
partly paid and unpaid. Anyone may edit a saved invoice.

Dikho's own rule (docs/INVARIANTS.md) was that an issued invoice is never changed without
a correction workflow. The old tables (`invoices`, `invoice_lines`, `invoice_sequences`,
`issue_invoice()`, `payments`, `payment_allocations`) held no rows in production on
2026-12-18.

The owner chose, when asked on 2026-12-18:

- **Edit with history.** Save gives the number at once. People with `invoices.edit` may
  change an invoice until the books are locked for its date. Every change keeps the earlier
  version and who made it. Cancel keeps the number, with a reason.
- **Post like HisabKitab.** A saved invoice debits the client and credits sales, GST,
  charges and round off. Receipts settle invoices, and the form records money received.

## Decision

1. New tables `sales_invoices`, `sales_invoice_lines`, `invoice_charges`, `invoice_files`,
   `invoice_history` and `invoice_settlements`. The old invoice tables stay untouched and
   unused, and the browser no longer reads them.
2. `save_invoice()` works out every amount as `save_order()` does, with the line discount
   (`src/lib/orderTotals.js` does the same in the form). It writes the invoice and posts its
   `sale` voucher in one transaction. A changed invoice first copies what it was into
   `invoice_history`. A repeated request returns the saved invoice.
3. The voucher is the invoice's: `vouchers.kind = 'sale'`, `delete_vouchers()` keeps it,
   and an invoice that is not cancelled always has one. Output GST, cess and round off post
   to ledgers marked by `ledgers.system_key`, which cannot be deleted, moved to another root
   or switched off.
4. Money received on the form becomes receipt vouchers with `from_invoice_id`, settling
   that invoice. `save_receipt()` saves any receipt with the invoices it settles, each with
   an optional ledger it adjusts (such as TDS). Deferred constraint triggers keep, at the
   end of every transaction, a receipt settling no more than it credits each client, an
   invoice settled no more than its total, adjusted amounts entered on their ledger, and no
   settlement on a cancelled invoice. A receipt has exactly one bank or cash line coming
   in; its other debit lines are what it adjusts (a change to `save_voucher()` from ADR 0015,
   which allowed one debit line only).
5. Cancel and delete leave an invoice that receipts settle alone. Cancel keeps the number
   and content, removes the voucher and records the reason. Delete removes the invoice; its
   history stays. Both stop at the books lock.
6. Numbers come from `number_series` with `document = 'sales_invoice'`, as orders do. A
   manual default series is seeded; the series used while HisabKitab also issues invoices
   must not share its prefix.
7. Permissions: `invoices.edit` (edit and cancel), `invoices.delete`, `invoices.export`;
   `invoices.issue` is removed. Seeing a sale voucher needs `invoices.view`.

## Consequences

- An issued invoice can change. The correction workflow is the history, the books lock
  and the rule that a settled invoice is neither cancelled nor moved to another client.
  docs/INVARIANTS.md says so.
- Client balances, receipts and the invoice list agree, because the invoice is the voucher.
- The PDF is drawn from scratch (`src/features/orders/orderPdf.js`), with Original,
  Duplicate and Triplicate copies, Paid and Due, and the HSN summary.
- The sales order "Tax invoice" button opens the order's latest invoice, or a new invoice
  filled from the order. Older orders hold free-text lines, so each needs an item before it
  is saved.
- Android 1.1.1 still draws its own unnumbered tax invoice from a sales order; changing that
  needs an app release.
- Not built: credit notes, e-invoicing and e-way bills, interest, brokers, transporters,
  price lists, custom fields, and mail or WhatsApp sending.
