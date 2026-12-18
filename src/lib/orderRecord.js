// Rules for sales orders and purchase orders that need no browser and no database. The
// database checks and works everything out again (20261218120000_orders.sql).
import { ORDER_STATUS_OPTIONS, ORDER_TYPE_OPTIONS, PURCHASE_STATUS_OPTIONS } from './gst.js'
import { formatCount, formatDisplayDate, formatRupees } from './format.js'
import { gstStateCodeFromGstin, isGstinFormatValid, normalizeGstin } from './gstin.js'
import { gstChoice, readNumber } from './itemRecord.js'
import { orderTotals } from './orderTotals.js'
import { addressLine, addressProblems, asText } from './partyRecord.js'
import { financialYear, yearEnd, yearStart } from './voucherRecord.js'

export const SALES = {
  key: 'sales_order', module: 'sales_orders', path: '/sales-orders', one: 'sales order', many: 'sales orders', title: 'Sales orders',
  party: 'client', partyTable: 'clients', number: 'Order number', price: 'sale_price', withGst: 'sale_with_gst', nature: 'income', from: 'Bill to',
}
export const PURCHASE = {
  key: 'purchase_order', module: 'purchase_orders', path: '/purchase-orders', one: 'purchase order', many: 'purchase orders', title: 'Purchase orders',
  party: 'vendor', partyTable: 'vendors', number: 'PO number', price: 'purchase_price', withGst: 'purchase_with_gst', nature: 'expense', from: 'Purchase from',
}
export const isPurchase = (kind) => kind.key === PURCHASE.key

export const MAX_LINES = 200
export const MAX_CHARGES = 20
export const DESCRIPTION_MAX = 5000
export const TERMS_MAX = 5000
export const TITLE_MAX = 100

export const LAYOUTS = [{ value: 'item', label: 'Items' }, { value: 'account', label: 'Amounts only' }]
export const VALID_UNITS = [{ value: 'days', label: 'Days' }, { value: 'months', label: 'Months' }]
export const ROUND_METHODS = [
  { value: 'normal', label: 'To the nearest rupee' }, { value: 'down', label: 'Down to a rupee' }, { value: 'up', label: 'Up to a rupee' }, { value: 'none', label: 'No rounding' },
]
export const GST_TYPES = [
  { value: 'Intra-State', label: 'Same state (CGST + SGST)' }, { value: 'Inter-State', label: 'Another state (IGST)' }, { value: 'Union Territory', label: 'Union territory (CGST + UTGST)' },
]
export const BASES = [
  { value: 'taxable_and_gst', label: 'Taxable value + GST' }, { value: 'taxable', label: 'Taxable value' }, { value: 'gross', label: 'Gross value' },
]

/* ── GST split ──────────────────────────────────────────────────────────── */

// Without a legislature of their own, these charge UTGST where others charge SGST.
const UNION_TERRITORIES = new Set(['04', '25', '26', '31', '35', '38'])
// By name, for an address without a GSTIN.
const STATE_CODES = {
  'jammu and kashmir': '01', 'himachal pradesh': '02', punjab: '03', chandigarh: '04', uttarakhand: '05', haryana: '06', delhi: '07', rajasthan: '08',
  'uttar pradesh': '09', bihar: '10', sikkim: '11', 'arunachal pradesh': '12', nagaland: '13', manipur: '14', mizoram: '15', tripura: '16', meghalaya: '17',
  assam: '18', 'west bengal': '19', jharkhand: '20', odisha: '21', chhattisgarh: '22', 'madhya pradesh': '23', gujarat: '24', 'daman and diu': '26',
  'dadra and nagar haveli and daman and diu': '26', 'dadra and nagar haveli': '26', maharashtra: '27', karnataka: '29', goa: '30', lakshadweep: '31', kerala: '32',
  'tamil nadu': '33', puducherry: '34', 'andaman and nicobar islands': '35', telangana: '36', 'andhra pradesh': '37', ladakh: '38',
}
const stateCode = (state) => STATE_CODES[asText(state).trim().toLowerCase().replace(/&/g, 'and').replace(/\s+/g, ' ')] || ''

/**
 * How GST is split between our company and the party, or '' when a state is missing. The
 * state of the address decides; a GSTIN stands in for it. Abroad is another state.
 */
