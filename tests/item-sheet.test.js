// Items to a spreadsheet and back. Every item here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formToItem } from '../src/lib/itemRecord.js'
import { itemColumnsOf, itemHeader, itemSample, itemWorkbook, planItems, readRate } from '../src/lib/itemSheet.js'
import { parseContactFile } from '../src/lib/parseSheet.js'
import { buildXlsxBlob } from '../src/lib/xlsx.js'

const choices = {
  groups: [{ id: 1, name: 'Default Group', built_in: true, parent_id: null }, { id: 2, name: 'Outdoor', parent_id: 1 }],
  units: [{ id: 1, name: 'PIECES', code: 'PCS', built_in: true }, { id: 2, name: 'SQUARE FEET', code: 'SQF', built_in: true }, { id: 3, name: 'KILOMETER', code: 'KME', built_in: true }, { id: 4, name: 'KILOMETRE', code: 'KME', built_in: true }],
  ledgers: [{ id: 6, name: 'Sale', nature: 'income', active: true }, { id: 7, name: 'Purchase', nature: 'expense', active: true }],
}
const plan = (rows, { existing = [], update = false, kind = 'goods' } = {}) => planItems({ rows, columns: itemColumnsOf([...new Set(rows.flatMap(Object.keys))]), existing, choices, update, kind })
const one = (row, options) => plan([{ 'Item name': 'Banner', 'GST rate': '18', ...row }], options)[0]
const saved = {
  id: 7, name: 'Banner', kind: 'goods', group_id: 2, description: 'Flex', active: true, unit_id: 4, second_unit_id: 2, unit_parts: '2.000000', second_unit_parts: '5.000000', quantity_decimals: 3, rate_decimals: 2,
  gst_applicable: true, gst_type: 'taxable', gst_rate: '18.00', hsn_code: '0491', cess_rate: '1.50', reverse_charge: true, sale_with_gst: true, purchase_with_gst: false, second_prices_worked_out: false,
  income_ledger_id: 6, expense_ledger_id: 7, income_in_second: true, expense_in_second: false, sku: '000123', reorder_level: '5.0000', reorder_in_second: false, opening_quantity: '12.5000', opening_in_second: false, opening_rate: '80.0000', opening_with_gst: false,
  item_prices: [{ second_unit: false, mrp: '150.0000', sale_price: '100.0000', sale_discount: '5.0000', sale_discount_percent: true, purchase_price: null }, { second_unit: true, sale_price: '41.0000' }],
}
const read = async (book) => {
  const blob = buildXlsxBlob(book)
  return parseContactFile(new File([blob], 'items.xlsx'), { pickHeader: itemHeader })
}

test('an exported file comes back unchanged', async () => {
  const table = await read(itemWorkbook([saved], choices))
  assert.equal(Object.values(itemColumnsOf(table.columns)).length, 27)
  const [row] = planItems({ rows: table.rows, columns: itemColumnsOf(table.columns), existing: [saved], choices, update: true, kind: 'service' })
  assert.equal(row.action, 'same', row.reason)
})

test('the sample file can be imported as it is', async () => {
  const table = await read(itemSample(choices))
  const rows = planItems({ rows: table.rows, columns: itemColumnsOf(table.columns), existing: [], choices, update: false, kind: 'goods' })
  assert.deepEqual(rows.map((row) => [row.action, row.form?.kind]), [['add', 'goods'], ['add', 'service']])
  const { item, prices } = formToItem(rows[0].form)
  assert.deepEqual([item.second_unit_parts, item.gst_rate, prices[0].sale_discount, prices[0].sale_discount_percent, prices[1].sale_price], [80, 18, 5, true, 15])
})

test("HisabKitab's headers are understood", () => {
  const [row] = plan([{ Name: 'Banner', 'Group Name': 'outdoor', 'Item Type': 'Service', 'Primary UOM': 'PCS - PIECES', 'GST Rate': '12%', 'HSN Code': '998361', 'RCM Applicable': 'Yes', 'Income Ledger': 'SALE', 'GST CESS Rate': '2' }])
  assert.equal(row.action, 'add', row.reason)
  const { item } = formToItem(row.form)
  assert.deepEqual([item.kind, item.group_id, item.unit_id, item.gst_rate, item.hsn_code, item.reverse_charge, item.cess_rate], ['service', 2, 1, 12, '998361', true, 2])
})

