// Items: what a form sends, what it refuses, and how the list reads them. All made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { barcodeShape, canBarcode, code128, newSku } from '../src/lib/barcode.js'
import {
  cellText, copyOf, formToItem, gstChoice, GST_RATES, ITEM_COLUMNS, itemProblems, itemRow, itemToForm, narrowItems, newItem, NO_ITEM_FILTERS, openingValue, readNumber, roundTo, sortItems, standardUnits, unitProblems, workedOut,
} from '../src/lib/itemRecord.js'

const choices = {
  groups: [{ id: 1, name: 'Default Group', built_in: true, parent_id: null }, { id: 2, name: 'Outdoor', parent_id: 1 }, { id: 3, name: 'Hoardings', parent_id: 2 }],
  units: [{ id: 1, name: 'PIECES', code: 'PCS', built_in: true }, { id: 2, name: 'BAGS', code: 'BAG', built_in: true }, { id: 3, name: 'DAYS', code: 'DAY', built_in: true, gst_unit_id: 2 }, { id: 4, name: 'Slots', code: 'SLOT', gst_unit_id: 1 }],
  ledgers: [{ id: 5, name: 'Interest', nature: 'income', active: true }, { id: 6, name: 'Sale', nature: 'income', active: true }, { id: 7, name: 'Purchase', nature: 'expense', active: true }],
}
const form = (more) => ({ ...itemToForm(null), ...newItem(choices), name: 'Banner', gst: '18', ...more })
const price = (more) => ({ ...itemToForm(null).prices[0], ...more })

test('a new item starts as in HisabKitab', () => {
  assert.deepEqual(newItem(choices), { group_id: 1, unit_id: 1, income_ledger_id: 6, expense_ledger_id: 7 })
  assert.deepEqual(newItem({ groups: [], units: [], ledgers: [{ id: 9, name: 'Services', nature: 'income', active: true }] }), { group_id: null, unit_id: null, income_ledger_id: 9, expense_ledger_id: null })
  const blank = { ...itemToForm(null), ...newItem(choices) }
  assert.deepEqual(Object.keys(itemProblems(blank)).sort(), ['gst', 'name'])
  assert.deepEqual(itemProblems(form()), {})
})

test('GST is one choice on screen and two columns in the database', () => {
  const sent = (gst) => { const { item } = formToItem(form({ gst })); return [item.gst_type, item.gst_rate] }
  assert.deepEqual([sent('18'), sent('0'), sent('exempt'), sent('')], [['taxable', 18], ['taxable', 0], ['exempt', null], [null, null]])
  assert.equal(GST_RATES.length, 17)
  for (const { value } of GST_RATES) { const { item } = formToItem(form({ gst: value })); assert.equal(gstChoice(item), value) }
  assert.equal(gstChoice({ gst_type: 'taxable', gst_rate: '18.00' }), '18')
})

test('what does not apply is not sent', () => {
  const off = formToItem(form({ gst_applicable: false, hsn_code: '4911', cess_rate: '1', reverse_charge: true })).item
  assert.deepEqual([off.gst_type, off.gst_rate, off.hsn_code, off.cess_rate, off.reverse_charge], [null, null, null, null, false])
  const service = formToItem(form({ kind: 'service', sku: 'X', has_reorder: true, reorder_level: '3', opening_quantity: '4', opening_rate: '5', prices: [price({ mrp: '9', sale_price: '8' }), price()] }))
  assert.deepEqual([service.item.sku, service.item.reorder_level, service.item.opening_quantity, service.item.opening_rate], [null, null, null, null])
  assert.equal('mrp' in service.prices[0], false)
  const single = formToItem(form({ unit_parts: '1', second_unit_parts: '4', income_in_second: true }))
  assert.deepEqual([single.item.unit_parts, single.item.income_in_second, single.prices.length], [null, false, 1])
  assert.equal(formToItem(form({ has_reorder: false, reorder_level: '3' })).item.reorder_level, null)
})

