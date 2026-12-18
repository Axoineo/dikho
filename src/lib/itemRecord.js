// Rules for items, their units and prices that need no browser and no database.
// The database checks the same again (20261217210000_items.sql).
import { formatCount, formatDisplayDate, formatRupees } from './format.js'
import { isWithin } from './ledgerRecord.js'

export const ITEM_NAME_MAX = 1000
export const SKU_MAX = 50
export const DESCRIPTION_MAX = 5000
export const MAX_MORE_IMAGES = 4
export const KINDS = [{ value: 'goods', label: 'Goods' }, { value: 'service', label: 'Service' }]
export const DECIMALS = [0, 1, 2, 3, 4]

// HisabKitab's list. A rate that is not a number is the kind of supply instead.
const NO_RATE = { na: 'NA', exempt: 'Exempt', no_supply: 'No supply' }
const RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 13.8, 18, 28, 40]
export const GST_RATES = [
  ...Object.entries(NO_RATE).map(([value, label]) => ({ value, label })),
  ...RATES.map((rate) => ({ value: String(rate), label: `${rate}%` })),
]

/** One choice of the GST list from the two columns that hold it, and back. */
export const gstChoice = (row) => (row.gst_type === 'taxable' ? String(Number(row.gst_rate)) : row.gst_type || '')
const gstColumns = (choice) => (choice in NO_RATE ? { gst_type: choice, gst_rate: null } : { gst_type: choice ? 'taxable' : null, gst_rate: choice ? Number(choice) : null })
export const gstLabel = (choice) => NO_RATE[choice] || (choice ? `${choice}%` : '')

/** The prices of one unit, as they stand in the table of the form. */
export const PRICES = [
  { key: 'mrp', discount: 'mrp_discount', label: 'MRP', goodsOnly: true },
  { key: 'sale_price', discount: 'sale_discount', label: 'Sale price', withGst: 'sale_with_gst' },
  { key: 'purchase_price', discount: 'purchase_discount', label: 'Purchase price', withGst: 'purchase_with_gst' },
]
export const pricesOf = (kind) => PRICES.filter((price) => !price.goodsOnly || kind === 'goods')

const squash = (text) => String(text ?? '').trim().replace(/\s+/g, ' ')
const keyOf = (text) => squash(text).toLowerCase()
export const unitLabel = (unit) => (unit ? `${unit.code} - ${unit.name}` : '')

/** A number someone typed, or null when empty, or NaN when it is not one. Takes 1,50,000.50. */
export function readNumber(text, decimals = 4) {
  const plain = String(text ?? '').replace(/[,\s₹%]/g, '')
  if (!plain) return null
  // Without decimals a whole number only: {1,0} is no pattern at all.
  const pattern = decimals > 0 ? new RegExp(`^\\d{1,12}(\\.\\d{1,${decimals}})?$`) : /^\d{1,12}$/
  return pattern.test(plain) ? Number(plain) : NaN
}
/** 12.5000 → "12.5": a stored number as someone would type it. */
const plain = (value) => (value === null || value === undefined ? '' : String(Number(value)))

/** Rounded half away from zero at so many decimals, as the database does. */
export function roundTo(value, decimals) {
  const scaled = Math.abs(value) * 10 ** decimals
  // 1.005 * 100 is 100.49999999999999.
  return (Math.sign(value) * Math.round(scaled + scaled * Number.EPSILON * 2)) / 10 ** decimals
}

const blankPrice = () => Object.fromEntries(PRICES.flatMap(({ key, discount }) => [[key, ''], [discount, ''], [`${discount}_percent`, false]]))
function priceToForm(row) {
  const form = blankPrice()
  for (const { key, discount } of PRICES) {
    form[key] = plain(row?.[key])
    form[discount] = plain(row?.[discount])
    form[`${discount}_percent`] = Boolean(row?.[`${discount}_percent`])
  }
  return form
}

