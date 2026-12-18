import assert from 'node:assert/strict'
import test from 'node:test'
import { formToInvoice } from '../src/lib/invoiceRecord.js'
import {
  copyQuote, formToQuote, invoiceFromQuote, newQuote, orderFromQuote, priceAfterDiscount, quoteProblems, quoteQuantities, quoteState, quoteToForm,
} from '../src/lib/quoteRecord.js'

// A quote as get_quote() returns it.
const saved = (changes = {}) => ({
  id: 7, quote_number: 'PI_1033', quote_date: '2026-12-16', party_name: 'Test Client', client_id: 3, party_gstin: '24ABCDE1234F1Z5', party_pan: 'ABCDE1234F',
  contact_person: 'Asha', billing_address: { city: 'Ahmedabad', state: 'Gujarat' }, shipping_address: null, place_of_supply: 'Gujarat', title: 'Pro-forma Invoice',
  valid_for: 30, valid_unit: 'days', valid_until: '2027-01-15', layout: 'item', price_with_tax: false, gst_type: 'Intra-State', terms: 'Pay in 30 days', bank_ledger_id: 4,
  round_method: 'normal', cess_typed: false, round_typed: false, updated_at: '2026-12-16T10:00:00Z',
  lines: [
    { id: 11, item_id: 1, ledger_id: 9, name: 'Board', description: '', unit_id: 2, hsn_code: '998361', quantity: 4, unit_price: 1000, discount_kind: 'percent', discount_value: 10, gst_kind: 'taxable', gst_rate: 18, cess_rate: null, billed: 1 },
    { id: 12, item_id: 1, ledger_id: 9, name: 'Board', description: 'Second', unit_id: 2, hsn_code: '998361', quantity: 2, unit_price: 500, discount_kind: null, discount_value: null, gst_kind: 'taxable', gst_rate: 18, cess_rate: null, billed: 2 },
  ],
  charges: [{ id: 21, kind: 'charge', ledger_id: 30, name: 'Freight', value: 100, is_percent: false, gst_rate: 18, base: null, shown: true, in_assessable: false }],
  files: [], invoices: [], invoiced: true, ...changes,
})

test('a saved quote comes back into the form as it was', () => {
  const form = quoteToForm(saved())
  assert.equal(form.order_number, 'PI_1033')
  assert.equal(form.order_date, '2026-12-16')
  assert.equal(form.company, 'Test Client')
  assert.equal(form.valid_for, '30')
  assert.equal(form.valid_unit, 'days')
  assert.equal(form.title, 'Pro-forma Invoice')
  assert.equal(form.lines[0].discount, '10')
  assert.equal(form.lines[0].discount_kind, 'percent')
  assert.equal(form.lines[0].billed, 1)
  assert.equal(form.charges.length, 1)
  assert.equal('payments' in form, false)
  assert.equal('po_number' in form, false)
})

test('what save_quote() takes: its own names, line ids kept, nothing of invoices', () => {
  const form = quoteToForm(saved())
  const sent = formToQuote(form, { number: { order_number: 'PI_1033' }, requestId: null, updatedAt: '2026-12-16T10:00:00Z' })
  assert.equal(sent.p_quote.quote_number, 'PI_1033')
  assert.equal(sent.p_quote.quote_date, '2026-12-16')
  assert.equal(sent.p_quote.valid_for, 30)
  assert.equal(sent.p_quote.valid_unit, 'days')
  assert.equal(sent.p_quote.updated_at, '2026-12-16T10:00:00Z')
  for (const gone of ['invoice_number', 'invoice_date', 'sales_order_id', 'quote_id', 'po_number', 'po_date']) assert.equal(gone in sent.p_quote, false, gone)
  assert.deepEqual(sent.p_lines.map((line) => line.id), [11, 12])
  assert.equal(sent.p_lines[0].discount_kind, 'percent')
  assert.equal(sent.p_lines[0].discount_value, 10)
  assert.equal('sales_order_line_id' in sent.p_lines[0], false)
  assert.equal('quote_line_id' in sent.p_lines[0], false)
  assert.equal(sent.p_charges[0].kind, 'charge')
  // An empty validity sends none.
  assert.equal(formToQuote({ ...form, valid_for: '' }, { number: {}, requestId: 'r', updatedAt: null }).p_quote.valid_unit, null)
  assert.equal(formToQuote({ ...form, valid_for: '' }, { number: {}, requestId: 'r', updatedAt: null }).p_quote.request_id, 'r')
})

test('a copy has no number, no line ids and nothing billed', () => {
  const copy = copyQuote(quoteToForm(saved()), '2026-12-18')
  assert.equal(copy.order_number, '')
  assert.equal(copy.order_date, '2026-12-18')
  assert.ok(copy.lines.every((line) => line.id === null && line.billed === 0))
  assert.equal(copy.title, 'Pro-forma Invoice')
})

test('a new quote starts empty, with the settings', () => {
  const form = newQuote('2026-12-18', { title: 'Quotation', terms: 'T', round_method: 'up', bank_ledger_id: 4 })
  assert.equal(form.title, 'Quotation')
  assert.equal(form.terms, 'T')
  assert.equal(form.valid_for, '')
  assert.equal('payments' in form, false)
})

