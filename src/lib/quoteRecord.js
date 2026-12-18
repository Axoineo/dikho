// Rules for estimates and quotes that need no browser and no database. A quote in the form
// has the field names of an invoice in the form (order_number, order_date, company), so the
// form pieces of orders and invoices serve it; formToQuote() turns them into the quote's own
// columns. The database checks and works everything out again (20261220120000_quotes.sql).
import { formatDisplayDate } from './format.js'
import { readNumber } from './itemRecord.js'
import { copyInvoice, formToInvoice, invoiceProblems, invoiceToForm, newInvoice, panOf } from './invoiceRecord.js'
import { isEmptyLine, newOrder, orderColumns } from './orderRecord.js'
import { asText } from './partyRecord.js'

export const QUOTE = {
  key: 'quote', module: 'quotes', path: '/quotes', one: 'quote', many: 'quotes', title: 'Estimates and quotes',
  party: 'client', partyTable: 'clients', number: 'Quote number', price: 'sale_price', withGst: 'sale_with_gst', nature: 'income', from: 'Bill to',
  discounts: true,
}
export const isQuote = (kind) => kind?.key === QUOTE.key

// HisabKitab's titles; any other can be typed.
export const QUOTE_TITLES = ['Quotation', 'Estimate', 'Pro-forma Invoice']

let keys = 0
const newKey = () => { keys += 1; return `quote-${keys}` }
const plain = (value) => (value === null || value === undefined ? '' : String(Number(value)))
const day = (value) => asText(value).slice(0, 10)
const quarters = (value) => Math.round((Number(value) || 0) * 10000)

/** A new quote. `settings` is its row of order_settings. */
export function newQuote(date, settings) {
  const { payments: _none, po_number: _po, po_date: _poDate, ...rest } = newInvoice(date, settings)
  return { ...rest, valid_for: '', valid_unit: 'days' }
}

/** A quote as get_quote() returns it. Every line says how much invoices bill of it. */
export function quoteToForm(row) {
  const { payments: _none, po_number: _po, po_date: _poDate, ...form } = invoiceToForm({ ...row, invoice_number: row.quote_number, invoice_date: row.quote_date, payments: [] })
  const billed = new Map(row.lines.map((line) => [line.id, Number(line.billed) || 0]))
  return {
    ...form, valid_for: plain(row.valid_for), valid_unit: row.valid_unit || 'days',
    lines: form.lines.map((line) => ({ ...line, billed: billed.get(line.id) || 0 })),
  }
}

/** A new quote with the contents of another, without its number. */
export function copyQuote(form, date) {
  const copy = copyInvoice({ ...form, payments: [] }, date)
  const { payments: _none, po_number: _po, po_date: _poDate, sales_order_id: _so, ...rest } = copy
  return { ...rest, lines: rest.lines.map((line) => ({ ...line, billed: 0 })) }
}

/** { field: what is wrong }, as invoiceProblems() without the books and payments. */
export function quoteProblems(form, numberProblem = '') {
  const found = invoiceProblems({ ...form, payments: [], po_number: '', po_date: '' }, numberProblem)
  if (form.valid_for.trim() && !(readNumber(form.valid_for, 0) >= 1 && readNumber(form.valid_for, 0) <= 999)) found.valid_for ||= 'Enter 1 to 999, or leave it empty.'
  return found
}

/** What save_quote() takes. A line keeps its id, so what invoices bill of it stays with it. */
export function formToQuote(form, { number, requestId, updatedAt }) {
  const sent = formToInvoice({ ...form, payments: [], po_number: '', po_date: '', sales_order_id: null }, { number, requestId, updatedAt, payments: false })
  const { invoice_number: typed, invoice_date: date, sales_order_id: _so, quote_id: _quote, po_number: _po, po_date: _poDate, ...columns } = sent.p_invoice
  const lines = form.lines.filter((line) => !isEmptyLine(line))
  return {
    p_quote: {
      ...columns, quote_number: typed, quote_date: date,
      valid_for: readNumber(form.valid_for, 0) || null, valid_unit: form.valid_for.trim() ? form.valid_unit : null,
    },
    p_lines: sent.p_lines.map(({ sales_order_line_id: _line, quote_line_id: _quote, ...line }, index) => ({ ...line, id: lines[index]?.id ?? null })),
    p_charges: sent.p_charges,
  }
}

