// The preview's stand-in for supabase/migrations/20261218120000_orders.sql: get_order,
// save_order, set_order_state, order_choices and the tables beside them. It copies the
// rules, not the SQL; the SQL itself is tested by supabase/tests/orders.sql, and its
// amounts against orderTotals.js by 5,000 random orders.
import { orderTotals } from '../../src/lib/orderTotals.js'
import { today } from '../../src/lib/voucherRecord.js'

const NEW_TABLES = ['order_charges', 'order_files', 'order_settings']
const FUNCTIONS = ['get_order', 'save_order', 'set_order_state', 'order_choices']

export function ordersStandIn({ TABLES, can, newId, reply, fail, old, numbers }) {
  const settings = ['sales_order', 'purchase_order'].map((document, index) => ({
    id: index + 1, document, title: document === 'sales_order' ? 'Sales Order' : 'Purchase Order', terms: '1. Prices are in Indian rupees.\n2. Payment within 30 days of the invoice.',
    contact_line: 'Tel: 079 4000 0000, accounts@example.com', round_method: 'normal', bank_ledger_id: null, updated_at: new Date().toISOString(),
  }))
  Object.assign(TABLES, { order_charges: [], order_files: [], order_settings: settings })
  const company = {
    company_name: 'Dikho Global Media LLP', gstin: '24ABCDE1234F1Z5', pan_number: 'ABCDE1234F', address_line1: '5th floor, Example House', address_line2: 'C G Road',
    city: 'Ahmedabad', state: 'Gujarat', pincode: '380009', country: 'India', phone: '079 4000 0000', email: 'accounts@example.com',
  }

  // In place: the preview's other code holds on to these lists.
  const drop = (list, gone) => { for (let index = list.length - 1; index >= 0; index -= 1) if (gone(list[index])) list.splice(index, 1) }
  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  const kindOf = (row) => (row.vendor_address_id == null ? 'sales_order' : 'purchase_order')
  const moduleOf = (document) => `${document}s`
  const linesOf = (row) => TABLES.salesorderdocument.filter((line) => (kindOf(row) === 'purchase_order' ? line.purchase_order_id === row.id : line.sales_order_id === row.id && line.purchase_order_id == null))
  const nameOf = (table, id) => TABLES[table].find((row) => row.id === id)?.name ?? null
  const whole = (row) => ({
    ...row,
    lines: linesOf(row).sort((a, b) => (a.position ?? 1e9) - (b.position ?? 1e9) || a.id - b.id),
    charges: TABLES.order_charges.filter((charge) => charge.order_id === row.id).sort((a, b) => b.kind.localeCompare(a.kind) || a.position - b.position),
    files: TABLES.order_files.filter((file) => file.order_id === row.id),
  })
  const validUntil = (order) => {
    if (!order.valid_for || !order.order_date) return null
    const date = new Date(`${order.order_date}T00:00:00Z`)
    if (order.valid_unit === 'months') date.setUTCMonth(date.getUTCMonth() + order.valid_for)
    else date.setUTCDate(date.getUTCDate() + order.valid_for)
    return date.toISOString().slice(0, 10)
  }

  async function saveOrder({ p_id: id, p_document: document, p_order: order, p_lines: lines, p_charges: charges }) {
    if (!can(`${moduleOf(document)}.${id ? 'edit' : 'create'}`)) return refuse(`You do not have permission to ${id ? 'edit' : 'add'} ${document.replace('_', ' ')}s.`, 403)
    if (window.__crmFail === 'save') return refuse('The database is busy. Try again.')
    if (!id && order.request_id) {
      const twice = TABLES.salesorder.find((row) => row.request_id === order.request_id)
      if (twice) return reply({ ...whole(twice), repeated: true })
    }
    const before = id ? TABLES.salesorder.find((row) => row.id === id) : null
    if (id && (!before || kindOf(before) !== document)) return refuse('This order was removed, or you may no longer see it.', 404)
    if (before && (before.closed_at || before.cancelled_at)) return refuse(`This order is ${before.cancelled_at ? 'cancelled' : 'closed'}, so it cannot be changed.`)
    if (before && order.updated_at && order.updated_at !== before.updated_at) return refuse('Someone else saved this order meanwhile. Open it again to see their changes.')
    if ((document === 'purchase_order') !== (order.vendor_address_id != null)) return refuse(document === 'purchase_order' ? 'Choose the address of the vendor.' : 'The order could not be read.', 400)
    if (!lines.length) return refuse('Add at least one line.', 400)

    const sums = orderTotals({
      lines: lines.map((line) => ({ quantity: order.layout === 'account' ? null : line.quantity, unit_price: line.unit_price, gst_rate: line.gst_kind === 'taxable' ? line.gst_rate : null, cess_rate: line.cess_rate })),
      charges: charges.filter((row) => row.kind === 'charge'),
      adjustments: charges.filter((row) => row.kind === 'adjustment'),
      withTax: order.price_with_tax, gstType: order.gst_type, cess: order.cess_typed ? order.cess_amount : null, roundMethod: order.round_method, roundOff: order.round_typed ? order.round_off : null,
    })
    const party = document === 'sales_order' ? TABLES.clients.find((row) => row.id === order.client_id) : TABLES.vendors.find((row) => row.id === TABLES.vendor_addresses.find((item) => item.id === order.vendor_address_id)?.vendor_id)
    const { sales_order_id: salesOrderId, request_id: requestId, updated_at: _ignored, ...columns } = order
    const row = {
      ...columns, company: party?.company_name ?? before?.company ?? null, valid_until: validUntil(order), request_id: before ? before.request_id : requestId ?? null,
      charges_total: sums.charges_total, sub_total: sums.sub_total, cgst_total: sums.cgst_total, sgst_total: sums.sgst_total, igst_total: sums.igst_total, utgst_total: sums.utgst_total,
      cess_amount: sums.cess_amount, tax_total: sums.tax_total, adjustment_total: sums.adjustment_total, round_off: sums.round_off, total: sums.total, updated_at: new Date().toISOString() + newId(),
    }
    // The number, as the number series stand-in gives it out.
    const target = before ? { ...row } : { ...row, id: newId(), created_at: new Date().toISOString() }
    const numbered = numbers.write('salesorder', before ? 'PATCH' : 'POST', before ? [before] : [], before ? target : target)
    if (numbered) return numbered
    if (before) Object.assign(before, target)
    else TABLES.salesorder.unshift(target)
    const saved = before || target

    const keep = new Set(lines.map((line) => line.id).filter(Boolean))
    const stale = linesOf(saved).filter((line) => !keep.has(line.id))
    drop(TABLES.salesorderdocument, (line) => stale.includes(line))
    lines.forEach((line, index) => {
      const amounts = sums.lines[index]
      const fields = {
        ...line, position: index + 1, name: line.name || nameOf(line.item_id ? 'items' : 'ledgers', line.item_id ?? line.ledger_id),
        sales_order_id: document === 'purchase_order' ? salesOrderId ?? null : saved.id, purchase_order_id: document === 'purchase_order' ? saved.id : null,
        is_taxable: line.gst_kind === 'taxable', gst_type: order.gst_type, taxable_amount: amounts.taxable_amount, cgst_amount: amounts.cgst_amount, sgst_amount: amounts.sgst_amount,
        igst_amount: amounts.igst_amount, utgst_amount: amounts.utgst_amount, tax_amount: amounts.tax_amount, after_tax_amount: amounts.after_tax_amount, cess_amount: amounts.cess_amount, updated_at: new Date().toISOString(),
      }
      const existing = line.id && TABLES.salesorderdocument.find((other) => other.id === line.id)
      if (existing) Object.assign(existing, fields)
      else TABLES.salesorderdocument.push({ ...fields, id: newId(), created_at: new Date().toISOString() })
    })
    TABLES.order_charges = [
      ...TABLES.order_charges.filter((charge) => charge.order_id !== saved.id),
      ...charges.map((charge, index) => ({ ...charge, id: newId(), order_id: saved.id, position: index + 1, name: nameOf('ledgers', charge.ledger_id) })),
    ]
    return reply(whole(saved))
  }

  function setState({ p_ids: ids, p_state: state }) {
    const changed = []
    for (const row of TABLES.salesorder.filter((order) => ids.includes(order.id))) {
      if (!can(`${moduleOf(kindOf(row))}.edit`) || row.cancelled_at) continue
      if (state === 'cancel') Object.assign(row, { cancelled_at: new Date().toISOString(), cancelled_by: 'preview' })
      else if (state === 'close' && !row.closed_at) Object.assign(row, { closed_at: new Date().toISOString(), closed_by: 'preview' })
      else if (state === 'reopen' && row.closed_at) Object.assign(row, { closed_at: null, closed_by: null })
      else continue
      row.updated_at = new Date().toISOString() + newId()
      changed.push(row.id)
    }
    return reply(changed)
  }

  function choices({ p_document: document }) {
    const natureOf = (ledger) => TABLES.ledger_groups.find((group) => group.id === ledger.group_id)
    const own = TABLES.ledgers.filter((ledger) => !ledger.client_id && !ledger.vendor_id)
    return reply({
      company,
      settings: settings.find((row) => row.document === document),
      ledgers: own.map((ledger) => ({ id: ledger.id, name: ledger.name, nature: natureOf(ledger)?.nature, active: ledger.active !== false })).sort((a, b) => a.name.localeCompare(b.name)),
      banks: document === 'sales_order' ? own.filter((ledger) => natureOf(ledger)?.root_code === 'bank').map((ledger) => ({ id: ledger.id, name: ledger.name, active: ledger.active !== false, bank_name: ledger.bank_name, account_number: ledger.account_number, ifsc: ledger.ifsc })) : [],
    })
  }

  return {
    before: (table) => (old && [...NEW_TABLES, ...FUNCTIONS].includes(table)
      ? fail(404, NEW_TABLES.includes(table) ? 'PGRST205' : 'PGRST202', `Could not find 'public.${table}' in the schema cache`) : null),
    rpc: {
      get_order: ({ p_id: id }) => { const row = TABLES.salesorder.find((order) => order.id === id); return reply(row && can(`${moduleOf(kindOf(row))}.view`) ? whole(row) : null) },
      save_order: saveOrder,
      set_order_state: setState,
      order_choices: choices,
    },
    write(table, method, matched) {
      if (table === 'order_settings' && !can('settings.manage')) return reply([])
      if (table === 'salesorder' && method === 'DELETE') {
        if (!matched.every((row) => can(`${moduleOf(kindOf(row))}.delete`))) return reply([])
        // Its lines go with it; lines of a purchase made for it stay, without the link.
        for (const row of matched) {
          const gone = linesOf(row)
          drop(TABLES.salesorderdocument, (line) => gone.includes(line))
          TABLES.order_charges = TABLES.order_charges.filter((charge) => charge.order_id !== row.id)
          TABLES.order_files = TABLES.order_files.filter((file) => file.order_id !== row.id)
        }
        return null
      }
      return null
    },
    today,
  }
}
