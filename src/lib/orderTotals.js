// What an order adds up to, the way HisabKitab works it out: every line and every charge
// is rounded to the paisa on its own, and only then added up. save_order() in
// 20261218120000_orders.sql does the same again and stores its own result, so this is
// what the form shows before saving. tests/order-totals.test.js and
// supabase/tests/orders.sql hold the two to the same figures.

/** How the tax is split: `rate` parts of 100 go to these columns. */
const SPLITS = {
  'Intra-State': ['cgst_amount', 'sgst_amount'],
  'Inter-State': ['igst_amount'],
  'Union Territory': ['cgst_amount', 'utgst_amount'],
}
const TAXES = ['cgst_amount', 'sgst_amount', 'igst_amount', 'utgst_amount']

// Four decimals are as many as any quantity, price or rate has.
const SCALE = 10000n
const whole = (value) => BigInt((Number(value) || 0).toFixed(4).replace('.', ''))

/**
 * Multiplies `factors`, divides by `divisor` and rounds to `places` decimals (the paisa),
 * half away from zero, as numeric does in the database. With whole numbers: 1.005 * 100
 * is not 100.5 otherwise.
 */
export function paise(factors, divisor = 1, places = 2) {
  const unit = 10n ** BigInt(places)
  let top = factors.reduce((product, factor) => product * whole(factor), 1n) * unit
  let under = whole(divisor) * SCALE ** BigInt(factors.length - 1)
  if (under === 0n) return 0
  if (under < 0n) { top = -top; under = -under }
  const size = top < 0n ? -top : top
  const rounded = Number((size * 2n + under) / (under * 2n)) / Number(unit)
  return top < 0n && rounded ? -rounded : rounded
}
/** Adds amounts of whole paise without collecting 0.1 + 0.2 errors. */
export const addUp = (amounts) => amounts.reduce((sum, amount) => sum + Math.round(amount * 100), 0) / 100

/** A price with tax in it, without: 100 at 18% is 84.75. */
const withoutTax = (price, rate) => paise([price, 100], 100 + rate)

function taxOn(amount, rate, gstType) {
  const split = SPLITS[gstType] || SPLITS['Intra-State']
  const taxes = Object.fromEntries(TAXES.map((key) => [key, split.includes(key) ? paise([amount, rate], 100 * split.length) : 0]))
  return { ...taxes, tax_amount: addUp(Object.values(taxes)) }
}

/**
 * One line. `quantity` null: the amount stands on its own, as in the amounts-only layout.
 * `gst_rate` is a number, or null where no GST applies. An invoice line can have a
 * discount, as in HisabKitab: 'amount' off each unit, 'percent' of the price, or 'total'
 * off the line. One on the unit comes off before tax is taken out of the price.
 */
export function lineAmounts({ quantity, unit_price: price, gst_rate: rate, cess_rate: cessRate, discount_kind: kind, discount_value: off }, { withTax, gstType }) {
  const count = quantity ?? 1
  let taxable
  if (kind === 'total' && off) {
    const value = paise([count, price], 1, 4) - (Number(off) || 0)
    taxable = withTax && rate ? paise([value, 100], 100 + rate) : paise([value])
  } else {
    const unit = kind === 'amount' && off ? (Number(price) || 0) - Number(off) : kind === 'percent' && off ? paise([price, 100 - Number(off)], 100, 4) : Number(price) || 0
    const net = withTax && rate ? withoutTax(unit, rate) : unit
    taxable = paise([count, net])
  }
  const taxes = taxOn(taxable, rate || 0, gstType)
  return { taxable_amount: taxable, ...taxes, after_tax_amount: addUp([taxable, taxes.tax_amount]), cess_amount: paise([taxable, cessRate || 0], 100) }
}

const ROUND = {
  none: (total) => total,
  down: (total) => Math.floor(total),
  up: (total) => Math.ceil(total),
  // Half a rupee goes away from zero.
  normal: (total) => Math.sign(total) * Math.floor(Math.abs(total) + 0.5),
}

/**
 * The whole order.
 * - `lines`: as lineAmounts() takes them.
 * - `charges`: { value, is_percent, gst_rate }; a percentage is of what the lines come to.
 * - `adjustments` ("Add / less"): { value, is_percent, base }, where `base` is
 *   'taxable_and_gst' (with cess), 'taxable' or 'gross' (the lines alone). No GST on these.
 * - `cess` and `roundOff`: what was typed instead of what is worked out, or null.
 */
export function orderTotals({ lines, charges = [], adjustments = [], withTax = false, gstType, cess = null, roundMethod = 'normal', roundOff = null }) {
  const rows = lines.map((line) => lineAmounts(line, { withTax, gstType }))
  const gross = addUp(rows.map((row) => row.taxable_amount))
  const extra = charges.map(({ value, is_percent: percent, gst_rate: rate }) => {
    const amount = percent ? paise([gross, value], 100) : paise([value])
    return { amount, ...taxOn(amount, rate || 0, gstType) }
  })
  const chargesTotal = addUp(extra.map((row) => row.amount))
  const subTotal = addUp([gross, chargesTotal])
  const taxes = Object.fromEntries(TAXES.map((key) => [key.replace('_amount', '_total'), addUp([...rows, ...extra].map((row) => row[key]))]))
  const gst = addUp(Object.values(taxes))
  const cessAmount = cess ?? addUp(rows.map((row) => row.cess_amount))
  const base = { gross, taxable: subTotal, taxable_and_gst: addUp([subTotal, gst, cessAmount]) }
  const added = adjustments.map(({ value, is_percent: percent, base: of }) => (percent ? paise([base[of] ?? base.taxable_and_gst, value], 100) : paise([value])))
  const adjustmentTotal = addUp(added)
  const before = addUp([base.taxable_and_gst, adjustmentTotal])
  const off = roundOff ?? addUp([(ROUND[roundMethod] || ROUND.none)(before), -before])
  return {
    lines: rows,
    charges: extra,
    adjustments: added,
    gross,
    charges_total: chargesTotal,
    sub_total: subTotal,
    ...taxes,
    cess_amount: cessAmount,
    tax_total: addUp([gst, cessAmount]),
    adjustment_total: adjustmentTotal,
    round_off: off,
    total: addUp([before, off]),
  }
}

/** GST by HSN/SAC code and rate, as the summary under an invoice lists it: lines and charges. */
export function taxSummary(rows) {
  const groups = new Map()
  for (const row of rows) {
    const key = `${row.hsn_code || ''} ${row.gst_rate ?? ''}`
    const group = groups.get(key) || { hsn_code: row.hsn_code || '', gst_rate: row.gst_rate ?? null, rows: [] }
    group.rows.push(row)
    groups.set(key, group)
  }
  return [...groups.values()].map(({ rows: own, ...group }) => ({
    ...group,
    ...Object.fromEntries(['taxable_amount', ...TAXES, 'tax_amount'].map((key) => [key, addUp(own.map((row) => Number(row[key]) || 0))])),
  }))
}