export function gstTypeFor(company, { gstin, address }) {
  const ours = asText(company?.state_code).padStart(2, '0').slice(-2).replace('00', '') || gstStateCodeFromGstin(company?.gstin || '') || stateCode(company?.state)
  if (!ours) return ''
  const country = asText(address?.country).trim()
  if (country && !/^india$/i.test(country)) return 'Inter-State'
  const theirs = stateCode(address?.state) || (isGstinFormatValid(gstin || '') ? gstStateCodeFromGstin(gstin) : '')
  if (!theirs) return ''
  if (theirs !== ours) return 'Inter-State'
  return UNION_TERRITORIES.has(ours) ? 'Union Territory' : 'Intra-State'
}

/* ── Record → form ──────────────────────────────────────────────────────── */

let keys = 0
const newKey = () => { keys += 1; return `new-${keys}` }
const plain = (value) => (value === null || value === undefined ? '' : String(Number(value)))
const day = (value) => asText(value).slice(0, 10)

/** Dikho's own fields of an order: kept, and out of the way under "More details". */
const OWN = ['order_client_fullname', 'order_type', 'brand_name', 'order_status', 'purchase_status', 'order_color', 'crm_reference_id', 'unique_id', 'invoice_courier', 'approved_by']
const OWN_DATES = ['campaign_start_date', 'campaign_end_date', 'invoice_date', 'approved_date', 'complete_date']
const LINE_OWN = ['type', 'short_name', 'label', 'reference_type', 'invoice_number', 'document_color', 'document_note', 'file_url', 'document_courier', 'courier_status']

export const blankOrderLine = (type = '') => ({
  key: newKey(), id: null, item_id: null, ledger_id: null, name: '', description: '', unit_id: null, hsn_code: '', quantity: '', unit_price: '', gst: '', cess_rate: '',
  so_item_id: null, ...Object.fromEntries(LINE_OWN.map((name) => [name, ''])), type, date: '', self_audit_completed: false,
})
export const blankCharge = (kind) => ({ key: newKey(), kind, ledger_id: null, name: '', value: '', is_percent: false, gst: '', base: 'taxable_and_gst', shown: true })

const PLACE = ['address_line1', 'address_line2', 'city', 'state', 'pincode', 'country']
export const addressOf = (row) => (row && PLACE.some((name) => name !== 'country' && asText(row[name]).trim())
  ? Object.fromEntries(PLACE.map((name) => [name, asText(row[name]).trim()])) : null)

const own = (row, names, read = asText) => Object.fromEntries(names.map((name) => [name, read(row[name])]))

/** A new order. `settings` is its row of order_settings, `lists` the first value of every list. */
export function newOrder(date, settings, lists = {}) {
  return {
    title: settings?.title || '', order_number: '', order_date: date, valid_for: '', valid_unit: 'days',
    company: '', client_id: null, vendor_id: null, vendor_address_id: null, party_gstin: '', billing: null, shipping: null,
    layout: 'item', price_with_tax: false, gst_type: 'Intra-State', lines: [blankOrderLine(lists.item_type)], charges: [], adjustments: [],
    cess: null, round_off: null, round_method: settings?.round_method || 'normal', terms: settings?.terms || '', bank_ledger_id: settings?.bank_ledger_id ?? null,
    sales_order_id: null, ...own({}, OWN), ...own({}, OWN_DATES),
    order_type: lists.order_type ?? ORDER_TYPE_OPTIONS[0], order_status: lists.order_status ?? ORDER_STATUS_OPTIONS[0], purchase_status: lists.purchase_status ?? PURCHASE_STATUS_OPTIONS[0],
    payment_receipt_amount: '', multi_purpose_so: false,
  }
}

/** The GST rate an old line was saved with, from its two amounts; '' when they give none that is usual. */
function oldRate({ is_taxable: taxable, taxable_amount: amount, tax_amount: tax }) {
  if (taxable === false || !Number(tax)) return taxable === false ? 'na' : '0'
  const rate = Number(amount) > 0 ? (Number(tax) / Number(amount)) * 100 : NaN
  const usual = [0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 13.8, 18, 28, 40].find((value) => Math.abs(value - rate) < 0.02)
  // Rounded to the paisa, so a rate nobody uses still comes back.
  return Number.isFinite(rate) ? String(usual ?? Math.round(rate * 100) / 100) : ''
}

