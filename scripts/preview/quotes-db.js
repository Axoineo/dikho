// The preview's stand-in for supabase/migrations/20261220120000_quotes.sql: get_quote,
// save_quote, set_quote_state, delete_quotes, quote_choices, quote_progress and the tables
// beside them. It copies the rules, not the SQL; the SQL itself is tested by
// supabase/tests/quotes.sql.
import { orderTotals } from '../../src/lib/orderTotals.js'

const NEW_TABLES = ['quotes', 'quote_files']
const FUNCTIONS = ['get_quote', 'save_quote', 'set_quote_state', 'delete_quotes', 'quote_choices', 'quote_progress']
const plusMonths = (date, months) => {
  const [year, month, day] = date.split('-').map(Number)
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last))).toISOString().slice(0, 10)
}
const plusDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)

export function quotesStandIn({ TABLES, can, newId, reply, fail, old, numbers, invoices }) {
  Object.assign(TABLES, { quotes: [], quote_lines: [], quote_charges: [], quote_files: [] })
  TABLES.order_settings.push({
    id: 4, document: 'quote', title: 'Quotation', terms: '1. Prices are valid for the period shown.\n2. GST as applicable.',
    contact_line: 'Tel: 079 4000 0000, sales@example.com', round_method: 'normal', bank_ledger_id: 1, updated_at: new Date().toISOString(),
  })
  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  const live = (invoice) => !invoice.cancelled_at
  const invoicesOf = (id) => TABLES.sales_invoices.filter((row) => row.quote_id === id)
  const billedOf = (lineId) => TABLES.sales_invoice_lines
    .filter((line) => line.quote_line_id === lineId && TABLES.sales_invoices.some((invoice) => invoice.id === line.invoice_id && live(invoice)))
    .reduce((sum, line) => sum + (Number(line.quantity) || 1), 0)
  const whole = (row) => ({
    ...row,
    lines: TABLES.quote_lines.filter((line) => line.quote_id === row.id).sort((a, b) => a.position - b.position).map((line) => ({ ...line, billed: billedOf(line.id) })),
    charges: TABLES.quote_charges.filter((charge) => charge.quote_id === row.id).sort((a, b) => b.kind.localeCompare(a.kind) || a.position - b.position),
    files: TABLES.quote_files.filter((file) => file.quote_id === row.id),
    invoices: can('invoices.view') ? invoicesOf(row.id).map((invoice) => ({ id: invoice.id, invoice_number: invoice.invoice_number, invoice_date: invoice.invoice_date, total: invoice.total, cancelled_at: invoice.cancelled_at })) : [],
    invoiced: invoicesOf(row.id).some(live),
  })
  const ledgerOf = (id) => TABLES.ledgers.find((row) => row.id === id)
  const groupOf = (ledger) => TABLES.ledger_groups.find((group) => group.id === ledger?.group_id)

  function saveQuote({ p_id: id, p_quote: input, p_lines: lines, p_charges: charges = [] }, { seeding = false } = {}) {
    if (!seeding && !can(id ? 'quotes.edit' : 'quotes.create')) return refuse(`You do not have permission to ${id ? 'edit' : 'add'} quotes.`, 403)
    if (!seeding && window.__crmFail === 'save') return refuse('The database is busy. Try again.')
    if (!id && input.request_id) {
      const twice = TABLES.quotes.find((row) => row.request_id === input.request_id)
      if (twice) return reply({ ...whole(twice), repeated: true })
    }
    const before = id ? TABLES.quotes.find((row) => row.id === id) : null
    if (id && !before) return refuse('This quote was removed.', 404)
    if (before?.cancelled_at) return refuse('This quote is cancelled, so it cannot be changed.')
    if (before?.closed_at) return refuse('This quote is closed. Reopen it to change it.')
    if (before && input.updated_at !== before.updated_at) return refuse('Someone else changed this quote meanwhile. Open it again to see what is new.')
    if (!lines.length || lines.length > 200) return refuse('A quote has between 1 and 200 lines.', 400)
    const client = TABLES.clients.find((row) => row.id === input.client_id)
    if (!client) return refuse('Choose the client.', 400)
    if (before && before.client_id !== client.id && invoicesOf(before.id).some(live)) return refuse('Invoices were made from this quote, so its client cannot be changed.')
    let validUntil = null
    if (input.valid_for != null) {
      if (!(input.valid_for >= 1 && input.valid_for <= 999) || !['days', 'months'].includes(input.valid_unit)) return refuse('Valid for: between 1 and 999 days or months.', 400)
      validUntil = input.valid_unit === 'days' ? plusDays(input.quote_date, input.valid_for) : plusMonths(input.quote_date, input.valid_for)
    }
    for (const [index, line] of lines.entries()) {
      if (input.layout === 'item' && !TABLES.items.some((item) => item.id === line.item_id)) return refuse(`Line ${index + 1}: choose the item.`, 400)
      if (input.layout === 'account' && groupOf(ledgerOf(line.ledger_id))?.nature !== 'income') return refuse(`Line ${index + 1}: choose an income ledger.`, 400)
    }
    const ids = lines.map((line) => line.id).filter((lineId) => lineId != null && before && TABLES.quote_lines.some((row) => row.id === lineId && row.quote_id === before.id))
    if (new Set(ids).size !== ids.length) return refuse('A line was sent twice.', 400)

    const sums = orderTotals({
      lines: lines.map((line) => ({ quantity: input.layout === 'account' ? null : line.quantity, unit_price: line.unit_price, gst_rate: line.gst_kind === 'taxable' ? line.gst_rate : null, cess_rate: line.cess_rate, discount_kind: line.discount_kind, discount_value: line.discount_value })),
      charges: charges.filter((row) => row.kind === 'charge'), adjustments: charges.filter((row) => row.kind === 'adjustment'),
      withTax: input.price_with_tax, gstType: input.gst_type, cess: input.cess_typed ? input.cess_amount : null, roundMethod: input.round_method, roundOff: input.round_typed ? input.round_off : null,
    })
    const numbered = numbers.numberQuote(input, before)
    if (numbered.refused) return numbered.refused
    const stamp = new Date().toISOString() + newId()
    const row = {
      ...(before || { id: newId(), created_at: stamp, closed_at: null, cancelled_at: null, request_id: input.request_id ?? null }),
      number_series_id: before ? before.number_series_id : input.number_series_id ?? null, number_body: numbered.body, quote_number: numbered.number, quote_date: input.quote_date,
      client_id: client.id, party_name: before && before.client_id === client.id ? before.party_name : client.company_name, party_gstin: input.party_gstin, party_pan: input.party_pan,
      contact_person: input.contact_person, billing_address: input.billing_address, shipping_address: input.shipping_address, place_of_supply: input.place_of_supply,
      title: input.title, valid_for: input.valid_for ?? null, valid_unit: input.valid_for == null ? null : input.valid_unit, valid_until: validUntil,
      layout: input.layout, price_with_tax: input.price_with_tax, gst_type: input.gst_type, terms: input.terms, bank_ledger_id: input.bank_ledger_id,
      round_method: input.round_method, cess_typed: input.cess_typed, round_typed: input.round_typed,
      gross: sums.gross, charges_total: sums.charges_total, sub_total: sums.sub_total, cgst_total: sums.cgst_total, sgst_total: sums.sgst_total, igst_total: sums.igst_total,
      utgst_total: sums.utgst_total, cess_amount: sums.cess_amount, tax_total: sums.tax_total, adjustment_total: sums.adjustment_total, round_off: sums.round_off, total: sums.total, updated_at: stamp,
    }
    if (before) Object.assign(before, row)
    else TABLES.quotes.unshift(row)
    const saved = before || row
    // Lines keep their ids, so what invoices bill of them stays with them.
    const kept = new Set(ids)
    TABLES.quote_lines = TABLES.quote_lines.filter((line) => line.quote_id !== saved.id || kept.has(line.id))
    TABLES.quote_charges = TABLES.quote_charges.filter((charge) => charge.quote_id !== saved.id)
    lines.forEach((line, index) => {
      const item = TABLES.items.find((one) => one.id === line.item_id)
      const ledger = input.layout === 'account' ? ledgerOf(line.ledger_id) : null
      const values = {
        ...line, quote_id: saved.id, position: index + 1, ledger_id: ledger ? ledger.id : item.income_ledger_id, name: ledger ? ledger.name : item.name, ...sums.lines[index],
        gst_rate: line.gst_kind === 'taxable' ? line.gst_rate : null,
      }
      const own = kept.has(line.id) && TABLES.quote_lines.find((one) => one.id === line.id)
      if (own) Object.assign(own, values)
      else TABLES.quote_lines.push({ ...values, id: newId() })
    })
    const chargeRows = charges.filter((one) => one.kind === 'charge')
    chargeRows.forEach((charge, index) => TABLES.quote_charges.push({ ...charge, id: newId(), quote_id: saved.id, position: index + 1, name: ledgerOf(charge.ledger_id)?.name || 'Charge', ...sums.charges[index] }))
    charges.filter((one) => one.kind === 'adjustment').forEach((charge, index) => TABLES.quote_charges.push({ ...charge, id: newId(), quote_id: saved.id, position: chargeRows.length + index + 1, name: ledgerOf(charge.ledger_id)?.name || 'Add / less', gst_rate: null, amount: sums.adjustments[index], tax_amount: 0 }))
    return reply(whole(saved))
  }

  function setState({ p_ids: ids, p_state: state }) {
    if (!can('quotes.edit')) return refuse('You do not have permission to edit quotes.', 403)
    if (!['close', 'reopen', 'cancel'].includes(state)) return refuse('The quote could not be read.', 400)
    const done = []
    const kept = []
    for (const row of TABLES.quotes.filter((one) => ids.includes(one.id))) {
      const keep = (reason) => kept.push({ id: row.id, name: row.quote_number, reason })
      if (row.cancelled_at) { keep('It is cancelled.'); continue }
      if (state === 'cancel' && invoicesOf(row.id).some(live)) { keep('Invoices were made from it. Close it instead.'); continue }
      const stamp = new Date().toISOString()
      if (state === 'close') Object.assign(row, { closed_at: row.closed_at || stamp })
      else if (state === 'reopen') Object.assign(row, { closed_at: null })
      else Object.assign(row, { cancelled_at: stamp, closed_at: null })
      row.updated_at = stamp + newId()
      done.push(row.id)
    }
    return reply({ done, kept })
  }

  function remove({ p_ids: ids }) {
    if (!can('quotes.delete')) return refuse('You do not have permission to delete quotes.', 403)
    const deleted = []
    const kept = []
    for (const row of TABLES.quotes.filter((one) => ids.includes(one.id))) {
      if (invoicesOf(row.id).length) { kept.push({ id: row.id, name: row.quote_number, reason: 'Invoices were made from it.' }); continue }
      TABLES.quotes.splice(TABLES.quotes.indexOf(row), 1)
      TABLES.quote_lines = TABLES.quote_lines.filter((line) => line.quote_id !== row.id)
      TABLES.quote_charges = TABLES.quote_charges.filter((charge) => charge.quote_id !== row.id)
      TABLES.quote_files = TABLES.quote_files.filter((file) => file.quote_id !== row.id)
      deleted.push(row.id)
    }
    return reply({ deleted, kept })
  }

  function progress({ p_ids: ids }) {
    if (!can('quotes.view')) return refuse('You do not have permission to view quotes.', 403)
    return reply(TABLES.quotes.filter((row) => ids.includes(row.id)).map((row) => {
      const lines = TABLES.quote_lines.filter((line) => line.quote_id === row.id)
      return {
        quote_id: row.id,
        quantity: lines.reduce((sum, line) => sum + (Number(line.quantity) || 1), 0),
        billed: lines.reduce((sum, line) => sum + Math.min(Number(line.quantity) || 1, billedOf(line.id)), 0),
        invoices: invoicesOf(row.id).filter(live).length,
      }
    }))
  }

  /** An invoice that names a quote, as the triggers on sales_invoices check it. */
  function checkInvoice(input, before) {
    if (input.quote_id == null) return null
    const quote = TABLES.quotes.find((row) => row.id === input.quote_id)
    if (!quote) return refuse('This quote was removed.', 404)
    if (quote.client_id !== input.client_id) return refuse(`Quote ${quote.quote_number} is for another client.`)
    if (before?.quote_id !== quote.id && (quote.cancelled_at || quote.closed_at)) return refuse(`Quote ${quote.quote_number} is closed. Reopen it to invoice it.`)
    return null
  }
  const lineOfQuote = (quoteId, lineId) => (quoteId != null && TABLES.quote_lines.some((line) => line.id === lineId && line.quote_id === quoteId) ? lineId : null)
  invoices.quotes({ checkInvoice, lineOfQuote })

  // A few quotes to look at: one open, one part invoiced, one expired, one closed.
  const today = new Date().toISOString().slice(0, 10)
  const seed = (client, date, lines, extra = {}) => saveQuote({
    p_id: null, p_quote: { number_series_id: 4, quote_date: date, client_id: client.id, party_gstin: client.gstin || null, party_pan: null, billing_address: client.address_line1 ? { address_line1: client.address_line1, city: client.city, state: client.state, pincode: client.pincode, country: 'India' } : null, place_of_supply: client.state || null, title: 'Quotation', valid_for: 30, valid_unit: 'days', layout: 'item', price_with_tax: false, gst_type: String(client.gstin || '').startsWith('24') ? 'Intra-State' : 'Inter-State', round_method: 'normal', cess_typed: false, round_typed: false, terms: 'Prices are valid for the period shown.', bank_ledger_id: 1, ...extra },
    p_lines: lines, p_charges: [],
  }, { seeding: true })
  const line = (item, quantity, price, more = {}) => ({ item_id: item, quantity, unit_price: price, gst_kind: 'taxable', gst_rate: 18, hsn_code: item === 2 ? '998361' : '4911', unit_id: null, ...more })
  try {
    const [first, second, third] = TABLES.clients
    const month = today.slice(0, 8)
    seed(second, plusDays(today, -60), [line(2, 1, 40000)], { title: 'Estimate' })
    seed(third, `${month}01`, [line(1, 6, 1200)], { title: 'Pro-forma Invoice' })
    TABLES.quotes[0].closed_at = new Date().toISOString()
    seed(first, `${month}03`, [line(2, 2, 45000), line(1, 10, 1200, { discount_kind: 'percent', discount_value: 5 })], { valid_for: 1, valid_unit: 'months' })
    const partly = TABLES.quotes[0]
    const [board] = TABLES.quote_lines.filter((one) => one.quote_id === partly.id)
    invoices.seedFromQuote(first, `${month}04`, partly.id, [{ ...line(2, 1, 45000), quote_line_id: board.id }])
    seed(first, `${month}06`, [line(1, 4, 1200)])
  } catch (problem) {
    console.error('The sample quotes could not be made', problem)
  }

  return {
    before: (table) => (old && [...NEW_TABLES, ...FUNCTIONS].includes(table)
      ? fail(404, NEW_TABLES.includes(table) ? 'PGRST205' : 'PGRST202', `Could not find 'public.${table}' in the schema cache`) : null),
    rpc: {
      get_quote: ({ p_id: id }) => {
        if (!can('quotes.view') && !can('invoices.create')) return refuse('You do not have permission to view quotes.', 403)
        const row = TABLES.quotes.find((one) => one.id === id)
        return reply(row ? whole(row) : null)
      },
      save_quote: (body) => saveQuote(body),
      set_quote_state: setState,
      delete_quotes: remove,
      quote_progress: progress,
      quote_choices: async () => {
        if (!can('quotes.view') && !can('quotes.create')) return refuse('You do not have permission to view quotes.', 403)
        const answer = await invoices.rpc.invoice_choices({ asQuote: true })
        if (!answer.ok) return answer
        const found = await answer.json()
        return reply({ ...found, settings: TABLES.order_settings.find((row) => row.document === 'quote'), locked_until: undefined })
      },
    },
    write(table, method) {
      if (table === 'quote_files' && method === 'DELETE' && !can('quotes.edit')) return reply([])
      return null
    },
  }
}
