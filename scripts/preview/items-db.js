// The preview's stand-in for supabase/migrations/20261217210000_items.sql: units, item
// groups and items. It copies the rules, not the SQL; the SQL itself is tested by
// supabase/tests/items.sql.
import { workedOut, itemToForm } from '../../src/lib/itemRecord.js'

const UNITS = [
  ['BAGS', 'BAG'], ['BOXES', 'BOX'], ['KILOGRAMS', 'KGS'], ['KILOMETER', 'KME'], ['KILOMETRE', 'KME'], ['NUMBERS', 'NOS'], ['OTHERS', 'OTH'],
  ['PIECES', 'PCS'], ['SQUARE FEET', 'SQF'], ['UNITS', 'UNT'], ['DAYS', 'DAY', 7], ['MONTH', 'MTH', 7],
]
const key = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase()
const TABLE_NAMES = ['items', 'item_units', 'item_groups', 'item_images', 'item_prices']

export function itemsStandIn({ TABLES, can, newId, reply, fail, old }) {
  const units = UNITS.map(([name, code, gst], index) => ({ id: index + 1, name, code, built_in: true, gst_unit_id: gst ?? null }))
  const groups = [
    { id: 1, name: 'Default Group', parent_id: null, built_in: true },
    { id: 2, name: 'Outdoor', parent_id: 1, built_in: false },
    { id: 3, name: 'Hoardings', parent_id: 2, built_in: false },
  ]
  const sale = { id: 901, name: 'Sale', group_id: TABLES.ledger_groups.find((group) => group.code === 'income').id }
  const purchase = { id: 902, name: 'Purchase', group_id: TABLES.ledger_groups.find((group) => group.code === 'expense').id }
  TABLES.ledgers.push(...[sale, purchase].map((row) => ({ ...TABLES.ledgers[2], ...row, opening_balance: 0, active: true })))

  const blank = {
    kind: 'goods', group_id: 1, description: null, active: true, unit_id: 8, second_unit_id: null, unit_parts: null, second_unit_parts: null, quantity_decimals: 2, rate_decimals: 2,
    gst_applicable: true, gst_type: 'taxable', gst_rate: 18, hsn_code: null, cess_rate: null, reverse_charge: false, sale_with_gst: false, purchase_with_gst: false, second_prices_worked_out: false,
    income_ledger_id: 901, expense_ledger_id: 902, income_in_second: false, expense_in_second: false, sku: null, reorder_level: null, reorder_in_second: false,
    opening_quantity: null, opening_in_second: false, opening_rate: null, opening_with_gst: false,
  }
  const price = (values, second = false) => ({ second_unit: second, mrp: null, mrp_discount: null, mrp_discount_percent: false, sale_price: null, sale_discount: null, sale_discount_percent: false, purchase_price: null, purchase_discount: null, purchase_discount_percent: false, ...values })
  const items = [
    { ...blank, id: 1, name: 'Flex banner 10x8', group_id: 2, sku: 'FLEX-10X8', hsn_code: '4911', second_unit_id: 9, unit_parts: 1, second_unit_parts: 80, second_prices_worked_out: true, opening_quantity: 12.5, opening_rate: 900, reorder_level: 5, item_prices: [price({ mrp: 1500, sale_price: 1200, sale_discount: 5, sale_discount_percent: true, purchase_price: 900 }), price({ mrp: 18.75, sale_price: 15, sale_discount: 5, sale_discount_percent: true, purchase_price: 11.25 }, true)] },
    { ...blank, id: 2, name: 'Hoarding on Ring Road, 20 by 10 feet, front lit, a month', kind: 'service', group_id: 3, unit_id: 12, hsn_code: '998361', description: 'One month on site', item_prices: [price({ sale_price: 45000, purchase_price: 30000 })] },
    { ...blank, id: 3, name: 'Printed brochure', gst_type: 'exempt', gst_rate: null, active: false, item_prices: [price({ sale_price: 12.5 })] },
    { ...blank, id: 4, name: 'Refundable deposit', kind: 'service', gst_applicable: false, gst_type: null, gst_rate: null, item_prices: [price({})] },
    ...Array.from({ length: 26 }, (_, index) => ({ ...blank, id: 10 + index, name: `Standee ${index + 1}`, sku: `STD-${index + 1}`, gst_rate: index % 2 ? 12 : 18, item_prices: [price({ sale_price: 500 + index * 10 })] })),
  ].map((row, index) => ({ ...row, created_at: `2026-12-${String(1 + (index % 16)).padStart(2, '0')}T06:30:00Z` }))
  const images = []
  Object.assign(TABLES, { items, item_units: units, item_groups: groups, item_images: images, item_prices: [] })

  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  const denied = () => fail(403, '42501', 'new row violates row-level security policy')
  const natureOf = (ledger) => TABLES.ledger_groups.find((group) => group.id === ledger.group_id)?.nature
  const whole = (row) => ({ ...row, item_images: images.filter((image) => image.item_id === row.id) })

  function writeNamed(rows, noun, what, used, method, matched, body) {
    const may = can(`items.${{ POST: 'create', PATCH: 'edit', DELETE: 'delete' }[method]}`)
    if (!may) return method === 'POST' ? denied() : reply([])
    const row = matched[0]
    if (method !== 'POST' && !row) return reply([])
    if (row?.built_in) return refuse(`The ${noun} "${row.name}" is built in, so it cannot be ${method === 'DELETE' ? 'deleted' : 'changed'}.`, 403)
    if (method === 'DELETE') {
      if (used(row)) return refuse(`The ${noun} "${row.name}" ${what}, so it cannot be deleted.`)
      rows.splice(rows.indexOf(row), 1)
      return reply([row])
    }
    const next = { built_in: false, ...row, ...(Array.isArray(body) ? body[0] : body), id: row?.id ?? newId() }
    if (next.code) next.code = next.code.toUpperCase()
    if (rows.some((item) => item !== row && key(item.name) === key(next.name))) return refuse(`A ${noun} with this name already exists.`)
    if (row) Object.assign(row, next)
    else rows.push(next)
    return reply([next])
  }

  function write(table, method, matched, body) {
    if (table === 'item_units') return writeNamed(units, 'unit', 'is used by items', (row) => items.some((item) => [item.unit_id, item.second_unit_id].includes(row.id)), method, matched, body)
    if (table === 'item_groups') return writeNamed(groups, 'group', 'has items or groups in it', (row) => items.some((item) => item.group_id === row.id) || groups.some((item) => item.parent_id === row.id), method, matched, body)
    if (table === 'item_images') {
      if (!can('items.create') && !can('items.edit')) return method === 'POST' ? denied() : reply([])
      if (method === 'DELETE') {
        matched.forEach((row) => images.splice(images.indexOf(row), 1))
        return reply(matched)
      }
      const row = (Array.isArray(body) ? body : [body])[0]
      if (row.is_main && images.some((image) => image.item_id === row.item_id && image.is_main)) return refuse('This item already has a main image.')
      const next = { ...row, id: newId() }
      images.push(next)
      return reply([next], { status: 201 })
    }
    if (table !== 'items') return null
    if (method === 'PATCH') {
      if (!can('items.edit')) return reply([])
      matched.forEach((row) => Object.assign(row, body))
      return reply(matched)
    }
    if (method === 'DELETE') {
      if (!can('items.delete')) return reply([])
      matched.forEach((row) => items.splice(items.indexOf(row), 1))
      for (let i = images.length - 1; i >= 0; i -= 1) if (matched.some((row) => row.id === images[i].item_id)) images.splice(i, 1)
      return reply(matched)
    }
    return null
  }

  function save({ p_id: id, p_item: item, p_prices: prices }) {
    const row = id && items.find((one) => one.id === id)
    if (window.__crmFail === 'network') throw new TypeError('Failed to fetch')
    if (window.__crmFail === 'save') return refuse('The database is busy. Try again.')
    if (!can(id ? 'items.edit' : 'items.create')) return refuse(`You do not have permission to ${id ? 'edit' : 'add'} items.`, 403)
    if (id && !row) return refuse('This item was removed, so it could not be saved.', 404)
    if (items.some((one) => one !== row && key(one.name) === key(item.name))) return refuse('An item with this name already exists.')
    if (item.sku && items.some((one) => one !== row && key(one.sku) === key(item.sku))) return refuse('Another item already has this SKU.')
    const next = { ...blank, created_at: new Date().toISOString(), ...row, ...item, id: id || newId() }
    next.item_prices = prices.map((one) => price(one, one.second_unit))
    if (next.second_prices_worked_out) {
      const { item_prices: [first] } = next
      const worked = workedOut(itemToForm(next))
      next.item_prices = [first, price(Object.fromEntries(Object.entries(worked).map(([name, value]) => [name, value === '' ? null : typeof value === 'string' ? Number(value) : value])), true)]
    }
    if (row) Object.assign(row, next)
    else items.push(next)
    return reply(whole(next))
  }

  return {
    /** Before a request to these tables: why not, or null. */
    before: (table) => (old && [...TABLE_NAMES, 'item_ledgers', 'save_item'].includes(table)
      ? fail(404, table.startsWith('item_l') || table === 'save_item' ? 'PGRST202' : 'PGRST205', `Could not find 'public.${table}' in the schema cache`) : null),
    read: (table, rows) => (!TABLE_NAMES.includes(table) ? rows : !can('items.view') ? [] : table === 'items' ? rows.map(whole) : rows),
    write,
    rpc: {
      save_item: save,
      item_ledgers(params) {
        if (!can('items.view')) return refuse('You do not have permission to view items.', 403)
        const offset = Number(params.get('offset') || 0)
        return reply(TABLES.ledgers.map((row) => ({ id: row.id, name: row.name, nature: natureOf(row), active: row.active }))
          .filter((row) => ['income', 'expense'].includes(row.nature)).sort((a, b) => a.name.localeCompare(b.name)).slice(offset, offset + Number(params.get('limit') || 1000)))
      },
    },
  }
}