function lineToForm(row, isOld) {
  return {
    ...blankOrderLine(), key: `saved-${row.id}`, id: row.id, item_id: row.item_id ?? null, ledger_id: row.ledger_id ?? null, name: asText(row.name), description: asText(row.description),
    unit_id: row.unit_id ?? null, hsn_code: asText(row.hsn_code), quantity: isOld ? '1' : plain(row.quantity), unit_price: isOld ? plain(row.taxable_amount) || '0' : plain(row.unit_price),
    gst: isOld ? oldRate(row) : gstChoice({ gst_type: row.gst_kind, gst_rate: row.gst_rate }), cess_rate: plain(row.cess_rate), so_item_id: row.so_item_id ?? null,
    ...own(row, LINE_OWN), date: day(row.date), self_audit_completed: Boolean(row.self_audit_completed),
  }
}
const chargeToForm = (row) => ({
  key: `saved-${row.id}`, kind: row.kind, ledger_id: row.ledger_id, name: row.name, value: plain(row.value), is_percent: row.is_percent,
  gst: row.gst_rate === null ? '' : String(Number(row.gst_rate)), base: row.base || 'taxable_and_gst', shown: row.shown,
})

/**
 * An order as get_order() returns it. One from before this form has no `layout`: each of
 * its lines was one amount, so it becomes a quantity of 1 at that price.
 */
export function orderToForm(row) {
  const isOld = !row.layout
  const of = (kind) => row.charges.filter((charge) => charge.kind === kind).map(chargeToForm)
  return {
    title: asText(row.title), order_number: asText(row.order_number), order_date: day(row.order_date), valid_for: plain(row.valid_for), valid_unit: row.valid_unit || 'days',
    company: asText(row.company), client_id: row.client_id ?? null, vendor_id: null, vendor_address_id: row.vendor_address_id ?? null, party_gstin: asText(row.party_gstin),
    billing: row.billing_address, shipping: row.shipping_address, layout: row.layout || 'item', price_with_tax: Boolean(row.price_with_tax),
    gst_type: row.gst_type || row.lines.find((line) => line.gst_type)?.gst_type || 'Intra-State',
    lines: row.lines.map((line) => lineToForm(line, isOld)), charges: of('charge'), adjustments: of('adjustment'),
    cess: row.cess_typed ? plain(row.cess_amount) : null, round_off: row.round_typed ? plain(row.round_off) : null,
    round_method: isOld ? 'none' : row.round_method, terms: asText(row.terms), bank_ledger_id: row.bank_ledger_id ?? null,
    sales_order_id: row.lines.find((line) => line.purchase_order_id && line.sales_order_id)?.sales_order_id ?? null,
    ...own(row, OWN), ...own(row, OWN_DATES, day), payment_receipt_amount: plain(row.payment_receipt_amount), multi_purpose_so: Boolean(row.multi_purpose_so),
  }
}

/** A new order with the contents of another: without its number, its dates and what happened to it. */
export function copyOrder(form, date, lists = {}) {
  const fresh = newOrder(date, null, lists)
  return {
    ...form, order_number: '', order_date: date, invoice_date: '', approved_by: '', approved_date: '', complete_date: '', payment_receipt_amount: '', unique_id: '', crm_reference_id: '',
    order_status: fresh.order_status, purchase_status: fresh.purchase_status, invoice_courier: '',
    lines: form.lines.map((line) => ({ ...line, key: newKey(), id: null, so_item_id: null, invoice_number: '', date: '', self_audit_completed: false, document_courier: '', courier_status: '' })),
    charges: form.charges.map((row) => ({ ...row, key: newKey() })), adjustments: form.adjustments.map((row) => ({ ...row, key: newKey() })), sales_order_id: null,
  }
}

/* ── Filling in ─────────────────────────────────────────────────────────── */

