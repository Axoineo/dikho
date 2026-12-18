import assert from 'node:assert/strict'
import test from 'node:test'
import { lineAmounts } from '../src/lib/orderTotals.js'
import { blankOrderLine, formTotals } from '../src/lib/orderRecord.js'
import { blankPayment, dueOf, formToInvoice, invoiceFromOrder, invoiceProblems, invoiceToForm, newInvoice, panOf, paymentState } from '../src/lib/invoiceRecord.js'

const same = { gstType: 'Intra-State' }
const line = (changes) => ({ quantity: 2, unit_price: 1000, gst_rate: 18, ...changes })

test('a discount comes off as in HisabKitab', () => {
  // Figures read off HisabKitab's form: 2 at 1,000 with 18% GST.
  assert.equal(lineAmounts(line({ discount_kind: 'amount', discount_value: 100 }), { ...same, withTax: false }).taxable_amount, 1800)
  assert.equal(lineAmounts(line({ discount_kind: 'amount', discount_value: 100 }), { ...same, withTax: true }).taxable_amount, 1525.42)
  assert.equal(lineAmounts(line({ discount_kind: 'percent', discount_value: 10 }), { ...same, withTax: true }).taxable_amount, 1525.42)
  assert.equal(lineAmounts(line({ discount_kind: 'total', discount_value: 100 }), { ...same, withTax: true }).taxable_amount, 1610.17)
  assert.equal(lineAmounts(line({ discount_kind: 'total', discount_value: 100 }), { ...same, withTax: false }).taxable_amount, 1900)
  assert.equal(lineAmounts(line({ discount_kind: 'percent', discount_value: 12.5 }), { ...same, withTax: false }).taxable_amount, 1750)
  // No discount, or one of nothing.
  assert.equal(lineAmounts(line({ discount_kind: 'amount', discount_value: 0 }), { ...same, withTax: false }).taxable_amount, 2000)
  assert.equal(lineAmounts(line({}), { ...same, withTax: true }).taxable_amount, 1694.92)
  // GST is on what is left.
  const taxed = lineAmounts(line({ discount_kind: 'amount', discount_value: 100 }), { ...same, withTax: false })
  assert.equal(taxed.cgst_amount, 162)
  assert.equal(taxed.sgst_amount, 162)
})

test('the PAN is in the GSTIN', () => {
  assert.equal(panOf('24ABCDE1234F1Z5'), 'ABCDE1234F')
  assert.equal(panOf('24ABCDE'), '')
  assert.equal(panOf(null), '')
})

test('paid, partly paid, unpaid and cancelled', () => {
  assert.equal(paymentState({ total: 100, settled: 0 }), 'unpaid')
  assert.equal(paymentState({ total: 100, settled: 40 }), 'partly')
  assert.equal(paymentState({ total: 100, settled: 100 }), 'paid')
  assert.equal(paymentState({ total: 0, settled: 0 }), 'paid')
  assert.equal(paymentState({ total: 100, settled: 0, cancelled_at: '2026-12-18' }), 'cancelled')
  assert.equal(dueOf({ total: 100.1, settled: 40.05 }), 60.05)
  assert.equal(dueOf({ total: 100, settled: 0, cancelled_at: 'x' }), 0)
})

const filled = () => {
  const form = newInvoice('2026-12-18', { title: 'Tax Invoice', round_method: 'normal' })
  return {
    ...form, client_id: 7, company: 'ZZ Test', party_gstin: '24abcde1234f1z5',
    lines: [{ ...blankOrderLine(), item_id: 3, name: 'Hoarding', quantity: '2', unit_price: '1000', gst: '18', discount: '100', discount_kind: 'amount' }, blankOrderLine()],
  }
}

test('a filled-in invoice checks out and adds up', () => {
  const form = filled()
  assert.deepEqual(invoiceProblems(form), {})
  assert.equal(formTotals(form).total, 2124)
})