/** What a new item starts with: HisabKitab's own defaults. */
export function newItem({ groups, units, ledgers }) {
  const named = (nature, name) => {
    const of = ledgers.filter((ledger) => ledger.nature === nature && ledger.active)
    return (of.find((ledger) => keyOf(ledger.name) === name) || (of.length === 1 ? of[0] : null))?.id ?? null
  }
  return {
    group_id: groups.find((group) => group.built_in)?.id ?? null,
    unit_id: units.find((unit) => unit.built_in && unit.name === 'PIECES')?.id ?? null,
    income_ledger_id: named('income', 'sale'),
    expense_ledger_id: named('expense', 'purchase'),
  }
}

const SWITCHES = ['reverse_charge', 'sale_with_gst', 'purchase_with_gst', 'second_prices_worked_out', 'income_in_second', 'expense_in_second', 'reorder_in_second', 'opening_in_second', 'opening_with_gst']
const CHOICES = ['group_id', 'unit_id', 'second_unit_id', 'income_ledger_id', 'expense_ledger_id']
// [column, label, decimals]
const NUMBERS = [['unit_parts', 'Conversion', 6], ['second_unit_parts', 'Conversion', 6], ['cess_rate', 'GST cess rate', 2], ['reorder_level', 'Re-order level', 4], ['opening_quantity', 'Quantity', 4], ['opening_rate', 'Rate', 4]]

export function itemToForm(row) {
  const price = (second) => priceToForm(row?.item_prices?.find((item) => item.second_unit === second))
  return {
    kind: row?.kind || 'goods',
    name: row?.name || '',
    description: row?.description || '',
    active: row?.active ?? true,
    ...Object.fromEntries(CHOICES.map((key) => [key, row?.[key] ?? null])),
    ...Object.fromEntries(NUMBERS.map(([key]) => [key, plain(row?.[key])])),
    ...Object.fromEntries(SWITCHES.map((key) => [key, Boolean(row?.[key])])),
    quantity_decimals: row?.quantity_decimals ?? 2,
    rate_decimals: row?.rate_decimals ?? 2,
    gst_applicable: row?.gst_applicable ?? true,
    gst: row ? gstChoice(row) : '',
    hsn_code: row?.hsn_code || '',
    sku: row?.sku || '',
    has_reorder: row?.reorder_level !== null && row?.reorder_level !== undefined,
    prices: [price(false), price(true)],
  }
}

/** The second unit's price, worked out from the first: 1 PCS = 10 BAG, so a BAG costs a tenth. */
export function workedOut(form) {
  const [parts, secondParts] = [readNumber(form.unit_parts, 6), readNumber(form.second_unit_parts, 6)]
  const first = form.prices[0]
  const convert = (text) => {
    const value = readNumber(text)
    return value === null || !(value >= 0) || !parts || !secondParts ? '' : String(roundTo((value * parts) / secondParts, form.rate_decimals))
  }
  return Object.fromEntries(PRICES.flatMap(({ key, discount }) => {
    const percent = first[`${discount}_percent`]
    return [[key, convert(first[key])], [discount, percent ? first[discount] : convert(first[discount])], [`${discount}_percent`, percent]]
  }))
}