/** What choosing an item puts in a line, as in HisabKitab: unit, code, one piece, price and rate. */
export function pickItem(line, item, kind, withTax) {
  const price = item.item_prices?.find((row) => !row.second_unit)
  const amount = price?.[kind.price]
  const rate = item.gst_type === 'taxable' ? Number(item.gst_rate) : 0
  let unitPrice = amount === null || amount === undefined ? '' : Number(amount)
  // The item's price has tax in it and the order's has not, or the other way round.
  if (unitPrice !== '' && rate && Boolean(price[kind.withGst]) !== withTax) unitPrice = Math.round((withTax ? unitPrice * (1 + rate / 100) : unitPrice / (1 + rate / 100)) * 100) / 100
  return {
    ...line, item_id: item.id, name: item.name, unit_id: item.unit_id ?? null, hsn_code: asText(item.hsn_code), quantity: line.quantity || '1',
    unit_price: String(unitPrice), gst: gstChoice(item), cess_rate: plain(item.cess_rate),
  }
}

/** Nothing was entered in it: such a line is left out, as in HisabKitab. */
export const isEmptyLine = (line) => !line.id && !line.item_id && !line.ledger_id && !line.name && !line.unit_price.trim() && !line.description.trim()
/** The lines, with an empty one at the end to go on in. */
export const withEmptyLine = (lines, type) => (lines.length && isEmptyLine(lines[lines.length - 1]) || lines.length >= MAX_LINES ? lines : [...lines, blankOrderLine(type)])

/** Another layout starts again with empty lines; charges and what is added or taken off stay. */
export const changeLayout = (form, layout, type) => (form.layout === layout ? form : { ...form, layout, lines: [blankOrderLine(type)] })

/** The addresses a party has, the one in use first: [{ id, label, address, gstin }]. */
export function partyAddresses(row, kind) {
  if (!row) return []
  const named = (name, place) => [asText(name).trim(), place && addressLine(place)].filter(Boolean).join(': ')
  if (isPurchase(kind)) {
    return [...(row.vendor_addresses || [])].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.id - b.id).map((item, index) => {
      const address = addressOf({ ...item, address_line1: asText(item.address).replace(/\s*[\r\n]+\s*/g, ', '), pincode: item.zipcode })
      return { id: item.id, label: named(item.address_name, address) || `Address ${index + 1}`, address, gstin: item.gstin || row.gstin }
    })
  }
  const main = addressOf(row)
  return [
    ...(main ? [{ id: 'main', label: named('', main), address: main, gstin: row.gstin }] : []),
    ...(row.client_addresses || []).map((item) => ({ id: item.id, label: named(item.address_name, addressOf(item)), address: addressOf(item), gstin: item.gstin || row.gstin, shipsHere: item.is_default })).filter((item) => item.address),
  ]
}

/** What choosing a client or vendor puts in the form. `company` is our own. */
export function pickParty(form, row, kind, company) {
  const addresses = partyAddresses(row, kind)
  const main = isPurchase(kind) ? addresses[0] : addresses.find((item) => item.id === 'main')
  const billing = main?.address || null
  const gstin = asText(main?.gstin || row.gstin)
  return {
    ...form, company: asText(row.company_name), billing, party_gstin: gstin, order_client_fullname: isPurchase(kind) ? asText(row.company_name) : asText(row.contact_person),
    ...(isPurchase(kind) ? { vendor_id: row.id, vendor_address_id: addresses[0]?.id ?? null } : { client_id: row.id, shipping: addresses.find((item) => item.shipsHere)?.address || null }),
    gst_type: gstTypeFor(company, { gstin, address: billing }) || form.gst_type,
  }
}

/* ── Amounts ────────────────────────────────────────────────────────────── */

const isRate = (choice) => choice !== '' && Number.isFinite(Number(choice))
const rateOf = (choice) => (isRate(choice) ? Number(choice) : null)
/** A number that may be less than zero, as readNumber() reads it. */
export function readSigned(text, decimals = 4) {
  const trimmed = asText(text).trim()
  const value = readNumber(trimmed.replace(/^[-−+]\s*/, ''), decimals)
  return value && /^[-−]/.test(trimmed) ? -value : value
}
const usable = (value) => (Number.isFinite(value) ? value : 0)