test('what is wrong with an invoice', () => {
  const form = filled()
  assert.equal(invoiceProblems({ ...form, client_id: null, company: '' }).party, 'Choose the client.')
  assert.equal(invoiceProblems({ ...form, party_pan: 'ABC' }).party_pan, 'Check the PAN: 10 characters.')
  const key = form.lines[0].key
  assert.equal(invoiceProblems({ ...form, lines: [{ ...form.lines[0], discount: '1001' }] })[`line:${key}:discount`], 'More than the price.')
  assert.equal(invoiceProblems({ ...form, lines: [{ ...form.lines[0], discount: '101', discount_kind: 'percent' }] })[`line:${key}:discount`], 'More than the price.')
  assert.deepEqual(invoiceProblems({ ...form, lines: [{ ...form.lines[0], discount: '2000', discount_kind: 'total' }] }), {})
  assert.equal(invoiceProblems(form, '', { locked: '2026-12-31' }).order_date, 'The books are locked until 31 Dec 2026.')
  const payment = { ...blankPayment('2026-12-18', 5), amount: '3000' }
  assert.equal(invoiceProblems({ ...form, payments: [payment] }).payments, 'More is received than the invoice total.')
  assert.match(invoiceProblems({ ...form, payments: [{ ...payment, amount: '2000' }] }, '', { settledElsewhere: 500 }).payments, /Other receipts already settle/)
  assert.equal(invoiceProblems({ ...form, payments: [{ ...payment, ledger_id: null, amount: '' }] })[`payment:${payment.key}:amount`], 'Enter the amount.')
})

test('what is sent to save_invoice()', () => {
  const form = { ...filled(), payments: [{ ...blankPayment('2026-12-19', 5), amount: '500', payment_mode: 'UPI' }] }
  const sent = formToInvoice(form, { number: { number_series_id: 2, number_body: null, order_number: null }, requestId: 'r-1' })
  assert.equal(sent.p_invoice.number_series_id, 2)
  assert.equal(sent.p_invoice.invoice_number, null)
  assert.equal(sent.p_invoice.invoice_date, '2026-12-18')
  assert.equal(sent.p_invoice.party_gstin, '24ABCDE1234F1Z5')
  assert.equal(sent.p_invoice.request_id, 'r-1')
  assert.equal(sent.p_lines.length, 1)
  assert.equal(sent.p_lines[0].discount_kind, 'amount')
  assert.equal(sent.p_lines[0].discount_value, 100)
  assert.equal(sent.p_lines[0].gst_rate, 18)
  assert.deepEqual(sent.p_payments, [{ id: null, ledger_id: 5, voucher_date: '2026-12-19', amount: 500, payment_mode: 'UPI', reference_number: null }])
  assert.equal(formToInvoice(form, { number: { order_number: 'X/1' }, updatedAt: 't', payments: false }).p_payments, null)
})

test('an invoice comes back to the form as it was', () => {
  const row = {
    id: 9, invoice_number: 'DGM/DEC141/26', invoice_date: '2026-12-18', client_id: 7, party_name: 'ZZ Test', party_gstin: '24ABCDE1234F1Z5', party_pan: 'ABCDE1234F',
    layout: 'item', price_with_tax: false, gst_type: 'Intra-State', round_method: 'normal', cess_typed: false, round_typed: false, po_number: 'PO-1', po_date: '2026-12-01',
    lines: [{ id: 1, item_id: 3, name: 'Hoarding', quantity: '2.0000', unit_price: '1000.0000', gst_kind: 'taxable', gst_rate: '18.00', discount_kind: 'amount', discount_value: '100.0000' }],
    charges: [{ id: 4, kind: 'adjustment', ledger_id: 8, name: 'Discount', value: '-24', is_percent: false, base: 'taxable_and_gst', gst_rate: null, shown: true, in_assessable: true }],
    payments: [{ id: 11, ledger_id: 5, voucher_date: '2026-12-19', amount: '500.00', payment_mode: 'UPI', reference_number: null }],
  }
  const form = invoiceToForm(row)
  assert.equal(form.order_number, 'DGM/DEC141/26')
  assert.equal(form.lines[0].discount, '100')
  assert.equal(form.adjustments[0].in_assessable, true)
  assert.equal(form.payments[0].amount, '500')
  assert.equal(formTotals(form).total, 2100)
  const back = formToInvoice(form, { number: { order_number: form.order_number }, updatedAt: 't' })
  assert.equal(back.p_invoice.invoice_number, 'DGM/DEC141/26')
  assert.equal(back.p_payments[0].id, 11)
  assert.equal(back.p_charges[0].in_assessable, true)
})

