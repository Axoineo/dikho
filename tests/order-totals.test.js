import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { addUp, lineAmounts, orderTotals, paise, taxSummary } from '../src/lib/orderTotals.js'

// "Seen" figures were read off HisabKitab's own purchase order form on 2026-12-17.
const INTRA = { gstType: 'Intra-State' }
const line = (unit_price, quantity = 1, gst_rate = 18, cess_rate = null) => ({ unit_price, quantity, gst_rate, cess_rate })

test('rounds half away from zero, and never by a float', () => {
  assert.equal(paise([1.005]), 1.01)
  assert.equal(paise([-1.005]), -1.01)
  assert.equal(paise([1.0049]), 1)
  assert.equal(paise([2.675, 100], 100), 2.68)
  assert.equal(paise([999999999999.99]), 999999999999.99)
  assert.equal(paise([0.001]), 0)
  assert.ok(Object.is(paise([-0.001]), 0), 'never -0')
  assert.equal(paise([5], 0), 0)
  assert.equal(addUp([0.1, 0.2]), 0.3)
})

test('seen: two lines of 100.05 at 18%', () => {
  const totals = orderTotals({ lines: [line(100.05), line(100.05)], ...INTRA })
  assert.deepEqual([totals.sub_total, totals.cgst_total, totals.sgst_total, totals.igst_total, totals.round_off, totals.total], [200.1, 18, 18, 0, -0.1, 236])
})

test('seen: 2,076.27 at 18%, where half the tax is rounded on its own', () => {
  const totals = orderTotals({ lines: [line(2076.27)], ...INTRA })
  assert.deepEqual([totals.cgst_total, totals.sgst_total, totals.tax_total, totals.round_off, totals.total], [186.86, 186.86, 373.72, 0.01, 2450])
})

test('seen: a charge of 10% is of the lines, and has GST of its own', () => {
  const totals = orderTotals({ lines: [line(100.05), line(100.05)], charges: [{ value: 10, is_percent: true, gst_rate: 18 }], ...INTRA })
  assert.equal(totals.charges[0].amount, 20.01)
  assert.deepEqual([totals.sub_total, totals.cgst_total, totals.sgst_total, totals.round_off, totals.total], [220.11, 19.8, 19.8, 0.29, 260])
})

test('seen: 10% less is of taxable value and GST, and of a typed cess too', () => {
  const order = { lines: [line(100.05), line(100.05)], charges: [{ value: 10, is_percent: true, gst_rate: 18 }], adjustments: [{ value: -10, is_percent: true, base: 'taxable_and_gst' }], ...INTRA }
  assert.deepEqual([orderTotals(order).round_off, orderTotals(order).total], [0.26, 234])
  assert.deepEqual([orderTotals({ ...order, cess: 5 }).round_off, orderTotals({ ...order, cess: 5 }).total], [-0.24, 238])
  assert.equal(orderTotals({ ...order, cess: 5, roundOff: 0.5 }).total, 238.74)
})

test('seen: prices with tax lose it before they are multiplied', () => {
  const order = { lines: [line(100, 3)], withTax: true, charges: [{ value: 10, is_percent: true, gst_rate: 18 }], adjustments: [{ value: -10, is_percent: true, base: 'taxable_and_gst' }], ...INTRA }
  const totals = orderTotals(order)
  assert.deepEqual([totals.gross, totals.charges[0].amount, totals.sub_total, totals.cgst_total, totals.round_off, totals.total], [254.25, 25.43, 279.68, 25.17, -0.02, 297])
})

test('seen: gross value is the lines without the charges', () => {
  const none = orderTotals({ lines: [], charges: [{ value: 100, is_percent: false, gst_rate: 18 }], adjustments: [{ value: 10, is_percent: true, base: 'gross' }], ...INTRA })
  assert.equal(none.total, 118)
  const bases = ['gross', 'taxable', 'taxable_and_gst'].map((base) => orderTotals({ lines: [line(1000)], charges: [{ value: 100, is_percent: false, gst_rate: 18 }], adjustments: [{ value: 10, is_percent: true, base }], ...INTRA }).adjustment_total)
  assert.deepEqual(bases, [100, 110, 129.8])
})