/* ── Invoiced or not ────────────────────────────────────────────────────── */

export const QUOTE_STATES = [
  { value: 'open', label: 'Open' }, { value: 'expired', label: 'Expired' }, { value: 'partly', label: 'Partly invoiced' },
  { value: 'invoiced', label: 'Fully invoiced' }, { value: 'closed', label: 'Closed' }, { value: 'cancelled', label: 'Cancelled' },
]
export const QUOTE_TONES = { open: 'pending', expired: 'inactive', partly: 'pending', invoiced: 'active', closed: 'active', cancelled: 'danger' }
export const quoteStateLabel = (state) => QUOTE_STATES.find((item) => item.value === state).label

/**
 * Where a quote stands. `progress` is its row of quote_progress(): the quantity of its
 * lines, what invoices bill of it and how many invoices were made from it.
 */
export function quoteState(row, progress, today) {
  if (row.cancelled_at) return 'cancelled'
  if (row.closed_at) return 'closed'
  const quantity = quarters(progress?.quantity)
  const billed = quarters(progress?.billed)
  if (quantity > 0 && billed >= quantity) return 'invoiced'
  if (billed > 0 || Number(progress?.invoices) > 0) return 'partly'
  return row.valid_until && day(row.valid_until) < today ? 'expired' : 'open'
}

/** Quantity, billed and still to bill, rounded as the quantities are. */
export function quoteQuantities(progress) {
  const quantity = quarters(progress?.quantity)
  const billed = Math.min(quantity, quarters(progress?.billed))
  return { quantity: quantity / 10000, billed: billed / 10000, pending: (quantity - billed) / 10000 }
}

/* ── Turning a quote into something else ────────────────────────────────── */

/** What is left to bill of a line: one in the amounts-only layout counts as 1. */
const pendingOf = (line, account) => Math.max(0, quarters(account ? 1 : readNumber(line.quantity) || 0) - quarters(line.billed)) / 10000

/**
 * A new invoice for a quote, as HisabKitab's "Create Sale": its client, addresses, terms and
 * bank, and every line with what is left to bill of it. `form` is quoteToForm() of `quote`.
 */
export function invoiceFromQuote(form, quote, date) {
  const account = form.layout === 'account'
  const lines = form.lines.filter((line) => pendingOf(line, account) > 0).map((line) => ({
    ...line, key: newKey(), id: null, so_item_id: null, quote_line_id: line.id, billed: undefined,
    quantity: account ? line.quantity : String(pendingOf(line, account)),
  }))
  const { valid_for: _valid, valid_unit: _unit, ...rest } = form
  return {
    ...newInvoice(date, null), ...rest, title: '', order_number: '', order_date: date, payments: [], sales_order_id: null, quote_id: quote.id,
    party_pan: form.party_pan || panOf(form.party_gstin), lines,
    charges: form.charges.map((row) => ({ ...row, key: newKey() })), adjustments: form.adjustments.map((row) => ({ ...row, key: newKey() })),
  }
}

/** The price of a unit with the line's discount taken off, for an order line, which has none. */
export function priceAfterDiscount(line, account) {
  const price = readNumber(line.unit_price) || 0
  const off = readNumber(line.discount ?? '') || 0
  if (!off) return price
  const quantity = account ? 1 : readNumber(line.quantity) || 0
  const unit = line.discount_kind === 'percent' ? price * (100 - off) / 100
    : line.discount_kind === 'total' || account ? (quantity ? (price * quantity - off) / quantity : price) : price - off
  return Math.round(Math.max(0, unit) * 10000) / 10000
}

/**
 * A new sales order for a quote, as HisabKitab's "Create Sale Order": its client, addresses,
 * lines, charges, terms and bank. An order line has no discount, so its price is after it.
 * `lists` is the first value of every list, as newOrder() takes it.
 */
