// Rules for sales invoices that need no browser and no database. The form reuses the order
// form's pieces, so an invoice in the form has the field names of an order (order_number,
// order_date, company); formToInvoice() turns them into the invoice's own columns. The
// database checks and works everything out again (20261219120000_invoices.sql).
import { formatDisplayDate, formatRupees } from './format.js'
import { isGstinFormatValid, normalizeGstin } from './gstin.js'
import { gstChoice, readNumber } from './itemRecord.js'
import { addressOf, formToOrder, formTotals, isEmptyLine, newOrder, orderColumns, orderProblems, readSigned } from './orderRecord.js'
import { asText } from './partyRecord.js'

export const INVOICE = {
  key: 'sales_invoice', module: 'invoices', path: '/invoices', one: 'invoice', many: 'invoices', title: 'Invoices',
  party: 'client', partyTable: 'clients', number: 'Invoice number', price: 'sale_price', withGst: 'sale_with_gst', nature: 'income', from: 'Bill to',
  // Its lines can have a discount.
  discounts: true,
}
export const isInvoice = (kind) => kind?.key === INVOICE.key

export const DISCOUNTS = [{ value: 'amount', label: '₹', title: 'Off each unit' }, { value: 'percent', label: '%', title: 'Percent of the price' }, { value: 'total', label: 'T', title: 'Off the line total' }]
export const PAYMENT_MODES = ['Cash', 'RTGS', 'NEFT', 'IMPS', 'Cheque', 'Credit card', 'Debit card', 'UPI']
export const MAX_PAYMENTS = 20
export const COPIES = [{ value: 'original', label: 'Original copy' }, { value: 'duplicate', label: 'Duplicate copy' }, { value: 'triplicate', label: 'Triplicate copy' }]

let keys = 0
const newKey = () => { keys += 1; return `inv-${keys}` }
const plain = (value) => (value === null || value === undefined ? '' : String(Number(value)))
const day = (value) => asText(value).slice(0, 10)
const orNull = (text) => asText(text).trim() || null
const cents = (value) => Math.round((Number(value) || 0) * 100)

/** The PAN in a GSTIN: its characters 3 to 12. */
export const panOf = (gstin) => { const code = asText(gstin).trim().toUpperCase(); return isGstinFormatValid(code) ? code.slice(2, 12) : '' }

export const blankPayment = (date, ledgerId = null) => ({ key: newKey(), id: null, ledger_id: ledgerId, voucher_date: date, amount: '', payment_mode: '', reference_number: '' })

/** A new invoice. `settings` is its row of order_settings. */
export function newInvoice(date, settings) {
  return {
    ...newOrder(date, settings), party_pan: '', place_of_supply: '', po_number: '', po_date: '', payments: [], quote_id: null,
  }
}

/** An invoice as get_invoice() returns it. */
export function invoiceToForm(row) {
  const lineOf = (line) => ({
    key: `saved-${line.id}`, id: line.id, item_id: line.item_id ?? null, ledger_id: line.ledger_id ?? null, name: asText(line.name), description: asText(line.description),
    unit_id: line.unit_id ?? null, hsn_code: asText(line.hsn_code), quantity: plain(line.quantity), unit_price: plain(line.unit_price),
    gst: gstChoice({ gst_type: line.gst_kind, gst_rate: line.gst_rate }), cess_rate: plain(line.cess_rate), so_item_id: line.sales_order_line_id ?? null,
    quote_line_id: line.quote_line_id ?? null,
    discount: plain(line.discount_value), discount_kind: line.discount_kind || 'amount',
  })
  const chargeOf = (charge) => ({
    key: `saved-${charge.id}`, kind: charge.kind, ledger_id: charge.ledger_id, name: charge.name, value: plain(charge.value), is_percent: charge.is_percent,
    gst: charge.gst_rate === null ? '' : String(Number(charge.gst_rate)), base: charge.base || 'taxable_and_gst', shown: charge.shown, in_assessable: Boolean(charge.in_assessable),
  })
  return {
    ...newInvoice(day(row.invoice_date), null),
    title: asText(row.title), order_number: asText(row.invoice_number), order_date: day(row.invoice_date),
    company: asText(row.party_name), client_id: row.client_id, party_gstin: asText(row.party_gstin), party_pan: asText(row.party_pan), order_client_fullname: asText(row.contact_person),
    billing: row.billing_address, shipping: row.shipping_address, place_of_supply: asText(row.place_of_supply),
    layout: row.layout, price_with_tax: Boolean(row.price_with_tax), gst_type: row.gst_type,
    lines: row.lines.map(lineOf), charges: row.charges.filter((charge) => charge.kind === 'charge').map(chargeOf), adjustments: row.charges.filter((charge) => charge.kind === 'adjustment').map(chargeOf),
    cess: row.cess_typed ? plain(row.cess_amount) : null, round_off: row.round_typed ? plain(row.round_off) : null, round_method: row.round_method,
    terms: asText(row.terms), bank_ledger_id: row.bank_ledger_id ?? null, sales_order_id: row.sales_order_id ?? null, po_number: asText(row.po_number), po_date: day(row.po_date),
    quote_id: row.quote_id ?? null,
    payments: (row.payments || []).map((payment) => ({
      key: `saved-${payment.id}`, id: payment.id, ledger_id: payment.ledger_id, voucher_date: day(payment.voucher_date), amount: plain(payment.amount),
      payment_mode: asText(payment.payment_mode), reference_number: asText(payment.reference_number),
    })),
  }
}

