/**
 * Items as a spreadsheet: one list of columns for the export, the sample file and the
 * import, so an exported file can be corrected and brought back. Pure:
 * `tests/item-sheet.test.js` covers it. `choices` is { groups, units, ledgers }.
 */
import { capital } from './format.js'
import { formToItem, gstChoice, gstLabel, GST_RATES, itemProblems, itemToForm, newItem } from './itemRecord.js'
import { asText } from './partyRecord.js'
import { column, matchColumns, pickHeader } from './partySheet.js'

const squash = (text) => String(text ?? '').trim().replace(/\s+/g, ' ')
const keyOf = (text) => squash(text).toLowerCase()
const bare = (text) => keyOf(text).replace(/[^a-z0-9]/g, '')

// The words after the kind are other headers the same thing goes by, HisabKitab's among them.
const COLUMNS = [
  column('name', 'Item name', 'name', 'Name', 'Service name', 'Item', 'Product name'),
  column('kind', 'Type', 'type', 'Item type'),
  column('group_id', 'Group', 'group', 'Group name', 'Item category', 'Category', 'Item group'),
  column('description', 'Description', 'words', 'Item description'),
  column('active', 'Status', 'status', 'Active'),
  column('unit_id', 'Unit', 'unit', 'Primary unit', 'Primary UOM', 'UOM', 'Primary unit of measurement'),
  column('second_unit_id', 'Secondary unit', 'unit', 'Secondary UOM'),
  column('conversion', 'Conversion', 'conversion', 'Conversion rate', 'Secondary units in one primary unit'),
  column('gst_applicable', 'GST applicable', 'yes', 'Is GST applicable'),
  column('gst', 'GST rate', 'rate', 'GST rate %', 'GST', 'Tax rate'),
  column('hsn_code', 'HSN/SAC code', 'code', 'HSN code', 'SAC code', 'HSN', 'SAC', 'HSN/SAC'),
  column('cess_rate', 'GST cess rate', 'number', 'Cess rate', 'Cess', 'GST cess rate %'),
  column('reverse_charge', 'Reverse charge', 'yes', 'RCM applicable', 'RCM'),
  column('mrp', 'MRP', 'price'),
  column('mrp_discount', 'Discount on MRP', 'discount', 'MRP discount'),
  column('sale_price', 'Sale price', 'price', 'Selling price', 'Sales price'),
  column('sale_discount', 'Discount on sale price', 'discount', 'Sale discount', 'Discount on sale'),
  column('sale_with_gst', 'Sale price with GST', 'yes', 'Selling price type', 'Sale price type'),
  column('purchase_price', 'Purchase price', 'price', 'Cost price'),
  column('purchase_discount', 'Discount on purchase price', 'discount', 'Purchase discount', 'Discount on purchase'),
  column('purchase_with_gst', 'Purchase price with GST', 'yes', 'Purchase price type'),
  column('income_ledger_id', 'Income ledger', 'income', 'Sale ledger'),
  column('expense_ledger_id', 'Expense ledger', 'expense', 'Purchase ledger'),
  column('sku', 'SKU', 'sku', 'SKU/Barcode', 'Barcode'),
  column('reorder_level', 'Re-order level', 'number'),
  column('opening_quantity', 'Opening stock', 'number', 'Opening stock qty', 'Opening stock quantity', 'Opening quantity'),
  column('opening_rate', 'Opening stock rate', 'number', 'Opening rate', 'Opening rate (without GST)', 'Opening stock price'),
]
export const ITEM_SHEET = { columns: COLUMNS }
export const itemColumnsOf = (headers) => matchColumns(headers, ITEM_SHEET)
export const itemHeader = (matrix) => pickHeader(matrix, ITEM_SHEET)

/* ── Items → sheet ──────────────────────────────────────────────────────── */

const named = (rows, id) => rows.find((row) => row.id === id)?.name || ''
const codeOf = (units, id) => units.find((row) => row.id === id)?.code || ''
const asNumber = (value) => (value === null || value === undefined || value === '' ? '' : Number(value))

function cellFor(row, { key, kind }, { groups, units, ledgers }) {
  const price = row.item_prices?.find((item) => !item.second_unit) || {}
  switch (kind) {
    case 'type': return capital(row.kind)
    case 'group': return named(groups, row.group_id)
    case 'status': return row.active ? 'Active' : 'Inactive'
    // By name where two units share a code.
    case 'unit': return row[key] ? (units.filter((unit) => unit.code === codeOf(units, row[key])).length > 1 ? named(units, row[key]) : codeOf(units, row[key])) : ''
    case 'conversion': return row.second_unit_id ? `${Number(row.unit_parts)} = ${Number(row.second_unit_parts)}` : ''
    case 'yes': return row[key] ? 'Yes' : 'No'
    case 'rate': return gstLabel(gstChoice(row))
    case 'income': case 'expense': return named(ledgers, row[key])
    case 'price': return asNumber(price[key])
    case 'discount': return price[`${key}_percent`] && asNumber(price[key]) !== '' ? `${Number(price[key])}%` : asNumber(price[key])
    case 'number': return asNumber(row[key])
    default: return row[key] || ''
  }
}