test('the split follows where the party is', () => {
  const taxes = (gstType) => { const { cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount } = lineAmounts(line(2076.27), { gstType }); return [cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount] }
  assert.deepEqual(taxes('Intra-State'), [186.86, 186.86, 0, 0, 373.72])
  assert.deepEqual(taxes('Inter-State'), [0, 0, 373.73, 0, 373.73])
  assert.deepEqual(taxes('Union Territory'), [186.86, 0, 0, 186.86, 373.72])
  assert.deepEqual(taxes(undefined), taxes('Intra-State'))
})

test('no GST, cess, and an amount without a quantity', () => {
  assert.deepEqual([lineAmounts(line(50, 2, null), INTRA).tax_amount, lineAmounts(line(50, 2, 0), INTRA).after_tax_amount], [0, 100])
  assert.equal(lineAmounts(line(50, 2, null), { ...INTRA, withTax: true }).taxable_amount, 100)
  assert.equal(orderTotals({ lines: [line(100, 1, 28, 12), line(50, 1, 28, 1)], roundMethod: 'none', ...INTRA }).cess_amount, 12.5)
  assert.equal(lineAmounts({ quantity: null, unit_price: 118, gst_rate: 18 }, { ...INTRA, withTax: true }).taxable_amount, 100)
  assert.equal(orderTotals({ lines: [line(100, 1, 18, 12)], cess: 0, roundMethod: 'none', ...INTRA }).total, 118)
})

test('the four ways to round', () => {
  const total = (price, roundMethod) => orderTotals({ lines: [line(price, 1, 0)], roundMethod, ...INTRA }).total
  assert.deepEqual(['none', 'down', 'normal', 'up'].map((method) => total(10.5, method)), [10.5, 10, 11, 11])
  assert.deepEqual(['none', 'down', 'normal', 'up'].map((method) => total(10.49, method)), [10.49, 10, 10, 11])
  assert.deepEqual(['none', 'down', 'normal', 'up'].map((method) => total(10, method)), [10, 10, 10, 10])
})

test('always adds up', () => {
  let seed = 7
  const next = (max) => { seed = (seed * 48271) % 2147483647; return seed % max }
  for (let round = 0; round < 2000; round += 1) {
    const totals = orderTotals({
      lines: Array.from({ length: 1 + next(4) }, () => line(next(1e7) / 100, (1 + next(5000)) / 100, [0, 5, 12, 18, 28, null][next(6)], next(3) ? null : 12)),
      charges: next(2) ? [{ value: next(2000) / 100, is_percent: Boolean(next(2)), gst_rate: 18 }] : [],
      adjustments: next(2) ? [{ value: next(4000) / 100 - 20, is_percent: Boolean(next(2)), base: ['gross', 'taxable', 'taxable_and_gst'][next(3)] }] : [],
      withTax: Boolean(next(2)), gstType: ['Intra-State', 'Inter-State', 'Union Territory'][next(3)], roundMethod: ['none', 'down', 'normal', 'up'][next(4)],
    })
    assert.equal(totals.total, addUp([totals.sub_total, totals.tax_total, totals.adjustment_total, totals.round_off]))
    assert.equal(totals.tax_total, addUp([totals.cgst_total, totals.sgst_total, totals.igst_total, totals.utgst_total, totals.cess_amount]))
    assert.ok(Math.abs(totals.round_off) < 1)
  }
})

test('the tax summary adds lines of one code and rate', () => {
  const rows = [['998361', 18, 100], ['998361', 18, 50], ['998361', 5, 10], ['', null, 7]].map(([hsn_code, gst_rate, price]) => ({ hsn_code, gst_rate, ...lineAmounts(line(price, 1, gst_rate), INTRA) }))
  assert.deepEqual(taxSummary(rows).map((row) => [row.hsn_code, row.gst_rate, row.taxable_amount, row.tax_amount]), [['998361', 18, 150, 27], ['998361', 5, 10, 0.5], ['', null, 7, 0]])
})