/** A new invoice with the contents of another: without its number and the money received on it. */
export function copyInvoice(form, date) {
  return {
    ...form, order_number: '', order_date: date, payments: [], sales_order_id: null, po_number: '', po_date: '', quote_id: null,
    lines: form.lines.map((line) => ({ ...line, key: newKey(), id: null, so_item_id: null, quote_line_id: null })),
    charges: form.charges.map((row) => ({ ...row, key: newKey() })), adjustments: form.adjustments.map((row) => ({ ...row, key: newKey() })),
  }
}

/**
 * A new invoice for a sales order: its client, addresses, lines, charges and terms, as
 * HisabKitab converts an estimate. `form` is the order as orderToForm() gives it.
 */
export function invoiceFromOrder(form, order, date) {
  return {
    ...copyInvoice({ ...newInvoice(date, null), ...form, payments: [] }, date),
    title: '', sales_order_id: order.id, party_pan: panOf(form.party_gstin), place_of_supply: asText(form.billing?.state),
    lines: form.lines.map((line) => ({ ...line, key: newKey(), id: null, so_item_id: line.id, discount: '', discount_kind: 'amount' })),
  }
}

/** What the money received on the form adds up to. */
export const paidOnForm = (form) => form.payments.reduce((sum, row) => sum + cents(readNumber(row.amount, 2)), 0) / 100

/** { field: what is wrong }, as orderProblems() and with the invoice's own fields. */
export function invoiceProblems(form, numberProblem = '', { settledElsewhere = 0, locked = null } = {}) {
  const found = orderProblems(form, INVOICE, numberProblem)
  const add = (name, message) => { if (message && !found[name]) found[name] = message }
  if (!form.client_id) add('party', 'Choose the client.')
  if (locked && form.order_date && form.order_date <= locked) add('order_date', `The books are locked until ${formatDisplayDate(locked)}.`)
  if (form.party_pan.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(form.party_pan.trim())) add('party_pan', 'Check the PAN: 10 characters.')
  if (form.po_date && !(form.po_date >= '2000-01-01' && form.po_date <= '2100-12-31')) add('po_date', 'Enter the date.')
  for (const line of form.lines.filter((row) => !isEmptyLine(row))) {
    const off = readNumber(line.discount ?? '')
    if (off === null) continue
    const price = readNumber(line.unit_price) || 0
    const most = line.discount_kind === 'percent' ? 100 : line.discount_kind === 'total' ? price * (form.layout === 'account' ? 1 : readNumber(line.quantity) || 0) : price
    if (Number.isNaN(off)) add(`line:${line.key}:discount`, 'Enter the discount.')
    else if (off > most) add(`line:${line.key}:discount`, 'More than the price.')
  }
  for (const row of form.payments) {
    const at = (field, message) => add(`payment:${row.key}:${field}`, message)
    if (!row.ledger_id) at('ledger_id', 'Choose where it came in.')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(row.voucher_date)) at('voucher_date', 'Enter the date.')
    else if (locked && row.voucher_date <= locked) at('voucher_date', `The books are locked until ${formatDisplayDate(locked)}.`)
    if (!(readNumber(row.amount, 2) > 0)) at('amount', 'Enter the amount.')
  }
  if (!Object.keys(found).length && cents(paidOnForm(form)) + cents(settledElsewhere) > cents(formTotals(form).total)) {
    add('payments', settledElsewhere ? `Other receipts already settle ${formatRupees(settledElsewhere)}, so less can be received here.` : 'More is received than the invoice total.')
  }
  return found
}