/** What the form adds up to, with `lines` in the order of form.lines. */
export function formTotals(form) {
  return orderTotals({
    lines: form.lines.map((line) => ({
      quantity: form.layout === 'account' ? null : usable(readNumber(line.quantity)), unit_price: usable(readNumber(line.unit_price)), gst_rate: rateOf(line.gst), cess_rate: usable(readNumber(line.cess_rate, 2)),
      // Only an invoice or quote line has a discount; amounts only take it off the line. A
      // line whose kind was never chosen has the ₹ its select shows.
      discount_kind: form.layout === 'account' ? 'total' : line.discount_kind || 'amount', discount_value: usable(readNumber(line.discount ?? '')),
    })),
    charges: form.charges.map((row) => ({ value: usable(readNumber(row.value)), is_percent: row.is_percent, gst_rate: rateOf(row.gst) })),
    adjustments: form.adjustments.map((row) => ({ value: usable(readSigned(row.value)), is_percent: row.is_percent, base: row.base })),
    withTax: form.price_with_tax, gstType: form.gst_type,
    cess: form.cess === null ? null : usable(readNumber(form.cess, 2)), roundMethod: form.round_method, roundOff: form.round_off === null ? null : usable(readSigned(form.round_off, 2)),
  })
}
/**
 * The form with `changes`. A cess or rounding someone typed was for the amounts before:
 * when those change it is worked out again, as in HisabKitab.
 */
export function amendOrder(form, changes) {
  const next = { ...form, ...changes }
  if (next.cess === null && next.round_off === null) return next
  const amounts = (of) => { const { sub_total: sub, tax_total: tax, adjustment_total: added } = formTotals({ ...of, cess: null, round_off: null }); return `${sub} ${tax} ${added}` }
  if (amounts(form) !== amounts(next)) return { ...next, cess: 'cess' in changes ? next.cess : null, round_off: 'round_off' in changes ? next.round_off : null }
  return next.cess !== form.cess && !('round_off' in changes) ? { ...next, round_off: null } : next
}
/** How many pieces, over all lines. */
export const totalQuantity = (form) => Math.round(form.lines.reduce((sum, line) => sum + usable(readNumber(line.quantity)), 0) * 10000) / 10000

/** Sold and bought for, over the lines of a purchase order that belong to a line of the sales order. */
export function marginOf(form, totals, soLines) {
  const linked = form.lines.map((line, index) => ({ line: soLines.find((row) => row.id === line.so_item_id), cost: totals.lines[index].taxable_amount })).filter((row) => row.line)
  if (!linked.length) return null
  // Two purchases for one line: it was sold once.
  const sold = [...new Set(linked.map((row) => row.line))].reduce((sum, line) => sum + Number(line.taxable_amount), 0)
  const bought = linked.reduce((sum, row) => sum + row.cost, 0)
  return { sold, bought, margin: Math.round((sold - bought) * 100) / 100 }
}

/* ── Checking and saving ────────────────────────────────────────────────── */