test('an item reads back as it was saved', () => {
  const { item, prices } = formToItem(form({ second_unit_id: 2, unit_parts: '1', second_unit_parts: '10', cess_rate: '1.5', opening_quantity: '1,250.5', description: ' Two\nlines ', has_reorder: true, reorder_level: '0', prices: [price({ sale_price: '99.5', sale_discount: '5', sale_discount_percent: true }), price({ sale_price: '10' })] }))
  const back = itemToForm({ ...item, item_prices: prices })
  assert.deepEqual([back.opening_quantity, back.description, back.has_reorder, back.reorder_level, back.prices[0].sale_price, back.prices[1].sale_price], ['1250.5', 'Two\nlines', true, '0', '99.5', '10'])
  assert.deepEqual(formToItem(back), { item, prices })
  assert.deepEqual([copyOf(back).name, copyOf(back).sku, copyOf(back).opening_quantity, copyOf(back).cess_rate], ['Banner (copy)', '', '', '1.5'])
})

test('the second unit is worked out from the first', () => {
  const two = form({ second_unit_id: 2, unit_parts: '1', second_unit_parts: '10', second_prices_worked_out: true, prices: [price({ mrp: '150', sale_price: '100', sale_discount: '5', sale_discount_percent: true, purchase_price: '33.333', purchase_discount: '3' }), price({ sale_price: '7' })] })
  const second = workedOut(two)
  assert.deepEqual([second.mrp, second.sale_price, second.sale_discount, second.purchase_price, second.purchase_discount], ['15', '10', '5', '3.33', '0.3'])
  assert.equal(formToItem(two).prices[1].sale_price, 10)
  assert.equal(formToItem({ ...two, second_prices_worked_out: false }).prices[1].sale_price, 7)
  assert.equal(workedOut({ ...two, unit_parts: '', second_unit_parts: '' }).sale_price, '')
  assert.deepEqual([roundTo(1.005, 2), roundTo(2.5, 0), roundTo(3.3333, 2), roundTo(0, 2)], [1.01, 3, 3.33, 0])
})

test('mistakes are named where they are', () => {
  const wrong = (more) => Object.keys(itemProblems(form(more)))
  assert.deepEqual(wrong({ name: '  ' }), ['name'])
  assert.deepEqual(wrong({ name: 'x'.repeat(1001) }), ['name'])
  assert.deepEqual(wrong({ group_id: null, unit_id: null, income_ledger_id: null, expense_ledger_id: null }), ['group_id', 'unit_id', 'income_ledger_id', 'expense_ledger_id'])
  assert.deepEqual(wrong({ second_unit_id: 1, unit_parts: '1', second_unit_parts: '2' }), ['second_unit_id'])
  for (const parts of ['', '0', 'ten', '-1']) assert.deepEqual(wrong({ second_unit_id: 2, unit_parts: '1', second_unit_parts: parts }), ['conversion'], parts)
  assert.deepEqual(wrong({ hsn_code: '12AB' }), ['hsn_code'])
  assert.deepEqual(wrong({ hsn_code: '123456789' }), ['hsn_code'])
  assert.deepEqual(wrong({ hsn_code: '12AB', gst_applicable: false, gst: '' }), [])
  assert.deepEqual(wrong({ cess_rate: '1001' }), ['cess_rate'])
  assert.deepEqual(wrong({ sku: 'x'.repeat(51), opening_quantity: '-1', opening_rate: '1.23456' }), ['sku', 'opening_quantity', 'opening_rate'])
  assert.deepEqual(wrong({ has_reorder: true }), ['reorder_level'])
  assert.deepEqual(wrong({ prices: [price({ sale_price: 'abc', purchase_discount: '101', purchase_discount_percent: true, mrp: '10', mrp_discount: '11' }), price()] }), ['0.mrp_discount', '0.sale_price', '0.purchase_discount'])
  assert.deepEqual([readNumber('₹ 1,50,000.50'), readNumber(''), readNumber('1.2.3')], [150000.5, null, NaN])
})