/**
 * What save_invoice() takes. `number` holds the columns of useOrderNumber(), `requestId`
 * is for a new invoice. `payments` false: the receipts made on the form stay as they are.
 */
export function formToInvoice(form, { number, requestId, updatedAt, payments = true }) {
  const order = formToOrder({ ...form, valid_for: '', payment_receipt_amount: '' }, { key: INVOICE.key }, { number, requestId, updatedAt })
  const { order_number: typed, ...columns } = number
  const account = form.layout === 'account'
  return {
    p_invoice: {
      ...columns, invoice_number: typed ?? null, invoice_date: form.order_date || null, client_id: form.client_id,
      party_gstin: normalizeGstin(form.party_gstin) || null, party_pan: orNull(form.party_pan)?.toUpperCase() ?? null, contact_person: orNull(form.order_client_fullname),
      billing_address: addressOf(form.billing), shipping_address: addressOf(form.shipping), place_of_supply: orNull(form.place_of_supply),
      sales_order_id: form.sales_order_id, quote_id: form.quote_id ?? null, po_number: orNull(form.po_number), po_date: form.po_date || null, title: orNull(form.title),
      layout: form.layout, price_with_tax: form.price_with_tax, gst_type: form.gst_type, terms: orNull(form.terms), bank_ledger_id: form.bank_ledger_id,
      round_method: form.round_method, cess_typed: order.p_order.cess_typed, cess_amount: order.p_order.cess_amount, round_typed: order.p_order.round_typed, round_off: order.p_order.round_off,
      ...(requestId ? { request_id: requestId } : { updated_at: updatedAt }),
    },
    p_lines: form.lines.filter((line) => !isEmptyLine(line)).map((line, index) => {
      const sent = order.p_lines[index]
      const off = readNumber(line.discount ?? '')
      return {
        item_id: sent.item_id, ledger_id: account ? line.ledger_id : null, description: sent.description, hsn_code: sent.hsn_code, unit_id: sent.unit_id, quantity: sent.quantity,
        unit_price: sent.unit_price, gst_kind: sent.gst_kind, gst_rate: sent.gst_rate, cess_rate: sent.cess_rate,
        discount_kind: off ? (account ? 'total' : line.discount_kind || 'amount') : null, discount_value: off || null,
        sales_order_line_id: form.sales_order_id ? line.so_item_id ?? null : null,
        quote_line_id: form.quote_id ? line.quote_line_id ?? null : null,
      }
    }),
    p_charges: [
      ...order.p_charges.filter((row) => row.kind === 'charge'),
      ...form.adjustments.map((row) => ({ kind: 'adjustment', ledger_id: row.ledger_id, value: readSigned(row.value), is_percent: row.is_percent, base: row.base, shown: row.shown, in_assessable: Boolean(row.in_assessable) })),
    ],
    p_payments: payments ? form.payments.map((row) => ({
      id: row.id, ledger_id: row.ledger_id, voucher_date: row.voucher_date, amount: readNumber(row.amount, 2), payment_mode: orNull(row.payment_mode), reference_number: orNull(row.reference_number),
    })) : null,
  }
}

/* ── Paid or not ────────────────────────────────────────────────────────── */