test("HisabKitab's own export imports as it is", () => {
  // Headers and values as HisabKitab's item export wrote them on 2026-12-19.
  // Goods and services come as two files, so each is planned on its own.
  const [goods] = plan([
    { 'Item Name': 'Banner', 'Item Category': 'Default Group', 'Primary Unit Of Measurement': 'PCS-PIECES', 'GST Applicable': 'Yes', 'GST Rate': '18', 'HSN Code': '4911', 'RCM Applicable': 'No', 'Selling Price Type': 'With GST', 'Selling Price': '118', 'Purchase Price Type': 'Without GST', 'Purchase Price': '80', 'Opening Quantity': '2', 'Opening Rate (Without GST)': '75' },
  ])
  const [service] = plan([
    { 'Service Name': 'Hoarding', 'Item Category': 'Default Group', 'Primary Unit Of Measurement': 'SQF-SQUARE FEET', 'GST Rate': '18', 'SAC Code': '998365', 'Selling Price Type': 'Without GST', 'Type': 'Service' },
  ])
  assert.equal(goods.action, 'add', goods.reason)
  assert.equal(service.action, 'add', service.reason)
  assert.deepEqual([goods.form.unit_id, goods.form.sale_with_gst, goods.form.purchase_with_gst, goods.form.opening_rate], [1, true, false, '75'])
  assert.deepEqual([service.form.kind, service.form.unit_id, service.form.sale_with_gst, service.form.hsn_code], ['service', 2, false, '998365'])
})

test('a rate is read however Excel keeps it', () => {
  const pairs = { 18: '18', '18%': '18', '18.00': '18', 0.18: '18', 0.05: '5', 0: '0', 0.25: '0.25', '0.1%': '0.1', Exempt: 'exempt', NA: 'na', 'No Supply': 'no_supply', 'Nil rated': '0', 17: null, 'x%': null, '': null }
  for (const [text, rate] of Object.entries(pairs)) assert.equal(readRate(text), rate, text)
})

test('a row that cannot be saved says why', () => {
  const reason = (row) => { const { action, reason: why } = one(row); assert.equal(action, 'skip'); return why }
  assert.match(reason({ Group: 'Nowhere' }), /no item group "Nowhere"/)
  assert.match(reason({ Unit: 'XYZ' }), /no unit "XYZ"/)
  assert.match(reason({ 'GST rate': '17' }), /not a GST rate/)
  assert.match(reason({ 'Income ledger': 'Purchase' }), /no income ledger/)
  assert.match(reason({ Type: 'Thing' }), /not a type/)
  assert.match(reason({ 'Sale price': 'ten' }), /Enter a price/)
  assert.match(reason({ 'Secondary unit': 'SQF', Conversion: 'many' }), /not a conversion/)
  assert.match(reason({ 'HSN code': '12AB' }), /8 digits/)
  assert.equal(reason({ 'Item name': '', Unit: 'PCS' }), 'No item name.')
  assert.match(reason({ 'GST rate': '' }), /Choose the GST rate/)
  assert.deepEqual(plan([{ 'Item name': 'A', 'GST rate': '5' }, { 'Item name': ' a ', 'GST rate': '5' }]).map((row) => row.action), ['add', 'skip'])
})

test('an update changes only what the file says', () => {
  assert.equal(one({}, { existing: [saved] }).reason, 'Already in the list.')
  const row = one({ 'Item name': 'BANNER', 'Sale price': '₹1,200', Description: '', Status: 'Inactive' }, { existing: [saved], update: true })
  assert.equal(row.action, 'update')
  const { item, prices } = formToItem(row.form)
  assert.deepEqual([item.name, item.description, item.active, prices[0].sale_price, prices[0].mrp, prices[1].sale_price, item.quantity_decimals, item.income_in_second], ['Banner', 'Flex', false, 1200, 150, 41, 3, true])
})

test('a conversion can be one number or two', () => {
  const parts = (Conversion) => { const { item } = formToItem(one({ 'Secondary unit': 'SQF', Conversion }).form); return [item.unit_parts, item.second_unit_parts] }
  assert.deepEqual([parts('10'), parts('1 PCS = 80 SQF'), parts('2:5'), parts('')], [[1, 10], [1, 80], [2, 5], [1, 1]])
})
