// The rules of the order form: what choosing fills in, what is checked, what a save sends.
// The amounts themselves are tested in order-totals.test.js.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  amendOrder, blankOrderLine, copyOrder, formTotals, formToOrder, gstTypeFor, isEmptyLine, marginOf, newOrder, orderProblems, orderState, orderToForm,
  partyAddresses, periodDates, pickItem, pickParty, PURCHASE, SALES, withEmptyLine,
} from '../src/lib/orderRecord.js'

const GUJARAT = { state: 'Gujarat', gstin: '24ABCDE1234F1Z5' }
const item = (changes = {}) => ({
  id: 7, name: 'Hoarding', unit_id: 3, hsn_code: '998361', gst_type: 'taxable', gst_rate: 18, cess_rate: null,
  item_prices: [{ second_unit: false, sale_price: 1180, sale_with_gst: true, purchase_price: 900, purchase_with_gst: false }], ...changes,
})
const filled = (changes = {}) => ({ ...newOrder('2026-12-18', null), client_id: 1, company: 'A', order_number: 'SO-1', ...changes })
const line = (changes) => ({ ...blankOrderLine(), item_id: 7, name: 'Hoarding', quantity: '1', unit_price: '1000', gst: '18', ...changes })

test('the GST split follows the state of the address, or of the GSTIN without one', () => {
  assert.equal(gstTypeFor(GUJARAT, { address: { state: 'Gujarat', country: 'India' } }), 'Intra-State')
  assert.equal(gstTypeFor(GUJARAT, { address: { state: 'Karnataka', country: 'India' } }), 'Inter-State')
  assert.equal(gstTypeFor(GUJARAT, { gstin: '29AAACA4132F1Z5', address: null }), 'Inter-State')
  assert.equal(gstTypeFor(GUJARAT, { address: { city: 'Dubai', country: 'United Arab Emirates' } }), 'Inter-State')
  assert.equal(gstTypeFor({ state: 'Chandigarh' }, { address: { state: 'Chandigarh', country: 'India' } }), 'Union Territory')
  // Nothing to go by: the form keeps what it had.
  assert.equal(gstTypeFor(GUJARAT, { address: null }), '')
  assert.equal(gstTypeFor({}, { address: { state: 'Gujarat' } }), '')
})

test('choosing an item fills its unit, code, one piece, its price and rate', () => {
  const sold = pickItem(blankOrderLine(), item(), SALES, true)
  assert.deepEqual([sold.item_id, sold.unit_id, sold.hsn_code, sold.quantity, sold.unit_price, sold.gst], [7, 3, '998361', '1', '1180', '18'])
  // The item's price has GST in it and the order's prices have not.
  assert.equal(pickItem(blankOrderLine(), item(), SALES, false).unit_price, '1000')
  assert.equal(pickItem(blankOrderLine(), item(), PURCHASE, true).unit_price, '1062')
  // A quantity already typed stays; an item without a price leaves it empty.
  assert.equal(pickItem({ ...blankOrderLine(), quantity: '4' }, item(), SALES, true).quantity, '4')
  assert.equal(pickItem(blankOrderLine(), item({ item_prices: [] }), SALES, false).unit_price, '')
  assert.equal(pickItem(blankOrderLine(), item({ gst_type: 'exempt', gst_rate: null }), SALES, false).gst, 'exempt')
})

test('there is always one empty line to go on in, and empty lines are not sent', () => {
  const lines = withEmptyLine([line()])
  assert.equal(lines.length, 2)
  assert.ok(isEmptyLine(lines[1]))
  assert.equal(withEmptyLine(lines).length, 2)
  const sent = formToOrder(filled({ lines }), SALES, { number: { order_number: 'SO-1' }, requestId: 'r1', updatedAt: null, createdBy: null })
  assert.equal(sent.p_lines.length, 1)
  assert.equal(sent.p_order.request_id, 'r1')
  assert.equal(sent.p_order.client_id, 1)
  assert.equal(sent.p_order.vendor_address_id, null)
})