export const PAYMENT_STATES = [{ value: 'paid', label: 'Paid' }, { value: 'unpaid', label: 'Unpaid' }, { value: 'partly', label: 'Partly paid' }, { value: 'cancelled', label: 'Cancelled' }]
export const PAYMENT_TONES = { paid: 'active', unpaid: 'danger', partly: 'pending', cancelled: 'inactive' }
export const paymentLabel = (state) => PAYMENT_STATES.find((item) => item.value === state).label
/** What is still owed: the total less what receipts settle. Nothing for a cancelled one. */
export const dueOf = (row) => (row.cancelled_at ? 0 : Math.max(0, cents(row.total) - cents(row.settled)) / 100)
export function paymentState(row) {
  if (row.cancelled_at) return 'cancelled'
  if (dueOf(row) === 0) return 'paid'
  return cents(row.settled) > 0 ? 'partly' : 'unpaid'
}

/* ── The list ───────────────────────────────────────────────────────────── */

const money = (name) => ({ money: true, value: (row) => (row[name] === null || row[name] === undefined ? null : Number(row[name])) })

/** The columns of the list: HisabKitab's, then what an order has as well. */
export function invoiceColumns() {
  const shared = Object.fromEntries(orderColumns({ ...INVOICE, number: 'Invoice number' }).map((column) => [column.key, column]))
  return [
    // The number first: it stays in view while the list scrolls sideways.
    { key: 'order_number', head: 'Invoice number', width: 150, standard: true, mono: true, value: (row) => asText(row.invoice_number), text: (row) => asText(row.invoice_number) },
    { key: 'company', head: 'Client', width: 220, standard: true, value: (row) => asText(row.party_name), text: (row) => asText(row.party_name) },
    { key: 'party_gstin', head: 'GSTIN', width: 160, mono: true, standard: true },
    { key: 'order_date', head: 'Date', width: 108, standard: true, value: (row) => day(row.invoice_date), text: (row) => (row.invoice_date ? formatDisplayDate(row.invoice_date) : '') },
    { key: 'title', head: 'Title', width: 150 },
    { key: 'po_number', head: 'PO number', width: 130 },
    { key: 'po_date', head: 'PO date', width: 108, value: (row) => day(row.po_date), text: (row) => (row.po_date ? formatDisplayDate(row.po_date) : '') },
    shared.billing, shared.shipping,
    { ...shared.sub_total, standard: true },
    { ...shared.cgst_total, standard: true }, { ...shared.sgst_total, standard: true }, { ...shared.igst_total, standard: true }, shared.utgst_total, shared.cess_amount,
    shared.tax_total, shared.adjustment_total, { ...shared.round_off, standard: true },
    { ...shared.total, head: 'Invoice amount', standard: true },
    { key: 'settled', head: 'Received', width: 128, total: true, ...money('settled') },
    { key: 'due', head: 'Due', width: 128, standard: true, total: true, money: true, value: (row) => dueOf(row) },
    { key: 'cancel_reason', head: 'Why cancelled', width: 200 },
    shared.created_at,
  ]
}

/** For the export: numbers stay numbers. */
export const invoiceWorkbook = (rows, columns, cell) => ({
  sheetName: 'Invoices',
  headers: [...columns.map((column) => column.head), 'Payment status'],
  rows: rows.map((row) => [...columns.map((column) => (column.money ? column.value(row) ?? '' : cell(column, row))), paymentLabel(paymentState(row))]),
})

/** An invoice with the names of an order, for the PDF that both share. */
export const invoiceAsOrder = (row) => ({ ...row, order_number: row.invoice_number, order_date: row.invoice_date, company: row.party_name, order_client_fullname: row.contact_person })

/* ── Receipts that settle invoices ──────────────────────────────────────── */

const readMoney = (text) => { const value = readNumber(text, 2); return Number.isFinite(value) ? value : 0 }

/**
 * The rows of the "Settle invoices" table: the open invoices of the client, with what this
 * receipt settled of them before. `open` is what open_invoices() returns.
 */
export function settleRows(open, saved = []) {
  return open.map((row) => {
    const had = saved.find((item) => item.invoice_id === row.id)
    const adjust = had?.adjust_amount ? Number(had.adjust_amount) : 0
    return {
      invoice_id: row.id, invoice_number: row.invoice_number, invoice_date: row.invoice_date, total: Number(row.total), due: Number(row.due),
      received: had ? plain(Math.round((Number(had.amount) - adjust) * 100) / 100) : '', adjust_ledger_id: had?.adjust_ledger_id ?? null, adjust: adjust ? plain(adjust) : '',
    }
  })
}