/** { field: what is wrong }, with `line:<key>:<field>` and `charge:<key>:<field>`. */
export function orderProblems(form, kind, numberProblem = '') {
  const found = {}
  const add = (name, message) => { if (message && !found[name]) found[name] = message }
  const date = /^\d{4}-\d{2}-\d{2}$/.test(form.order_date) && form.order_date >= '2000-01-01' && form.order_date <= '2100-12-31'
  if (!date) add('order_date', 'Enter the date.')
  add('order_number', numberProblem)
  if (isPurchase(kind)) {
    if (!form.vendor_id && !form.vendor_address_id) add('party', 'Choose the vendor.')
    else if (!form.vendor_address_id) add('vendor_address_id', 'Choose the address.')
  } else if (!form.client_id && !form.company) add('party', 'Choose the client.')
  if (form.valid_for.trim() && !(readNumber(form.valid_for, 0) >= 1 && readNumber(form.valid_for, 0) <= 999)) add('valid_for', 'Enter 1 to 999, or leave it empty.')
  if (form.party_gstin.trim() && !isGstinFormatValid(form.party_gstin)) add('party_gstin', 'Check the GSTIN: 15 characters.')
  if (form.campaign_start_date && form.campaign_end_date && form.campaign_end_date < form.campaign_start_date) add('campaign_end_date', 'The campaign ends before it starts.')
  if (Number.isNaN(readNumber(form.payment_receipt_amount, 2))) add('payment_receipt_amount', 'Enter an amount.')

  const lines = form.lines.filter((line) => !isEmptyLine(line))
  if (!lines.length) add(`line:${form.lines[0]?.key}:what`, form.layout === 'account' ? 'Choose a ledger.' : 'Choose an item.')
  for (const line of lines) {
    const at = (field, message) => add(`line:${line.key}:${field}`, message)
    if (form.layout === 'account') {
      if (!line.ledger_id) at('what', 'Choose a ledger.')
    } else {
      if (!line.item_id && !(line.id && line.name.trim())) at('what', 'Choose an item.')
      if (!(readNumber(line.quantity) > 0 && readNumber(line.quantity) < 1e9)) at('quantity', 'Enter the quantity.')
    }
    const price = readNumber(line.unit_price)
    if (price === null || Number.isNaN(price)) at('unit_price', form.layout === 'account' ? 'Enter the amount.' : 'Enter the price.')
    if (line.hsn_code.trim() && !/^\d{1,8}$/.test(line.hsn_code.trim())) at('hsn_code', 'Up to 8 digits.')
    const cess = readNumber(line.cess_rate, 2)
    if (Number.isNaN(cess) || cess > 1000) at('cess_rate', 'Enter a percentage.')
  }
  for (const row of form.charges) {
    if (!row.ledger_id) add(`charge:${row.key}:ledger_id`, 'Choose a ledger.')
    const value = readNumber(row.value)
    if (value === null || Number.isNaN(value)) add(`charge:${row.key}:value`, 'Enter the amount.')
  }
  for (const row of form.adjustments) {
    if (!row.ledger_id) add(`charge:${row.key}:ledger_id`, 'Choose a ledger.')
    const value = readSigned(row.value)
    if (value === null || Number.isNaN(value)) add(`charge:${row.key}:value`, 'Enter the amount.')
  }
  if (form.cess !== null && !(readNumber(form.cess, 2) >= 0)) add('cess', 'Enter an amount.')
  if (form.round_off !== null && !(Math.abs(readSigned(form.round_off, 2)) <= 100)) add('round_off', 'At most 100.')
  if (!Object.keys(found).length && formTotals(form).total < 0) add('total', 'The total cannot be less than zero.')
  return found
}

/** An address of an order: anything goes but a PIN code that cannot be one. */
export function orderAddressProblems(address) {
  const { pincode, address_line1: line } = addressProblems({ ...address, gstin: '', contact: '', email: '' })
  return { ...(pincode && { pincode }), ...(line && { address_line1: line }) }
}

const orNull = (text) => asText(text).trim() || null

/** What save_order() takes. `number` holds the columns of useOrderNumber(), `requestId` is for a new order. */
export function formToOrder(form, kind, { number, requestId, updatedAt, createdBy }) {
  const account = form.layout === 'account'
  return {
    p_document: kind.key,
    p_order: {
      layout: form.layout, title: orNull(form.title), order_date: form.order_date || null, ...number,
      client_id: isPurchase(kind) ? null : form.client_id, vendor_address_id: isPurchase(kind) ? form.vendor_address_id : null, ...(isPurchase(kind) && { sales_order_id: form.sales_order_id }),
      valid_for: readNumber(form.valid_for, 0), valid_unit: form.valid_for.trim() ? form.valid_unit : null,
      party_gstin: normalizeGstin(form.party_gstin) || null, billing_address: addressOf(form.billing), shipping_address: addressOf(form.shipping),
      price_with_tax: form.price_with_tax, gst_type: form.gst_type, round_method: form.round_method,
      cess_typed: form.cess !== null, cess_amount: form.cess === null ? null : readNumber(form.cess, 2) ?? 0,
      round_typed: form.round_off !== null, round_off: form.round_off === null ? null : readSigned(form.round_off, 2) ?? 0,
      terms: orNull(form.terms), bank_ledger_id: form.bank_ledger_id,
      ...own(form, OWN, orNull), ...own(form, OWN_DATES, orNull), payment_receipt_amount: readNumber(form.payment_receipt_amount, 2), multi_purpose_so: form.multi_purpose_so,
      ...(requestId ? { request_id: requestId, created_by: createdBy } : { updated_at: updatedAt }),
    },
    p_lines: form.lines.filter((line) => !isEmptyLine(line)).map((line) => ({
      id: line.id, item_id: account ? null : line.item_id, ledger_id: account ? line.ledger_id : null, name: orNull(line.name), description: orNull(line.description), hsn_code: orNull(line.hsn_code),
      unit_id: account ? null : line.unit_id, quantity: account ? null : readNumber(line.quantity), unit_price: readNumber(line.unit_price),
      gst_kind: isRate(line.gst) ? 'taxable' : line.gst || 'na', gst_rate: rateOf(line.gst), cess_rate: readNumber(line.cess_rate, 2) || null,
      so_item_id: isPurchase(kind) && form.sales_order_id ? line.so_item_id : null, ...own(line, LINE_OWN, orNull), date: line.date || null, self_audit_completed: line.self_audit_completed,
    })),
    p_charges: [
      ...form.charges.map((row) => ({ kind: 'charge', ledger_id: row.ledger_id, value: readNumber(row.value), is_percent: row.is_percent, gst_rate: rateOf(row.gst), shown: true })),
      ...form.adjustments.map((row) => ({ kind: 'adjustment', ledger_id: row.ledger_id, value: readSigned(row.value), is_percent: row.is_percent, base: row.base, shown: row.shown })),
    ],
  }
}