test('an amounts-only order sends ledgers and amounts, without items or quantities', () => {
  const form = filled({ layout: 'account', lines: [{ ...blankOrderLine(), ledger_id: 5, name: 'Sale', unit_price: '500', gst: '5', quantity: '3', item_id: 9 }] })
  const [sent] = formToOrder(form, SALES, { number: {}, requestId: null, updatedAt: 'u1' }).p_lines
  assert.deepEqual([sent.ledger_id, sent.item_id, sent.quantity, sent.unit_id, sent.unit_price, sent.gst_kind, sent.gst_rate], [5, null, null, null, 500, 'taxable', 5])
  assert.equal(formTotals(form).total, 525)
})

test('a purchase order sends the vendor address and its sales order, and only linked lines count for the margin', () => {
  const form = { ...filled({ client_id: null, vendor_id: 2, vendor_address_id: 30, sales_order_id: 40 }), lines: [line({ so_item_id: 90 }), line({ unit_price: '200' })] }
  const sent = formToOrder(form, PURCHASE, { number: {}, requestId: 'r', updatedAt: null })
  assert.deepEqual([sent.p_document, sent.p_order.vendor_address_id, sent.p_order.sales_order_id, sent.p_order.client_id], ['purchase_order', 30, 40, null])
  assert.deepEqual(sent.p_lines.map((row) => row.so_item_id), [90, null])
  assert.deepEqual(marginOf(form, formTotals(form), [{ id: 90, taxable_amount: '1500' }]), { sold: 1500, bought: 1000, margin: 500 })
  assert.equal(marginOf(form, formTotals(form), []), null)
})

test('what is checked before saving', () => {
  const keys = (form, kind = SALES, number = '') => Object.keys(orderProblems(form, kind, number)).map((key) => key.replace(/^(line|charge):[^:]+:/, '$1:'))
  assert.deepEqual(keys(filled({ lines: [line()] })), [])
  assert.deepEqual(keys(filled({ lines: [line()] }), SALES, 'Enter the number.'), ['order_number'])
  assert.deepEqual(keys(filled({ client_id: null, company: '', lines: [line()] })), ['party'])
  assert.deepEqual(keys(filled({ lines: [blankOrderLine()] })), ['line:what'])
  assert.deepEqual(keys(filled({ lines: [line({ item_id: null, name: '' , unit_price: '5' })] })), ['line:what'])
  assert.deepEqual(keys(filled({ lines: [line({ quantity: '0', unit_price: 'abc', hsn_code: '12AB' })] })), ['line:quantity', 'line:unit_price', 'line:hsn_code'])
  assert.deepEqual(keys(filled({ valid_for: '1000', party_gstin: 'NOTAGSTIN', lines: [line()] })), ['valid_for', 'party_gstin'])
  assert.deepEqual(keys(filled({ charges: [{ key: 'c', kind: 'charge', ledger_id: null, value: '', is_percent: false, gst: '' }], lines: [line()] })), ['charge:ledger_id', 'charge:value'])
  assert.deepEqual(keys({ ...filled({ client_id: null, lines: [line()] }), vendor_id: 2 }, PURCHASE), ['vendor_address_id'])
  // An old line without an item may stay as it is; a new one may not.
  assert.deepEqual(keys(filled({ lines: [line({ id: 3, item_id: null })] })), [])
})

test('a typed cess or round-off is worked out again once the amounts change, as in HisabKitab', () => {
  const form = filled({ lines: [line()] })
  const typed = amendOrder(amendOrder(form, { cess: '10' }), { round_off: '0.4' })
  assert.deepEqual([typed.cess, typed.round_off], ['10', '0.4'])
  // Typing another cess drops a typed round-off, which was for the cess before.
  assert.deepEqual([amendOrder(typed, { cess: '12' }).cess, amendOrder(typed, { cess: '12' }).round_off], ['12', null])
  // What has nothing to do with the amounts keeps both.
  assert.deepEqual([amendOrder(typed, { terms: 'x' }).cess, amendOrder(typed, { terms: 'x' }).round_off], ['10', '0.4'])
  const changed = amendOrder(typed, { lines: [line({ unit_price: '2000' })] })
  assert.deepEqual([changed.cess, changed.round_off], [null, null])
})