/** Received over the rows, and what of the receipt is left for no invoice. */
export function settleSums(rows, receiptAmount) {
  const received = rows.reduce((sum, row) => sum + cents(readMoney(row.received)), 0)
  return { received: received / 100, unsettled: (cents(readMoney(receiptAmount)) - received) / 100 }
}

/** The oldest invoices first, each up to what it owes, until the receipt is used up. */
export function autoSettle(rows, receiptAmount) {
  let left = cents(readMoney(receiptAmount))
  return rows.map((row) => {
    const take = Math.max(0, Math.min(left, cents(row.due) - cents(readMoney(row.adjust))))
    left -= take
    return { ...row, received: take ? plain(take / 100) : '' }
  })
}

/** { `settle:<invoice id>:<field>` or settle: what is wrong }. */
export function settleProblems(rows, receiptAmount) {
  const found = {}
  for (const row of rows) {
    const at = (field, message) => { found[`settle:${row.invoice_id}:${field}`] = message }
    const received = readNumber(row.received, 2)
    const adjust = readNumber(row.adjust, 2)
    if (Number.isNaN(received)) at('received', 'Enter an amount.')
    if (Number.isNaN(adjust)) at('adjust', 'Enter an amount.')
    if (adjust && !row.adjust_ledger_id) at('adjust_ledger_id', 'Choose the ledger.')
    if (cents(received) + cents(adjust) > cents(row.due)) at('received', `More than the ${formatRupees(row.due)} due.`)
  }
  if (settleSums(rows, receiptAmount).unsettled < 0) found.settle = 'More is settled than the receipt received.'
  return found
}

/**
 * What save_receipt() takes for a receipt that settles invoices: its lines, with what is
 * adjusted (TDS kept by the client, say) on the ledgers chosen, and the settlements.
 * `bank` and `party` are the ledgers of the two lines of the form.
 */
export function settledReceipt(rows, { bank, party, amount }) {
  const used = rows.filter((row) => readMoney(row.received) || readMoney(row.adjust))
  const adjusted = new Map()
  for (const row of used) if (readMoney(row.adjust)) adjusted.set(row.adjust_ledger_id, (adjusted.get(row.adjust_ledger_id) || 0) + cents(readMoney(row.adjust)))
  const extra = [...adjusted.values()].reduce((sum, value) => sum + value, 0)
  return {
    lines: [
      { ledger_id: bank, debit: cents(readMoney(amount)) / 100 },
      ...[...adjusted].map(([ledgerId, value]) => ({ ledger_id: ledgerId, debit: value / 100 })),
      { ledger_id: party, credit: (cents(readMoney(amount)) + extra) / 100 },
    ],
    settlements: used.map((row) => ({
      invoice_id: row.invoice_id, amount: (cents(readMoney(row.received)) + cents(readMoney(row.adjust))) / 100,
      adjust_ledger_id: readMoney(row.adjust) ? row.adjust_ledger_id : null, adjust_amount: readMoney(row.adjust) || null,
    })),
  }
}

/**
 * A saved receipt with what it adjusts taken out of its lines, so the receipt form shows
 * its two lines again: the bank's and the client's, for what came in.
 */
export function foldAdjustments(voucher, settlements) {
  const adjusted = new Map()
  for (const row of settlements) if (row.adjust_ledger_id) adjusted.set(row.adjust_ledger_id, (adjusted.get(row.adjust_ledger_id) || 0) + cents(row.adjust_amount))
  if (!voucher || !adjusted.size) return voucher
  const extra = [...adjusted.values()].reduce((sum, value) => sum + value, 0)
  const lines = []
  for (const line of voucher.voucher_lines) {
    const debit = cents(line.debit)
    const take = debit ? Math.min(debit, adjusted.get(line.ledger_id) || 0) : 0
    if (take) adjusted.set(line.ledger_id, adjusted.get(line.ledger_id) - take)
    if (debit && debit === take) continue
    lines.push(debit ? { ...line, debit: (debit - take) / 100 } : line)
  }
  const party = lines.find((line) => cents(line.credit) > 0)
  return { ...voucher, voucher_lines: lines.map((line) => (line === party ? { ...line, credit: (cents(line.credit) - extra) / 100 } : line)) }
}