/** `rows` as the database returns them, with their prices. */
export const itemWorkbook = (rows, choices) => ({
  sheetName: 'Items',
  headers: COLUMNS.map((item) => item.header),
  rows: rows.map((row) => COLUMNS.map((item) => cellFor(row, item, choices))),
})

/** The sample file: made-up items that show what each column takes. */
export function itemSample(choices) {
  const start = newItem(choices)
  const unit = (name) => choices.units.find((row) => row.name === name)?.id ?? null
  const rows = [
    { ...start, name: 'Flex banner 10x8', kind: 'goods', description: 'Printed flex with eyelets', active: true, second_unit_id: unit('SQUARE FEET'), unit_parts: 1, second_unit_parts: 80, gst_applicable: true, gst_type: 'taxable', gst_rate: 18, hsn_code: '4911', cess_rate: null, sku: 'FLEX-10X8', reorder_level: 5, opening_quantity: 12, opening_rate: 900, item_prices: [{ second_unit: false, mrp: 1500, sale_price: 1200, sale_discount: 5, sale_discount_percent: true, purchase_price: 900 }] },
    { ...start, name: 'Media planning', kind: 'service', description: '', active: true, gst_applicable: true, gst_type: 'taxable', gst_rate: 18, hsn_code: '998361', cess_rate: null, item_prices: [{ second_unit: false, sale_price: 25000 }] },
  ]
  return itemWorkbook(rows, choices)
}

/* ── Cells → form values ────────────────────────────────────────────────── */

const bad = (problem) => ({ problem })
const numberIn = (text) => text.replace(/[₹,\s]/g, '').replace(/^rs\.?/i, '')

/** "18%", "18", "0.18" as Excel keeps 18%, "Exempt" → a choice of the GST list, or null. */
export function readRate(text) {
  const word = bare(text)
  const choice = GST_RATES.find((rate) => bare(rate.label) === word && /[a-z]/.test(word))?.value || ({ notapplicable: 'na', exempted: 'exempt', nil: '0', nilrated: '0' })[word]
  if (choice) return choice
  const number = Number(text.replace(/[%\s]/g, ''))
  if (!text.trim() || Number.isNaN(number)) return null
  const known = (value) => GST_RATES.find((rate) => rate.value === String(value))?.value
  return known(number) || (text.includes('%') || number >= 1 ? null : known(Math.round(number * 10000) / 100)) || null
}

/** "10" is ten of the second unit in one of the first; "1 = 10" says both. */
function readConversion(text) {
  const match = /^([\d.,]+)\s*[a-z_ ]*(?:[=:]\s*([\d.,]+)\s*[a-z_ ]*)?$/i.exec(text)
  if (!match) return null
  const [one, other] = match.slice(1).map((part) => part?.replace(/,/g, ''))
  return other ? { unit_parts: one, second_unit_parts: other } : { unit_parts: '1', second_unit_parts: one }
}

