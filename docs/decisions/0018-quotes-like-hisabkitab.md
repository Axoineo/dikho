# 0018: Estimates and quotes, billed by invoices, as in HisabKitab

Status: Accepted (2026-12-18; the database update passes its tests on PostgreSQL 18.7, not applied)
Date: 2026-12-18

## Context

The owner asked on 2026-12-16 for quotes and estimates beside orders and invoices, and on
2026-12-17 that HisabKitab's layout, functionality and structure are followed, with
Dikho's own name, colours and style. HisabKitab's "Estimate / Quote" is the invoice form
without payments: a title (Pro-forma Invoice, Quotation or Estimate), its own number series
(`PI_1033`), valid for some days or months, items or amounts only, line discounts, charges,
add / less, cess, round off, terms, a bank account and files. Its list shows Open, Expired,
Partially Invoiced, Fully Invoiced, Closed and Cancelled, with the quantity, billed and
pending of each quote, and offers Create Sale, Create Sale Order, Duplicate, Mark as Closed,
Cancel and Delete. A quote is not in the books.

## Decision

1. New tables `quotes`, `quote_lines`, `quote_charges` and `quote_files`
   (`20261220120000_quotes.sql`). They are read-only to signed-in staff with `quotes.view`;
   `save_quote()`, `get_quote()`, `quote_choices()`, `quote_progress()`, `set_quote_state()`
   and `delete_quotes()` run as their owner and check permissions themselves.
2. `save_quote()` works out every amount as `save_invoice()` does and works out
   `valid_until` from the date and the days or months. Lines keep their ids across saves,
   so what invoices bill of a line stays with it. A closed or cancelled quote does not
   change, and a quote that invoices were made from keeps its client.
3. An invoice may name the quote it is for (`sales_invoices.quote_id`) and each line the
   quote line it bills (`sales_invoice_lines.quote_line_id`). Triggers keep the quote's
   client on the invoice, refuse a newly linked closed or cancelled quote, and drop a line
   link that is not a line of that quote. Billed is the quantity of invoice lines that are
   not cancelled; the list caps it at each line's quantity.
4. Status is worked out, not stored: cancelled, closed, fully invoiced (nothing pending),
   partly invoiced (some billed, or any invoice made), expired (past `valid_until`) or open.
5. Close and reopen are the owner's choice at any time. Cancel is refused once invoices
   were made from a quote (close it instead), and delete is refused once any invoice names
   it. A cancelled quote can only be deleted.
6. Numbers come from `number_series` with `document = 'quote'`; a manual default series is
   seeded. Settings (title, terms, contact line, rounding, bank) are in `order_settings`.
7. "Create invoice" fills a new invoice with what is left to bill of each line, its
   discount kept. "Create sales order" fills a new order with the quote's lines; orders have
   no line discount, so a discount is taken off the price.
8. Permissions `quotes.view/create/edit/delete/export` (module "Estimates and quotes"),
   given to the roles that hold the matching sales order permissions.

## Consequences

- The quote PDF is the order PDF with the quote's title, its valid-until date and the
  discount column.
- Sales orders still do not record which quote they came from; their own billed and
  pending quantities are not built.
- Not built: delivery challans, mail and WhatsApp sending, and HisabKitab's "Send Auto
  WhatsApp".