/** { item, prices } as save_item() takes them. What does not apply is left empty. */
export function formToItem(form) {
  const goods = form.kind === 'goods'
  const two = Boolean(form.second_unit_id)
  const numbers = Object.fromEntries(NUMBERS.map(([key, , decimals]) => [key, readNumber(form[key], decimals)]))
  const price = (values, second) => ({
    second_unit: second,
    ...Object.fromEntries(pricesOf(form.kind).flatMap(({ key, discount }) => [
      [key, readNumber(values[key])], [discount, readNumber(values[discount])], [`${discount}_percent`, values[`${discount}_percent`]],
    ])),
  })
  return {
    item: {
      kind: form.kind,
      name: squash(form.name),
      description: form.description.trim() || null,
      active: form.active,
      ...Object.fromEntries(CHOICES.map((key) => [key, form[key]])),
      ...numbers,
      ...Object.fromEntries(SWITCHES.map((key) => [key, form[key]])),
      ...(two ? {} : { unit_parts: null, second_unit_parts: null, second_prices_worked_out: false, income_in_second: false, expense_in_second: false, reorder_in_second: false, opening_in_second: false }),
      quantity_decimals: form.quantity_decimals,
      rate_decimals: form.rate_decimals,
      gst_applicable: form.gst_applicable,
      ...(form.gst_applicable ? gstColumns(form.gst) : { gst_type: null, gst_rate: null }),
      hsn_code: (form.gst_applicable && form.hsn_code.trim()) || null,
      cess_rate: form.gst_applicable ? numbers.cess_rate : null,
      reverse_charge: form.gst_applicable && form.reverse_charge,
      sku: (goods && form.sku.trim()) || null,
      reorder_level: goods && form.has_reorder ? numbers.reorder_level : null,
      opening_quantity: goods ? numbers.opening_quantity : null,
      opening_rate: goods ? numbers.opening_rate : null,
    },
    prices: [price(form.prices[0], false), ...(two ? [price(form.second_prices_worked_out ? workedOut(form) : form.prices[1], true)] : [])],
  }
}

/** What is wrong, by field; a price is `0.sale_price` or `1.sale_price`. */
export function itemProblems(form) {
  const problems = {}
  const { item, prices } = formToItem(form)
  const what = form.kind === 'service' ? 'service' : 'item'
  if (!item.name) problems.name = `Enter the ${what} name.`
  else if (item.name.length > ITEM_NAME_MAX) problems.name = `Use at most ${formatCount(ITEM_NAME_MAX)} characters.`
  if (!item.group_id) problems.group_id = 'Choose the category.'
  if (!item.unit_id) problems.unit_id = 'Choose the unit.'
  if (item.second_unit_id) {
    if (item.second_unit_id === item.unit_id) problems.second_unit_id = 'Choose another unit than the primary one.'
    if (!(item.unit_parts > 0) || !(item.second_unit_parts > 0)) problems.conversion = 'Enter how many of each make the same amount.'
  }
  if (item.gst_applicable && !item.gst_type) problems.gst = 'Choose the GST rate.'
  if (item.hsn_code && !/^\d{1,8}$/.test(item.hsn_code)) problems.hsn_code = `${form.kind === 'service' ? 'A SAC' : 'An HSN'} code has up to 8 digits.`
  if (item.sku && item.sku.length > SKU_MAX) problems.sku = `Use at most ${SKU_MAX} characters.`
  if (item.description && item.description.length > DESCRIPTION_MAX) problems.description = `Use at most ${formatCount(DESCRIPTION_MAX)} characters.`
  if (!item.income_ledger_id) problems.income_ledger_id = 'Choose the income ledger.'
  if (!item.expense_ledger_id) problems.expense_ledger_id = 'Choose the expense ledger.'
  for (const [key, label, decimals] of NUMBERS) {
    if (Number.isNaN(item[key]) && !key.endsWith('unit_parts')) problems[key] = `${label}: enter a number with at most ${decimals} decimals.`
  }
  if (item.cess_rate > 1000) problems.cess_rate = 'A cess rate is at most 1000%.'
  if (form.kind === 'goods' && form.has_reorder && item.reorder_level === null) problems.reorder_level = 'Enter the re-order level, or turn it off.'
  prices.forEach((price, index) => {
    if (index && form.second_prices_worked_out) return
    for (const { key, discount } of pricesOf(form.kind)) {
      if (Number.isNaN(price[key])) problems[`${index}.${key}`] = 'Enter a price with at most 4 decimals.'
      if (Number.isNaN(price[discount])) problems[`${index}.${discount}`] = 'Enter a discount with at most 4 decimals.'
      else if (price[`${discount}_percent`] && price[discount] > 100) problems[`${index}.${discount}`] = 'A discount is at most 100%.'
      else if (!price[`${discount}_percent`] && price[discount] > (price[key] ?? Infinity)) problems[`${index}.${discount}`] = 'The discount is more than the price.'
    }
  })
  return problems
}