/* ── The list ───────────────────────────────────────────────────────────── */

export const STATES = [{ value: 'open', label: 'Open' }, { value: 'expired', label: 'Expired' }, { value: 'closed', label: 'Closed' }, { value: 'cancelled', label: 'Cancelled' }]
export const STATE_TONES = { open: 'pending', expired: 'inactive', closed: 'active', cancelled: 'danger' }
export const stateLabel = (state) => STATES.find((item) => item.value === state).label
export const orderState = (row, today) => (row.cancelled_at ? 'cancelled' : row.closed_at ? 'closed' : row.valid_until && day(row.valid_until) < today ? 'expired' : 'open')

const money = (name) => ({ money: true, value: (row) => (row[name] === null || row[name] === undefined ? null : Number(row[name])) })
const date = (name) => ({ value: (row) => day(row[name]), text: (row) => (row[name] ? formatDisplayDate(row[name]) : '') })
const validity = (row) => (row.valid_for ? `${formatCount(row.valid_for)} ${row.valid_for === 1 ? row.valid_unit.slice(0, -1) : row.valid_unit}` : '')

/** Every column the list can show. `standard`: shown until someone chooses; `total`: added up above the rows. */
export const orderColumns = (kind) => [
  { key: 'order_number', head: kind.number, width: 150, standard: true, mono: true },
  { key: 'company', head: isPurchase(kind) ? 'Vendor' : 'Client', width: 220, standard: true },
  { key: 'order_date', head: 'Date', width: 108, standard: true, ...date('order_date') },
  { key: 'title', head: 'Title', width: 150 },
  { key: 'party_gstin', head: 'GSTIN', width: 160, mono: true },
  { key: 'validity', head: 'Valid for', width: 104, value: (row) => day(row.valid_until), text: validity },
  { key: 'billing', head: 'Billing address', width: 240, text: (row) => (row.billing_address ? addressLine(row.billing_address) : '') },
  ...(isPurchase(kind) ? [] : [{ key: 'shipping', head: 'Delivery address', width: 240, text: (row) => (row.shipping_address ? addressLine(row.shipping_address) : '') }]),
  { key: 'order_status', head: 'Stage', width: 136 },
  ...(isPurchase(kind) ? [] : [{ key: 'purchase_status', head: 'Purchase status', width: 136 }]),
  { key: 'order_type', head: 'Type', width: 80 },
  { key: 'brand_name', head: 'Brand', width: 140 },
  { key: 'campaign_start_date', head: 'Campaign start', width: 128, ...date('campaign_start_date') },
  { key: 'campaign_end_date', head: 'Campaign end', width: 128, ...date('campaign_end_date') },
  { key: 'crm_reference_id', head: 'CRM reference', width: 150, mono: true },
  { key: 'sub_total', head: 'Taxable value', width: 128, standard: true, total: true, ...money('sub_total') },
  { key: 'cgst_total', head: 'CGST', width: 116, total: true, ...money('cgst_total') },
  { key: 'sgst_total', head: 'SGST', width: 116, total: true, ...money('sgst_total') },
  { key: 'igst_total', head: 'IGST', width: 116, total: true, ...money('igst_total') },
  { key: 'utgst_total', head: 'UTGST', width: 116, total: true, ...money('utgst_total') },
  { key: 'cess_amount', head: 'Cess', width: 100, total: true, ...money('cess_amount') },
  { key: 'tax_total', head: 'Tax', width: 116, standard: true, total: true, ...money('tax_total') },
  { key: 'adjustment_total', head: 'Add / less', width: 116, total: true, ...money('adjustment_total') },
  { key: 'round_off', head: 'Round off', width: 100, total: true, ...money('round_off') },
  { key: 'total', head: 'Total', width: 128, standard: true, total: true, ...money('total') },
  { key: 'created_by', head: 'Added by', width: 150 },
  { key: 'created_at', head: 'Added on', width: 112, ...date('created_at') },
]