test('an invoice for a sales order takes its lines', () => {
  const order = { ...filled(), lines: [{ ...blankOrderLine(), id: 40, item_id: 3, name: 'Hoarding', quantity: '1', unit_price: '500', gst: '18' }], billing: { state: 'Gujarat' } }
  const form = invoiceFromOrder(order, { id: 12 }, '2026-12-20')
  assert.equal(form.sales_order_id, 12)
  assert.equal(form.lines[0].so_item_id, 40)
  assert.equal(form.lines[0].id, null)
  assert.equal(form.party_pan, 'ABCDE1234F')
  assert.equal(form.order_date, '2026-12-20')
})

import { autoSettle, foldAdjustments, settledReceipt, settleProblems, settleRows, settleSums } from '../src/lib/invoiceRecord.js'

test('a receipt settles invoices, oldest first, with TDS adjusted', () => {
  const open = [{ id: 1, invoice_number: 'A/1', invoice_date: '2026-11-01', total: '1180.00', due: '1180.00' }, { id: 2, invoice_number: 'A/2', invoice_date: '2026-12-01', total: '590.00', due: '590.00' }]
  let rows = settleRows(open)
  rows = autoSettle(rows, '1500')
  assert.deepEqual(rows.map((row) => row.received), ['1180', '320'])
  assert.deepEqual(settleSums(rows, '1500'), { received: 1500, unsettled: 0 })
  assert.deepEqual(settleProblems(rows, '1500'), {})
  // The client kept 18 of TDS on the second: 572 came in for it.
  rows = [rows[0], { ...rows[1], received: '572', adjust: '18', adjust_ledger_id: 30 }]
  assert.deepEqual(settleProblems(rows, '1752'), {})
  assert.equal(settleProblems([{ ...rows[1], adjust_ledger_id: null }], '1752')['settle:2:adjust_ledger_id'], 'Choose the ledger.')
  assert.equal(settleProblems([{ ...rows[1], received: '580' }], '1752')['settle:2:received'], 'More than the ₹590.00 due.')
  assert.equal(settleProblems(rows, '1000').settle, 'More is settled than the receipt received.')
  const sent = settledReceipt(rows, { bank: 5, party: 9, amount: '1752' })
  assert.deepEqual(sent.lines, [{ ledger_id: 5, debit: 1752 }, { ledger_id: 30, debit: 18 }, { ledger_id: 9, credit: 1770 }])
  assert.deepEqual(sent.settlements, [
    { invoice_id: 1, amount: 1180, adjust_ledger_id: null, adjust_amount: null },
    { invoice_id: 2, amount: 590, adjust_ledger_id: 30, adjust_amount: 18 },
  ])
  // Opened again: two lines, and the table as it was.
  const voucher = { voucher_lines: [{ position: 1, ledger_id: 5, debit: '1752.00', credit: '0' }, { position: 2, ledger_id: 30, debit: '18.00', credit: '0' }, { position: 3, ledger_id: 9, debit: '0', credit: '1770.00' }] }
  const folded = foldAdjustments(voucher, sent.settlements)
  assert.deepEqual(folded.voucher_lines.map((line) => [line.ledger_id, Number(line.debit), Number(line.credit)]), [[5, 1752, 0], [9, 0, 1752]])
  const again = settleRows([{ ...open[1], due: '590.00' }], sent.settlements)
  assert.equal(again[0].received, '572')
  assert.equal(again[0].adjust, '18')
})