test('what is wrong with a quote', () => {
  const form = quoteToForm(saved())
  assert.deepEqual(quoteProblems(form), {})
  assert.equal(quoteProblems({ ...form, valid_for: '0' }).valid_for, 'Enter 1 to 999, or leave it empty.')
  assert.equal(quoteProblems({ ...form, client_id: null, company: '' }).party, 'Choose the client.')
  assert.ok(quoteProblems(form, 'Enter the number.').order_number)
})

test('open, expired, partly and fully invoiced, closed, cancelled', () => {
  const day = '2026-12-18'
  assert.equal(quoteState({}, { quantity: 6, billed: 0, invoices: 0 }, day), 'open')
  assert.equal(quoteState({ valid_until: '2026-12-17' }, { quantity: 6, billed: 0, invoices: 0 }, day), 'expired')
  assert.equal(quoteState({ valid_until: '2026-12-18' }, { quantity: 6, billed: 0, invoices: 0 }, day), 'open')
  assert.equal(quoteState({ valid_until: '2026-12-01' }, { quantity: 6, billed: 1, invoices: 1 }, day), 'partly')
  assert.equal(quoteState({}, { quantity: 6, billed: 6, invoices: 2 }, day), 'invoiced')
  // An invoice that bills none of its lines still counts.
  assert.equal(quoteState({}, { quantity: 6, billed: 0, invoices: 1 }, day), 'partly')
  assert.equal(quoteState({ closed_at: 'x' }, { quantity: 6, billed: 6, invoices: 1 }, day), 'closed')
  assert.equal(quoteState({ cancelled_at: 'x', closed_at: null }, null, day), 'cancelled')
  assert.equal(quoteState({}, null, day), 'open')
  assert.deepEqual(quoteQuantities({ quantity: '4.5', billed: '1.25' }), { quantity: 4.5, billed: 1.25, pending: 3.25 })
  assert.deepEqual(quoteQuantities({ quantity: 2, billed: 9 }), { quantity: 2, billed: 2, pending: 0 })
})

test('an invoice for a quote takes what is left to bill', () => {
  const quote = saved()
  const invoice = invoiceFromQuote(quoteToForm(quote), quote, '2026-12-18')
  assert.equal(invoice.quote_id, 7)
  assert.equal(invoice.lines.length, 1, 'the second line is billed in full')
  assert.equal(invoice.lines[0].quantity, '3')
  assert.equal(invoice.lines[0].quote_line_id, 11)
  assert.equal(invoice.lines[0].id, null)
  assert.equal(invoice.lines[0].discount, '10', 'its discount stays')
  assert.equal(invoice.client_id, 3)
  assert.equal(invoice.party_pan, 'ABCDE1234F')
  assert.equal(invoice.terms, 'Pay in 30 days')
  assert.equal(invoice.order_number, '')
  assert.equal(invoice.title, '')
  assert.equal(invoice.charges.length, 1)
  assert.equal(invoice.valid_for, '', "the quote's validity is not the invoice's")
  // And the invoice the form sends names the quote and the line.
  const sent = formToInvoice(invoice, { number: { order_number: 'INV/1' }, requestId: 'r', payments: true })
  assert.equal(sent.p_invoice.quote_id, 7)
  assert.equal(sent.p_lines[0].quote_line_id, 11)
  assert.equal(sent.p_lines[0].quantity, 3)
})

test('an order for a quote has the price after the discount', () => {
  assert.equal(priceAfterDiscount({ unit_price: '1000', discount: '10', discount_kind: 'percent', quantity: '4' }, false), 900)
  assert.equal(priceAfterDiscount({ unit_price: '1000', discount: '100', discount_kind: 'amount', quantity: '4' }, false), 900)
  assert.equal(priceAfterDiscount({ unit_price: '1000', discount: '100', discount_kind: 'total', quantity: '4' }, false), 975)
  assert.equal(priceAfterDiscount({ unit_price: '1000', discount: '100', discount_kind: 'total' }, true), 900)
  assert.equal(priceAfterDiscount({ unit_price: '1000', discount: '', discount_kind: 'amount', quantity: '1' }, false), 1000)
  assert.equal(priceAfterDiscount({ unit_price: '10', discount: '3', discount_kind: 'total', quantity: '3' }, false), 9)
  const order = orderFromQuote(quoteToForm(saved()), '2026-12-18', { title: 'Sales order', terms: '' })
  assert.equal(order.client_id, 3)
  assert.equal(order.company, 'Test Client')
  assert.equal(order.title, 'Sales order')
  assert.equal(order.lines.length, 2)
  assert.equal(order.lines[0].unit_price, '900')
  assert.equal(order.lines[0].quantity, '4')
  assert.equal(order.lines[0].id, null)
  assert.equal(order.terms, 'Pay in 30 days')
  assert.equal(order.charges.length, 1)
  assert.equal(order.order_number, '')
})

test('a discount typed on a new line, its kind never chosen, is in rupees', async () => {
  const { formTotals } = await import('../src/lib/orderRecord.js')
  const form = { ...newQuote('2026-12-18', {}), gst_type: 'Inter-State', lines: [{ key: 'a', item_id: 1, quantity: '25', unit_price: '1200', discount: '50', gst: '18' }] }
  assert.equal(formTotals(form).gross, 28750)
  const sent = formToQuote({ ...form, client_id: 3 }, { number: {}, requestId: 'r', updatedAt: null })
  assert.equal(sent.p_lines[0].discount_kind, 'amount')
  assert.equal(sent.p_lines[0].discount_value, 50)
})