/** A form for a copy: without the SKU and the opening stock, and not under the same name. */
export const copyOf = (form) => ({ ...form, name: `${form.name.slice(0, ITEM_NAME_MAX - 7)} (copy)`, sku: '', opening_quantity: '', opening_rate: '' })

/* ── The list ───────────────────────────────────────────────────────────── */

const number = (value) => (value === null || value === undefined ? null : Number(value))
const numberText = (value) => (value === null ? '' : value.toLocaleString('en-IN', { maximumFractionDigits: 4 }))
const money = (value) => (value === null ? '' : formatRupees(value))
const priceText = (row, unit, kind) => (row ? pricesOf(kind).filter(({ key }) => number(row[key]) !== null).map(({ key, label }) => `${label} ${money(number(row[key]))}`).join(', ') : '')

/**
 * Every column the list can show, in HisabKitab's order. `standard`: shown until someone
 * chooses. `text` is what is searched and shown, `value` what is sorted by.
 */
export const ITEM_COLUMNS = [
  { key: 'name', head: 'Item name', width: 240, standard: true },
  { key: 'group', head: 'Group', width: 150, standard: true },
  { key: 'kind', head: 'Type', width: 96, standard: true, text: (row) => (row.kind === 'service' ? 'Service' : 'Goods') },
  { key: 'unit', head: 'Unit', width: 90, standard: true },
  { key: 'description', head: 'Description', width: 200, standard: true },
  { key: 'gstApplies', head: 'GST applicable', width: 124, standard: true },
  { key: 'reverseCharge', head: 'Reverse charge', width: 128, standard: true },
  { key: 'gst', head: 'GST rate', width: 96, standard: true, value: (row) => (row.gst_type === 'taxable' ? Number(row.gst_rate) : -1), text: (row) => gstLabel(gstChoice(row)) },
  { key: 'mrp', head: 'MRP', width: 110, standard: true, money: true },
  { key: 'cess', head: 'GST cess rate', width: 118, standard: true, value: (row) => number(row.cess_rate), text: (row) => (row.cess_rate === null ? '' : `${Number(row.cess_rate)}%`) },
  { key: 'hsn', head: 'HSN/SAC code', width: 120, standard: true, mono: true, text: (row) => row.hsn_code },
  { key: 'income', head: 'Income ledger', width: 140, standard: true },
  { key: 'expense', head: 'Expense ledger', width: 140, standard: true },
  { key: 'openingQuantity', head: 'Opening stock', width: 124, standard: true, number: true },
  { key: 'openingValue', head: 'Opening stock value', width: 160, money: true },
  { key: 'created', head: 'Added on', width: 112, standard: true, value: (row) => row.created_at || '', text: (row) => formatDisplayDate(row.created_at) },
  { key: 'sku', head: 'SKU / barcode', width: 130, mono: true },
  { key: 'salePrice', head: 'Sale price', width: 118, standard: true, money: true },
  { key: 'purchasePrice', head: 'Purchase price', width: 124, money: true },
  { key: 'prices', head: 'Primary unit prices', width: 260 },
  { key: 'secondUnit', head: 'Secondary unit', width: 124 },
  { key: 'conversion', head: 'Conversion', width: 150 },
  { key: 'secondPrices', head: 'Secondary unit prices', width: 260 },
]
export const STANDARD_COLUMNS = ITEM_COLUMNS.filter((column) => column.standard).map((column) => column.key)

const textOf = (column, row) => {
  if (column.text) return column.text(row) || ''
  const value = row[column.key]
  return column.money ? money(value) : column.number ? numberText(value) : value || ''
}
export const cellText = textOf