export function orderFromQuote(form, date, settings, lists = {}) {
  const account = form.layout === 'account'
  const fresh = newOrder(date, settings, lists)
  return {
    ...fresh, title: fresh.title, company: form.company, client_id: form.client_id, party_gstin: form.party_gstin, billing: form.billing, shipping: form.shipping,
    order_client_fullname: form.order_client_fullname, layout: form.layout, price_with_tax: form.price_with_tax, gst_type: form.gst_type,
    terms: form.terms || fresh.terms, bank_ledger_id: form.bank_ledger_id ?? fresh.bank_ledger_id, round_method: form.round_method, cess: form.cess, round_off: null,
    lines: form.lines.map((line) => ({
      ...fresh.lines[0], key: newKey(), item_id: line.item_id, ledger_id: line.ledger_id, name: line.name, description: line.description, unit_id: line.unit_id,
      hsn_code: line.hsn_code, quantity: line.quantity, unit_price: String(priceAfterDiscount(line, account)), gst: line.gst, cess_rate: line.cess_rate,
    })),
    charges: form.charges.map((row) => ({ ...row, key: newKey() })), adjustments: form.adjustments.map((row) => ({ ...row, key: newKey() })),
  }
}

/* ── The list ───────────────────────────────────────────────────────────── */

/** The columns of the list: HisabKitab's. Each row carries `progress`, its row of quote_progress(). */
export function quoteColumns() {
  const shared = Object.fromEntries(orderColumns({ ...QUOTE }).map((column) => [column.key, column]))
  const of = (row) => quoteQuantities(row.progress)
  return [
    { key: 'order_number', head: 'Quote number', width: 150, standard: true, mono: true, value: (row) => asText(row.quote_number), text: (row) => asText(row.quote_number) },
    { key: 'title', head: 'Title', width: 150, standard: true },
    { key: 'company', head: 'Client', width: 220, standard: true, value: (row) => asText(row.party_name), text: (row) => asText(row.party_name) },
    { key: 'party_gstin', head: 'GSTIN', width: 160, mono: true, standard: true },
    { key: 'order_date', head: 'Date', width: 108, standard: true, value: (row) => day(row.quote_date), text: (row) => (row.quote_date ? formatDisplayDate(row.quote_date) : '') },
    { ...shared.validity, standard: true },
    { key: 'valid_until', head: 'Valid until', width: 108, value: (row) => day(row.valid_until), text: (row) => (row.valid_until ? formatDisplayDate(row.valid_until) : '') },
    shared.billing, shared.shipping,
    { ...shared.sub_total, standard: true },
    { ...shared.cgst_total, standard: true }, { ...shared.sgst_total, standard: true }, { ...shared.igst_total, standard: true }, shared.utgst_total, shared.cess_amount,
    shared.tax_total, shared.adjustment_total, { ...shared.round_off, standard: true },
    { ...shared.total, head: 'Total amount', standard: true },
    { key: 'quantity', head: 'Quantity', width: 100, value: (row) => of(row).quantity, text: (row) => String(of(row).quantity) },
    { key: 'billed', head: 'Billed', width: 100, value: (row) => of(row).billed, text: (row) => String(of(row).billed) },
    { key: 'pending', head: 'Pending', width: 100, value: (row) => of(row).pending, text: (row) => String(of(row).pending) },
    shared.created_at,
  ].filter(Boolean)
}

/** For the export: numbers stay numbers. */
export const quoteWorkbook = (rows, columns, cell, today) => ({
  sheetName: 'Quotes',
  headers: [...columns.map((column) => column.head), 'Status'],
  rows: rows.map((row) => [...columns.map((column) => (column.money ? column.value(row) ?? '' : cell(column, row))), quoteStateLabel(quoteState(row, row.progress, today))]),
})

/** A quote with the names of an order, for the PDF that both share. */
export const quoteAsOrder = (row) => ({ ...row, order_number: row.quote_number, order_date: row.quote_date, company: row.party_name, order_client_fullname: row.contact_person })