const items = [
  { id: 1, name: 'Flex 10', kind: 'goods', group_id: 3, unit_id: 1, second_unit_id: 2, unit_parts: '1.000000', second_unit_parts: '10.000000', gst_applicable: true, gst_type: 'taxable', gst_rate: '18.00', hsn_code: '4911', cess_rate: null, reverse_charge: false, income_ledger_id: 6, expense_ledger_id: 7, sku: 'FX', opening_quantity: '10.0000', opening_rate: '118.0000', opening_with_gst: true, active: true, created_at: '2026-12-01T00:00:00Z', description: null, item_prices: [{ second_unit: false, mrp: '1500.0000', sale_price: '1200.0000' }] },
  { id: 2, name: 'flex 9', kind: 'service', group_id: 1, unit_id: 4, second_unit_id: null, gst_applicable: true, gst_type: 'exempt', gst_rate: null, hsn_code: null, cess_rate: '1.50', reverse_charge: true, income_ledger_id: 5, expense_ledger_id: 7, sku: null, opening_quantity: null, opening_rate: null, active: false, created_at: '2026-12-02T00:00:00Z', description: 'Night slot', item_prices: [] },
]
const rows = items.map((row) => itemRow(row, choices))

test('the list shows, searches and sorts every column', () => {
  const text = (row) => Object.fromEntries(ITEM_COLUMNS.map((column) => [column.key, cellText(column, row)]))
  const first = text(rows[0])
  assert.deepEqual([first.group, first.kind, first.unit, first.gst, first.mrp, first.conversion, first.openingQuantity, first.income], ['Hoardings', 'Goods', 'PCS', '18%', '₹1,500.00', '1 PCS = 10 BAG', '10', 'Sale'])
  assert.equal(openingValue(items[0]), 1000)
  assert.equal(openingValue(items[1]), null)
  assert.deepEqual([text(rows[1]).gst, text(rows[1]).cess, text(rows[1]).mrp], ['Exempt', '1.5%', ''])
  const found = (more) => narrowItems(rows, { ...NO_ITEM_FILTERS, ...more }, choices.groups).map((row) => row.id)
  assert.deepEqual([found({ search: 'fx' }), found({ search: '4911' }), found({ search: 'night' }), found({ status: 'inactive' }), found({ kind: 'goods' }), found({ group: '2' }), found({ group: '1' })], [[1], [1], [2], [2], [1], [1], [1, 2]])
  assert.deepEqual([found({ columns: { mrp: '1500' } }), found({ columns: { gst: 'exempt' } }), found({ columns: { mrp: ' ' } })], [[1], [2], [1, 2]])
  const order = (column, ascending) => sortItems(rows, column && { column, ascending }).map((row) => row.id)
  assert.deepEqual([order(), order('name', false), order('mrp', true), order('mrp', false), order('created', false), order('active', true)], [[2, 1], [1, 2], [1, 2], [1, 2], [2, 1], [1, 2]])
  for (const { key } of ITEM_COLUMNS) assert.equal(sortItems(rows, { column: key, ascending: true }).length, 2)
})

test('a unit of our own is reported as a standard one', () => {
  assert.deepEqual(standardUnits(choices.units).map((unit) => unit.code), ['PCS', 'BAG'])
  assert.deepEqual(Object.keys(unitProblems({ name: ' ', code: '', gst_unit_id: null })), ['name', 'code', 'gst_unit_id'])
})

test('a barcode is Code 128', () => {
  // The usual worked example: "Wikipedia" from start B has check symbol 88.
  assert.deepEqual(code128('A'), [104, 33, (104 + 33) % 103, 106])
  assert.equal(code128('Wikipedia').at(-2), 88)
  const { path, width } = barcodeShape('STD-1')
  assert.equal(width, 20 + 11 * 7 + 13)
  assert.equal(path.match(/M/g).length, 3 * 7 + 4)
  assert.deepEqual([canBarcode('AB-1 2'), canBarcode('é'), canBarcode('')], [true, false, false])
  // Every symbol is 11 modules wide with an even number of bar modules, and no two are alike.
  const seen = new Set()
  for (let code = 32; code < 127; code += 1) {
    const shape = barcodeShape(String.fromCharCode(code))
    assert.equal(shape.width, 20 + 33 + 13)
    const bars = [...shape.path.matchAll(/M(\d+) 0h(\d)/g)].slice(3, 6).map(([, x, wide]) => [Number(x), Number(wide)])
    assert.equal(bars.reduce((sum, [, wide]) => sum + wide, 0) % 2, 0)
    seen.add(JSON.stringify(bars))
  }
  assert.equal(seen.size, 95)
  assert.match(newSku(), /^[1-9]\d{11}$/)
})