export const orderCell = (column, row) => (column.text ? column.text(row) : column.money ? (column.value(row) === null ? '' : formatRupees(column.value(row))) : asText(row[column.key]))

/** The dates a period covers: [from, to], either '' for no end. */
export function periodDates(period, today, custom = {}) {
  const year = financialYear(today)
  if (period === 'year') return [yearStart(year), yearEnd(year)]
  if (period === 'last_year') return [yearStart(year - 1), yearEnd(year - 1)]
  if (period === 'month') return [`${today.slice(0, 8)}01`, new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)), 0)).toISOString().slice(0, 10)]
  if (period === 'custom') return [custom.from || '', custom.to || '']
  return ['', '']
}
export const PERIODS = [
  { value: 'year', label: 'This financial year' }, { value: 'last_year', label: 'Last financial year' }, { value: 'month', label: 'This month' }, { value: 'all', label: 'All dates' }, { value: 'custom', label: 'Choose dates' },
]

const tidy = (text) => asText(text).trim().replace(/\s+/g, ' ').toLowerCase()
// 1500 finds ₹1,500.00.
const loose = (text) => tidy(text).replace(/[,₹]/g, '')
const SEARCHED = ['order_number', 'company', 'party_gstin', 'crm_reference_id', 'brand_name', 'title', 'total']

/** `filters` is { search, state, stage, columns }. */
export function narrowOrders(rows, filters, columns, today) {
  const search = loose(filters.search)
  const searched = columns.filter((column) => SEARCHED.includes(column.key))
  const typed = Object.entries(filters.columns).map(([key, text]) => [columns.find((column) => column.key === key), loose(text)]).filter(([column, text]) => column && text)
  return rows.filter((row) => (!search || searched.some((column) => loose(orderCell(column, row)).includes(search)))
    && typed.every(([column, text]) => loose(orderCell(column, row)).includes(text))
    && (!filters.state || orderState(row, today) === filters.state)
    && (!filters.stage || row.order_status === filters.stage))
}

/** `sort` is { column, ascending }, or null for the newest first. What is empty comes last. */
export function sortOrders(rows, sort, columns, today) {
  const newest = (a, b) => day(b.order_date).localeCompare(day(a.order_date)) || b.id - a.id
  if (!sort) return [...rows].sort(newest)
  const column = columns.find((item) => item.key === sort.column)
  const read = (row) => (sort.column === 'state' ? STATES.findIndex((item) => item.value === orderState(row, today)) : column.value ? column.value(row) : orderCell(column, row))
  const isEmpty = (value) => value === null || value === ''
  return [...rows].sort((a, b) => {
    const [left, right] = [read(a), read(b)]
    if (isEmpty(left) !== isEmpty(right)) return isEmpty(left) ? 1 : -1
    const order = typeof left === 'string' ? left.localeCompare(String(right), 'en', { sensitivity: 'base', numeric: true }) : left - right
    return (sort.ascending ? order : -order) || newest(a, b)
  })
}

/** What the rows add up to. A cancelled order counts for nothing. */
export const orderSums = (rows, columns) => {
  const counted = rows.filter((row) => !row.cancelled_at)
  return Object.fromEntries(columns.filter((column) => column.total).map((column) => [column.key, counted.reduce((sum, row) => sum + Math.round((column.value(row) || 0) * 100), 0) / 100]))
}

/** For the export: numbers stay numbers. */
export const orderWorkbook = (rows, kind, columns, today) => ({
  sheetName: kind.title,
  headers: [...columns.map((column) => column.head), 'Status'],
  rows: rows.map((row) => [...columns.map((column) => (column.money ? column.value(row) ?? '' : orderCell(column, row))), stateLabel(orderState(row, today))]),
})