const READERS = {
  words: (text, { field }) => ({ [field]: text }),
  code: (text, { field }) => ({ [field]: text.replace(/\.0+$/, '').replace(/\s/g, '') }),
  sku: (text, { field }) => ({ [field]: squash(text) }),
  number: (text, { field }) => (field === 'reorder_level' ? { reorder_level: numberIn(text), has_reorder: true } : { [field]: numberIn(text).replace('%', '') }),
  status(text) {
    if (/^(active|yes|y|true|1|enabled)$/i.test(text)) return { active: true }
    if (/^(inactive|in-active|no|n|false|0|disabled)$/i.test(text)) return { active: false }
    return bad(`"${text}" is not a status. Use Active or Inactive.`)
  },
  yes(text, { field }) {
    if (/^(yes|y|true|1|applicable|with gst)$/i.test(text)) return { [field]: true }
    if (/^(no|n|false|0|not applicable|without gst)$/i.test(text)) return { [field]: false }
    return bad(`"${text}" is not an answer. Use Yes or No.`)
  },
  group(text, { choices }) {
    const group = choices.groups.find((row) => keyOf(row.name) === keyOf(text))
    return group ? { group_id: group.id } : bad(`There is no item group "${text}". Add it first.`)
  },
  unit(text, { field, choices }) {
    const { units } = choices
    // "PCS - PIECES", or "PCS-PIECES" as HisabKitab's own export writes it.
    const [code] = text.split(/\s*-\s*/)
    const unit = units.find((row) => keyOf(row.name) === keyOf(text)) || units.find((row) => keyOf(row.code) === keyOf(text)) || units.find((row) => keyOf(row.code) === keyOf(code))
      || units.find((row) => bare(row.name) === bare(text))
    return unit ? { [field]: unit.id } : bad(`There is no unit "${text}". Add it first.`)
  },
  conversion: (text) => readConversion(text) || bad(`"${text}" is not a conversion. Write how many secondary units make one, like 10.`),
  rate(text) {
    const gst = readRate(text)
    return gst ? { gst } : bad(`"${text}" is not a GST rate.`)
  },
}
const ledger = (nature, field) => (text, { choices }) => {
  const found = choices.ledgers.find((row) => row.nature === nature && keyOf(row.name) === keyOf(text))
  return found ? { [field]: found.id } : bad(`There is no ${nature} ledger "${text}". Add it first.`)
}
READERS.income = ledger('income', 'income_ledger_id')
READERS.expense = ledger('expense', 'expense_ledger_id')

const kindOf = (text) => (/^(goods?|products?|items?)$/i.test(text) ? 'goods' : /^services?$/i.test(text) ? 'service' : null)
const isBlank = (text) => /^(-+|n\/a|null|nil)?$/i.test(text)
export const sameItem = (form, other) => JSON.stringify(formToItem(form)) === JSON.stringify(formToItem(other))

/**
 * Decides what each row of a file does, before anything is saved. `columns` is
 * { [key]: header }, `existing` every item with its prices, `update` whether to change
 * those already there, `kind` what a row without a type is. Empty cells never change
 * anything. Returns [{ name, action: 'add' | 'update' | 'same' | 'skip', reason, form, original }].
 */
export function planItems({ rows, columns, existing, choices, update, kind }) {
  const byName = new Map(existing.map((item) => [keyOf(item.name), item]))
  const seen = new Set()
  return rows.map((row) => {
    const cells = {}
    for (const { key, kind: cell } of COLUMNS) {
      const text = columns[key] ? asText(row[columns[key]]).trim() : ''
      // "Nil" and "N/A" are rates of GST, and nothing anywhere else.
      if (text && (key === 'name' || (cell === 'rate' ? !/^-+$/.test(text) : !isBlank(text)))) cells[key] = text
    }
    const name = squash(cells.name)
    const skip = (reason) => ({ name, action: 'skip', reason })
    if (!name) return { ...skip('No item name.'), name: squash(Object.values(row).find((cell) => squash(cell))) }
    if (seen.has(keyOf(name))) return skip('The same name is in an earlier row.')
    seen.add(keyOf(name))
    const original = byName.get(keyOf(name)) || null
    if (original && !update) return skip('Already in the list.')

    const saved = itemToForm(original)
    const problems = []
    // An item that is there keeps its own spelling.
    let form = original ? { ...saved } : { ...saved, ...newItem(choices), name, kind }
    const price = { ...form.prices[0] }
    if (cells.kind) {
      const type = kindOf(cells.kind)
      if (type) form.kind = type
      else problems.push(`"${cells.kind}" is not a type. Use Goods or Service.`)
    }
    for (const { key, kind: cell } of COLUMNS) {
      if (!(key in cells) || key === 'name' || key === 'kind') continue
      if (cell === 'price') price[key] = numberIn(cells[key])
      else if (cell === 'discount') {
        price[key] = numberIn(cells[key]).replace('%', '')
        price[`${key}_percent`] = cells[key].includes('%')
      } else {
        const { problem, ...fields } = READERS[cell](cells[key], { field: key, choices })
        if (problem) problems.push(problem)
        form = { ...form, ...fields }
      }
    }
    form.prices = [price, form.prices[1]]
    if (cells.second_unit_id && !original?.second_unit_id) {
      form = { ...form, second_prices_worked_out: true, unit_parts: form.unit_parts || '1', second_unit_parts: form.second_unit_parts || '1' }
    }
    const found = [...new Set([...problems, ...Object.values(itemProblems(form))])]
    if (found.length) return skip(found.slice(0, 3).join(' '))
    const same = Boolean(original) && sameItem(form, saved)
    return { name, action: !original ? 'add' : same ? 'same' : 'update', reason: same ? 'Nothing to change.' : '', form, original }
  })
}