/** What the list shows of one item. */
export function itemRow(row, { groups, units, ledgers }) {
  const unit = units.find((item) => item.id === row.unit_id)
  const second = units.find((item) => item.id === row.second_unit_id)
  const price = (isSecond) => row.item_prices?.find((item) => item.second_unit === isSecond)
  const quantity = number(row.opening_quantity)
  return {
    ...row,
    group: groups.find((group) => group.id === row.group_id)?.name || '',
    unit: unit?.code || '',
    gstApplies: row.gst_applicable ? 'Yes' : 'No',
    reverseCharge: row.reverse_charge ? 'Yes' : 'No',
    mrp: number(price(false)?.mrp),
    salePrice: number(price(false)?.sale_price),
    purchasePrice: number(price(false)?.purchase_price),
    prices: priceText(price(false), unit, row.kind),
    income: ledgers.find((ledger) => ledger.id === row.income_ledger_id)?.name || '',
    expense: ledgers.find((ledger) => ledger.id === row.expense_ledger_id)?.name || '',
    openingQuantity: quantity,
    openingValue: openingValue(row),
    secondUnit: second?.code || '',
    conversion: second ? `${plain(row.unit_parts)} ${unit?.code || ''} = ${plain(row.second_unit_parts)} ${second.code}` : '',
    secondPrices: priceText(price(true), second, row.kind),
  }
}

/** What the opening stock is worth, without GST. Null without a quantity or a rate. */
export function openingValue(row) {
  const [quantity, rate] = [number(row.opening_quantity), number(row.opening_rate)]
  if (quantity === null || rate === null) return null
  const tax = row.opening_with_gst && row.gst_type === 'taxable' ? Number(row.gst_rate) : 0
  return roundTo((quantity * rate) / (1 + tax / 100), 2)
}

export const NO_ITEM_FILTERS = { search: '', status: '', kind: '', group: '', columns: {} }
// 1500 finds ₹1,500.00.
const loose = (text) => keyOf(text).replace(/[,₹]/g, '')
const SEARCHED = ['name', 'group', 'sku', 'hsn', 'description']
const columnOf = (key) => ITEM_COLUMNS.find((column) => column.key === key)

/** The rows that match everything asked for. */
export function narrowItems(rows, filters, groups) {
  const search = loose(filters.search)
  const columns = Object.entries(filters.columns).map(([key, text]) => [columnOf(key), loose(text)]).filter(([, text]) => text)
  return rows.filter((row) => (!search || SEARCHED.some((key) => loose(textOf(columnOf(key), row)).includes(search)))
    && columns.every(([column, text]) => loose(textOf(column, row)).includes(text))
    && (!filters.status || row.active === (filters.status === 'active'))
    && (!filters.kind || row.kind === filters.kind)
    && (!filters.group || isWithin(groups, row.group_id, Number(filters.group))))
}

/** `sort` is { column, ascending }, or null for by name. What is empty comes last. */
export function sortItems(rows, sort) {
  const { column, ascending } = sort || { column: 'name', ascending: true }
  const of = columnOf(column)
  const read = (row) => (column === 'active' ? Number(!row.active) : of.value ? of.value(row) : of.money || of.number ? row[column] : textOf(of, row))
  const sign = ascending ? 1 : -1
  const words = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base', numeric: true })
  const isEmpty = (value) => value === null || value === ''
  return [...rows].sort((a, b) => {
    const [left, right] = [read(a), read(b)]
    if (isEmpty(left) !== isEmpty(right)) return isEmpty(left) ? 1 : -1
    const order = typeof left === 'string' ? words(left, String(right)) : left - right
    return order * sign || words(a.name, b.name) || a.id - b.id
  })
}

/* ── Units ──────────────────────────────────────────────────────────────── */

/** What is wrong with a unit someone adds: { name, code, gst_unit_id }. */
export function unitProblems(form) {
  const problems = {}
  if (!squash(form.name)) problems.name = 'Enter the unit name.'
  if (!squash(form.code)) problems.code = 'Enter the unit code.'
  if (!form.gst_unit_id) problems.gst_unit_id = 'Choose the standard unit for GST.'
  return problems
}
/** The units a GST return knows: those another unit can be reported as. */
export const standardUnits = (units) => units.filter((unit) => unit.built_in && !unit.gst_unit_id)