test('choosing a party fills its name, GSTIN, address and the GST split', () => {
  const client = { id: 1, company_name: 'Aarav Retail', contact_person: 'Aarav', gstin: '29AAACA4132F1Z5', address_line1: '44 MG Road', city: 'Bengaluru', state: 'Karnataka', country: 'India',
    client_addresses: [{ id: 8, kind: 'shipping', address_line1: '1 Dock Road', city: 'Mysuru', state: 'Karnataka', country: 'India', is_default: true }] }
  const form = pickParty(filled({ client_id: null, company: '' }), client, SALES, GUJARAT)
  assert.deepEqual([form.client_id, form.company, form.party_gstin, form.order_client_fullname, form.gst_type], [1, 'Aarav Retail', '29AAACA4132F1Z5', 'Aarav', 'Inter-State'])
  assert.equal(form.billing.city, 'Bengaluru')
  assert.equal(form.shipping.city, 'Mysuru')
  const vendor = { id: 2, company_name: 'Bharat Unipoles', gstin: '24AAACB1111A1Z1', vendor_addresses: [
    { id: 31, address: 'Plot 4\nGIDC', city: 'Surat', state: 'Gujarat', zipcode: '395001', country: 'India', is_default: false },
    { id: 30, address: 'Ring Road', city: 'Ahmedabad', state: 'Gujarat', country: 'India', is_default: true },
  ] }
  assert.deepEqual(partyAddresses(vendor, PURCHASE).map((row) => row.id), [30, 31])
  assert.equal(partyAddresses(vendor, PURCHASE)[1].address.address_line1, 'Plot 4, GIDC')
  const po = pickParty(newOrder('2026-12-18', null), vendor, PURCHASE, GUJARAT)
  assert.deepEqual([po.vendor_id, po.vendor_address_id, po.gst_type, po.billing.city], [2, 30, 'Intra-State', 'Ahmedabad'])
})

test('an order from before this form opens with each line as one at its amount', () => {
  const old = {
    id: 1, layout: null, order_number: 'SO/1', order_date: '2026-09-18T00:00:00Z', company: 'B', client_id: null, vendor_address_id: null, round_method: 'normal', valid_unit: null,
    lines: [{ id: 5, name: 'Reel', taxable_amount: '1000.00', tax_amount: '180.00', is_taxable: true, gst_type: 'Inter-State' }, { id: 6, name: 'Deposit', taxable_amount: '500', tax_amount: '0', is_taxable: false }],
    charges: [], files: [],
  }
  const form = orderToForm(old)
  assert.deepEqual(form.lines.map((row) => [row.quantity, row.unit_price, row.gst]), [['1', '1000', '18'], ['1', '500', 'na']])
  assert.deepEqual([form.order_date, form.gst_type, form.round_method, form.layout], ['2026-09-18', 'Inter-State', 'none', 'item'])
  assert.equal(formTotals(form).total, 1680)
})

test('a copy has the contents but not the number, dates or history', () => {
  const form = filled({ invoice_date: '2026-12-01', crm_reference_id: 'CRM-1', payment_receipt_amount: '50', lines: [line({ id: 4, invoice_number: 'INV-1', so_item_id: 3 })] })
  const copy = copyOrder(form, '2026-12-20')
  assert.deepEqual([copy.order_number, copy.order_date, copy.invoice_date, copy.crm_reference_id, copy.payment_receipt_amount], ['', '2026-12-20', '', '', ''])
  assert.deepEqual([copy.lines[0].id, copy.lines[0].invoice_number, copy.lines[0].so_item_id, copy.lines[0].unit_price], [null, '', null, '1000'])
  assert.notEqual(copy.lines[0].key, form.lines[0].key)
})

test('status and periods', () => {
  assert.equal(orderState({ valid_until: '2026-12-17' }, '2026-12-18'), 'expired')
  assert.equal(orderState({ valid_until: '2026-12-18' }, '2026-12-18'), 'open')
  assert.equal(orderState({ closed_at: 'x', valid_until: '2020-01-01' }, '2026-12-18'), 'closed')
  assert.equal(orderState({ closed_at: 'x', cancelled_at: 'y' }, '2026-12-18'), 'cancelled')
  assert.deepEqual(periodDates('year', '2026-12-18'), ['2026-04-01', '2027-03-31'])
  assert.deepEqual(periodDates('year', '2027-02-01'), ['2026-04-01', '2027-03-31'])
  assert.deepEqual(periodDates('last_year', '2026-04-01'), ['2025-04-01', '2026-03-31'])
  assert.deepEqual(periodDates('month', '2028-02-10'), ['2028-02-01', '2028-02-29'])
  assert.deepEqual(periodDates('all', '2026-12-18'), ['', ''])
})
