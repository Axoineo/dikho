// The preview's stand-in for supabase/migrations/20261219120000_invoices.sql: get_invoice,
// save_invoice, cancel_invoices, delete_invoices, invoice_choices, open_invoices,
// save_receipt and the tables beside them. It copies the rules, not the SQL; the SQL itself
// is tested by supabase/tests/invoices.sql.
import { orderTotals } from '../../src/lib/orderTotals.js'

const NEW_TABLES = ['sales_invoices', 'invoice_files', 'invoice_settlements', 'invoice_history']
const FUNCTIONS = ['get_invoice', 'save_invoice', 'cancel_invoices', 'delete_invoices', 'invoice_choices', 'open_invoices', 'save_receipt']
const cents = (value) => Math.round((Number(value) || 0) * 100)

export function invoicesStandIn({ TABLES, can, newId, reply, fail, old, numbers, ledgersDb }) {
  Object.assign(TABLES, { sales_invoices: [], sales_invoice_lines: [], invoice_charges: [], invoice_files: [], invoice_settlements: [], invoice_history: [] })
  TABLES.order_settings.push({
    id: 3, document: 'sales_invoice', title: 'Tax Invoice', terms: '1. Payment within 30 days of the invoice.\n2. Interest at 18% a year after the due date.',
    contact_line: 'Tel: 079 4000 0000, accounts@example.com', round_method: 'normal', bank_ledger_id: 1, updated_at: new Date().toISOString(),
  })
  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  // Set by quotesStandIn(): the checks on an invoice made from a quote.
  let quoteRules = { checkInvoice: () => null, lineOfQuote: () => null }
  const lockedUntil = () => TABLES.books_lock?.[0]?.locked_until || null
  const isLocked = (date) => Boolean(date && lockedUntil() && date <= lockedUntil())
  const partyLedger = (clientId) => { ledgersDb.before('ledgers'); return TABLES.ledgers.find((row) => row.client_id === clientId) }
  const settledOf = (id) => TABLES.invoice_settlements.filter((row) => row.invoice_id === id).reduce((sum, row) => sum + cents(row.amount), 0) / 100
  const ownReceipts = (id) => TABLES.vouchers.filter((row) => row.kind === 'receipt' && row.from_invoice_id === id)
  const whole = (row) => ({
    ...row,
    lines: TABLES.sales_invoice_lines.filter((line) => line.invoice_id === row.id).sort((a, b) => a.position - b.position),
    charges: TABLES.invoice_charges.filter((charge) => charge.invoice_id === row.id).sort((a, b) => b.kind.localeCompare(a.kind) || a.position - b.position),
    files: TABLES.invoice_files.filter((file) => file.invoice_id === row.id),
    payments: ownReceipts(row.id).map((voucher) => ({
      id: voucher.id, number: voucher.number, voucher_date: voucher.voucher_date, payment_mode: voucher.payment_mode, reference_number: voucher.reference_number,
      ledger_id: voucher.voucher_lines.find((line) => line.debit > 0)?.ledger_id ?? null,
      amount: TABLES.invoice_settlements.filter((item) => item.voucher_id === voucher.id && item.invoice_id === row.id).reduce((sum, item) => sum + Number(item.amount), 0),
    })),
    settlements: TABLES.invoice_settlements.filter((item) => item.invoice_id === row.id),
    settled: settledOf(row.id),
    changes: TABLES.invoice_history.filter((item) => item.invoice_id === row.id).length,
  })
  const ledgerOf = (id) => TABLES.ledgers.find((row) => row.id === id)
  const groupOf = (ledger) => TABLES.ledger_groups.find((group) => group.id === ledger?.group_id)
  const systemLedger = (name, code) => {
    let row = TABLES.ledgers.find((ledger) => ledger.name === name && !ledger.client_id && !ledger.vendor_id)
    if (!row) TABLES.ledgers.push(row = { id: newId(), name, group_id: TABLES.ledger_groups.find((group) => group.code === code).id, client_id: null, vendor_id: null, active: true, opening_balance: 0 })
    return row.id
  }

  /** The sale entry of an invoice: the client owes the total, the rest take their share. */
  function post(invoice) {
    const credit = new Map()
    const add = (ledgerId, amount) => credit.set(ledgerId, (credit.get(ledgerId) || 0) + cents(amount))
    add(partyLedger(invoice.client_id).id, -invoice.total)
    for (const line of TABLES.sales_invoice_lines.filter((row) => row.invoice_id === invoice.id)) add(line.ledger_id, line.taxable_amount)
    for (const charge of TABLES.invoice_charges.filter((row) => row.invoice_id === invoice.id)) add(charge.ledger_id, charge.amount)
    for (const [name, amount] of [['Output CGST', invoice.cgst_total], ['Output SGST', invoice.sgst_total], ['Output IGST', invoice.igst_total], ['Output UTGST', invoice.utgst_total], ['Output Cess', invoice.cess_amount]]) {
      if (cents(amount)) add(systemLedger(name, 'taxes_gst'), amount)
    }
    if (cents(invoice.round_off)) add(systemLedger('Round Off', 'expense'), invoice.round_off)
    const lines = [...credit].filter(([, amount]) => amount).map(([ledgerId, amount], index) => ({ position: index + 1, ledger_id: ledgerId, debit: amount < 0 ? -amount / 100 : 0, credit: amount > 0 ? amount / 100 : 0 }))
    let voucher = TABLES.vouchers.find((row) => row.id === invoice.voucher_id)
    if (!voucher) TABLES.vouchers.push(voucher = { id: newId(), kind: 'sale', payment_mode: null, reference_number: null })
    Object.assign(voucher, { number: invoice.invoice_number, voucher_date: invoice.invoice_date, financial_year: Number(invoice.invoice_date.slice(0, 4)) - (invoice.invoice_date.slice(5, 7) < '04' ? 1 : 0), narration: `Invoice ${invoice.invoice_number}`, voucher_lines: lines })
    invoice.voucher_id = voucher.id
  }

  function receipt(invoice, payment, party) {
    let voucher = ownReceipts(invoice.id).find((row) => row.id === payment.id)
    const year = Number(payment.voucher_date.slice(0, 4)) - (payment.voucher_date.slice(5, 7) < '04' ? 1 : 0)
    if (!voucher) {
      const others = TABLES.vouchers.filter((row) => row.kind === 'receipt' && row.financial_year === year)
      TABLES.vouchers.push(voucher = { id: newId(), kind: 'receipt', number: String(Math.max(0, ...others.map((row) => Number(row.number)).filter(Number.isFinite)) + 1), from_invoice_id: invoice.id, narration: `Received on invoice ${invoice.invoice_number}` })
    }
    Object.assign(voucher, {
      voucher_date: payment.voucher_date, financial_year: year, payment_mode: payment.payment_mode, reference_number: payment.reference_number,
      voucher_lines: [{ position: 1, ledger_id: payment.ledger_id, debit: payment.amount, credit: 0 }, { position: 2, ledger_id: party, debit: 0, credit: payment.amount }],
    })
    TABLES.invoice_settlements = TABLES.invoice_settlements.filter((row) => row.voucher_id !== voucher.id)
    TABLES.invoice_settlements.push({ id: newId(), invoice_id: invoice.id, voucher_id: voucher.id, amount: payment.amount, adjust_ledger_id: null, adjust_amount: null })
    return voucher.id
  }

  function saveInvoice({ p_id: id, p_invoice: input, p_lines: lines, p_charges: charges = [], p_payments: payments = null }, { seeding = false } = {}) {
    if (!seeding && !can(id ? 'invoices.edit' : 'invoices.create')) return refuse(`You do not have permission to ${id ? 'edit' : 'add'} invoices.`, 403)
    if (!seeding && window.__crmFail === 'save') return refuse('The database is busy. Try again.')
    if (!id && input.request_id) {
      const twice = TABLES.sales_invoices.find((row) => row.request_id === input.request_id)
      if (twice) return reply({ ...whole(twice), repeated: true })
    }
    const before = id ? TABLES.sales_invoices.find((row) => row.id === id) : null
    if (id && !before) return refuse('This invoice was removed.', 404)
    if (before?.cancelled_at) return refuse('This invoice is cancelled, so it cannot be changed.')
    if (before && input.updated_at !== before.updated_at) return refuse('Someone else changed this invoice meanwhile. Open it again to see what is new.')
    if (!seeding && [before?.invoice_date, input.invoice_date].some(isLocked)) return refuse(`Entries are locked up to ${lockedUntil()}.`)
    const client = TABLES.clients.find((row) => row.id === input.client_id)
    if (!client) return refuse('Choose the client.', 400)
    const party = partyLedger(client.id)
    if (!party) return refuse('This client has no ledger.')
    if (!lines.length) return refuse('An invoice has between 1 and 200 lines.', 400)
    for (const [index, line] of lines.entries()) {
      if (input.layout === 'item' && !TABLES.items.some((item) => item.id === line.item_id)) return refuse(`Line ${index + 1}: choose the item.`, 400)
      if (input.layout === 'account' && groupOf(ledgerOf(line.ledger_id))?.nature !== 'income') return refuse(`Line ${index + 1}: choose an income ledger.`, 400)
    }

    const sums = orderTotals({
      lines: lines.map((line) => ({ quantity: input.layout === 'account' ? null : line.quantity, unit_price: line.unit_price, gst_rate: line.gst_kind === 'taxable' ? line.gst_rate : null, cess_rate: line.cess_rate, discount_kind: line.discount_kind, discount_value: line.discount_value })),
      charges: charges.filter((row) => row.kind === 'charge'), adjustments: charges.filter((row) => row.kind === 'adjustment'),
      withTax: input.price_with_tax, gstType: input.gst_type, cess: input.cess_typed ? input.cess_amount : null, roundMethod: input.round_method, roundOff: input.round_typed ? input.round_off : null,
    })
    const paid = (payments || []).reduce((sum, row) => sum + cents(row.amount), 0)
    const otherSettled = before ? TABLES.invoice_settlements.filter((row) => row.invoice_id === before.id && (payments === null || !ownReceipts(before.id).some((voucher) => voucher.id === row.voucher_id))).reduce((sum, row) => sum + cents(row.amount), 0) : 0
    if (paid + otherSettled > cents(sums.total)) return refuse(`Receipts already settle ${(paid + otherSettled) / 100} of invoice ${before?.invoice_number || 'new'}, more than its total of ${sums.total}.`)
    if (before && before.client_id !== client.id && otherSettled) return refuse('Receipts settle this invoice, so its client cannot be changed.')
    const quoteProblem = quoteRules.checkInvoice({ ...input, client_id: client.id }, before)
    if (quoteProblem) return quoteProblem

    const numbered = numbers.numberInvoice(input, before)
    if (numbered.refused) return numbered.refused
    const stamp = new Date().toISOString() + newId()
    const row = {
      ...(before || { id: newId(), created_at: stamp, voucher_id: null, cancelled_at: null, cancelled_by: null, cancel_reason: null, request_id: input.request_id ?? null }),
      number_series_id: before ? before.number_series_id : input.number_series_id ?? null, number_body: numbered.body, invoice_number: numbered.number, invoice_date: input.invoice_date,
      client_id: client.id, party_name: before && before.client_id === client.id ? before.party_name : client.company_name, party_gstin: input.party_gstin, party_pan: input.party_pan,
      contact_person: input.contact_person, billing_address: input.billing_address, shipping_address: input.shipping_address, place_of_supply: input.place_of_supply,
      sales_order_id: input.sales_order_id, quote_id: input.quote_id ?? null, po_number: input.po_number, po_date: input.po_date, title: input.title, layout: input.layout, price_with_tax: input.price_with_tax,
      gst_type: input.gst_type, terms: input.terms, bank_ledger_id: input.bank_ledger_id, round_method: input.round_method, cess_typed: input.cess_typed, round_typed: input.round_typed,
      gross: sums.gross, charges_total: sums.charges_total, sub_total: sums.sub_total, cgst_total: sums.cgst_total, sgst_total: sums.sgst_total, igst_total: sums.igst_total,
      utgst_total: sums.utgst_total, cess_amount: sums.cess_amount, tax_total: sums.tax_total, adjustment_total: sums.adjustment_total, round_off: sums.round_off, total: sums.total, updated_at: stamp,
    }
    if (before) {
      TABLES.invoice_history.push({ id: newId(), invoice_id: before.id, action: 'changed', before: whole(before), changed_at: stamp })
      Object.assign(before, row)
    } else {
      TABLES.sales_invoices.unshift(row)
    }
    const saved = before || row
    TABLES.sales_invoice_lines = TABLES.sales_invoice_lines.filter((line) => line.invoice_id !== saved.id)
    TABLES.invoice_charges = TABLES.invoice_charges.filter((charge) => charge.invoice_id !== saved.id)
    lines.forEach((line, index) => {
      const item = TABLES.items.find((one) => one.id === line.item_id)
      const ledger = input.layout === 'account' ? ledgerOf(line.ledger_id) : null
      TABLES.sales_invoice_lines.push({
        ...line, id: newId(), invoice_id: saved.id, position: index + 1, ledger_id: ledger ? ledger.id : item.income_ledger_id, name: ledger ? ledger.name : item.name, ...sums.lines[index],
        gst_rate: line.gst_kind === 'taxable' ? line.gst_rate : null, quote_line_id: quoteRules.lineOfQuote(input.quote_id ?? null, line.quote_line_id),
      })
    })
    const chargeRows = charges.filter((row) => row.kind === 'charge')
    chargeRows.forEach((charge, index) => TABLES.invoice_charges.push({ ...charge, id: newId(), invoice_id: saved.id, position: index + 1, name: ledgerOf(charge.ledger_id)?.name || 'Charge', in_assessable: false, ...sums.charges[index] }))
    charges.filter((row) => row.kind === 'adjustment').forEach((charge, index) => TABLES.invoice_charges.push({ ...charge, id: newId(), invoice_id: saved.id, position: chargeRows.length + index + 1, name: ledgerOf(charge.ledger_id)?.name || 'Add / less', gst_rate: null, amount: sums.adjustments[index], tax_amount: 0 }))
    post(saved)
    if (payments !== null) {
      const keep = payments.map((payment) => receipt(saved, payment, party.id))
      for (const voucher of ownReceipts(saved.id).filter((one) => !keep.includes(one.id))) {
        TABLES.vouchers.splice(TABLES.vouchers.indexOf(voucher), 1)
        TABLES.invoice_settlements = TABLES.invoice_settlements.filter((item) => item.voucher_id !== voucher.id)
      }
    }
    return reply(whole(saved))
  }

  function choices({ asQuote = false } = {}) {
    if (!asQuote && !can('invoices.view') && !can('invoices.create')) return refuse('You do not have permission to view invoices.', 403)
    ledgersDb.before('ledgers')
    const own = TABLES.ledgers.filter((ledger) => !ledger.client_id && !ledger.vendor_id)
    return reply({
      company: { company_name: 'Dikho Global Media LLP', gstin: '24ABCDE1234F1Z5', pan_number: 'ABCDE1234F', address_line1: '5th floor, Example House', address_line2: 'C G Road', city: 'Ahmedabad', state: 'Gujarat', pincode: '380009', country: 'India', phone: '079 4000 0000', email: 'accounts@example.com' },
      settings: TABLES.order_settings.find((row) => row.document === 'sales_invoice'),
      ledgers: own.map((ledger) => ({ id: ledger.id, name: ledger.name, nature: groupOf(ledger)?.nature, root: groupOf(ledger)?.root_code, active: ledger.active !== false })).sort((a, b) => a.name.localeCompare(b.name)),
      banks: own.filter((ledger) => groupOf(ledger)?.root_code === 'bank').map((ledger) => ({ id: ledger.id, name: ledger.name, active: ledger.active !== false, bank_name: ledger.bank_name, account_holder: ledger.account_holder, account_number: ledger.account_number, ifsc: ledger.ifsc })),
      locked_until: lockedUntil(),
    })
  }

  function cancelOrDelete(ids, action, reason) {
    if (!can(action === 'cancel' ? 'invoices.edit' : 'invoices.delete')) return refuse(`You do not have permission to ${action} invoices.`, 403)
    const done = []
    const kept = []
    for (const row of TABLES.sales_invoices.filter((one) => ids.includes(one.id))) {
      if (action === 'cancel' && row.cancelled_at) continue
      if (isLocked(row.invoice_date)) { kept.push({ id: row.id, name: row.invoice_number, reason: `Entries are locked up to ${lockedUntil()}.` }); continue }
      if (settledOf(row.id)) { kept.push({ id: row.id, name: row.invoice_number, reason: 'Receipts settle this invoice. Remove them first.' }); continue }
      TABLES.invoice_history.push({ id: newId(), invoice_id: row.id, action: action === 'cancel' ? 'cancelled' : 'deleted', before: whole(row), changed_at: new Date().toISOString() })
      const voucher = TABLES.vouchers.find((one) => one.id === row.voucher_id)
      if (voucher) TABLES.vouchers.splice(TABLES.vouchers.indexOf(voucher), 1)
      if (action === 'cancel') Object.assign(row, { voucher_id: null, cancelled_at: new Date().toISOString(), cancel_reason: reason || null, updated_at: new Date().toISOString() + newId() })
      else {
        TABLES.sales_invoices.splice(TABLES.sales_invoices.indexOf(row), 1)
        TABLES.vouchers.filter((one) => one.from_invoice_id === row.id).forEach((one) => { one.from_invoice_id = null })
      }
      done.push(row.id)
    }
    return reply(action === 'cancel' ? { done, kept } : { deleted: done, kept })
  }

  async function saveReceipt({ p_id: id, p_voucher: voucher, p_lines: lines, p_settlements: settlements }) {
    const answer = await ledgersDb.rpc.save_voucher({ p_id: id, p_voucher: voucher, p_lines: lines })
    if (!answer.ok || settlements === null) return answer
    const saved = await answer.json()
    const credit = lines.filter((line) => line.credit).reduce((sum, line) => sum + cents(line.credit), 0)
    const total = settlements.reduce((sum, row) => sum + cents(row.amount), 0)
    if (total > credit) return refuse(`Receipt ${saved.number} settles ${total / 100} of invoices, more than it received from them.`)
    for (const row of settlements) {
      const invoice = TABLES.sales_invoices.find((one) => one.id === row.invoice_id)
      const others = TABLES.invoice_settlements.filter((item) => item.invoice_id === row.invoice_id && item.voucher_id !== saved.id).reduce((sum, item) => sum + cents(item.amount), 0)
      if (!invoice || invoice.cancelled_at) return refuse('A cancelled invoice cannot be settled.')
      if (others + cents(row.amount) > cents(invoice.total)) return refuse(`Receipts already settle more of invoice ${invoice.invoice_number} than its total of ${invoice.total}.`)
    }
    TABLES.invoice_settlements = TABLES.invoice_settlements.filter((item) => item.voucher_id !== saved.id)
    for (const row of settlements) TABLES.invoice_settlements.push({ id: newId(), voucher_id: saved.id, ...row })
    return reply({ ...saved, settlements: TABLES.invoice_settlements.filter((item) => item.voucher_id === saved.id) })
  }

  // A few invoices to look at: one paid on the form, one part paid, one cancelled.
  const today = new Date().toISOString().slice(0, 10)
  const seed = (client, date, lines, extra = {}) => saveInvoice({
    p_id: null, p_invoice: { number_series_id: 3, invoice_date: date, client_id: client.id, party_gstin: client.gstin || null, party_pan: null, billing_address: client.address_line1 ? { address_line1: client.address_line1, city: client.city, state: client.state, pincode: client.pincode, country: 'India' } : null, place_of_supply: client.state || null, layout: 'item', price_with_tax: false, gst_type: String(client.gstin || '').startsWith('24') ? 'Intra-State' : 'Inter-State', round_method: 'normal', cess_typed: false, round_typed: false, terms: 'Payment within 30 days of the invoice.', bank_ledger_id: 1, ...extra },
    p_lines: lines, p_charges: [], p_payments: extra.payments || null,
  }, { seeding: true })
  const line = (item, quantity, price, more = {}) => ({ item_id: item, quantity, unit_price: price, gst_kind: 'taxable', gst_rate: 18, hsn_code: item === 2 ? '998361' : '4911', unit_id: null, ...more })
  try {
    const [first, second, third] = TABLES.clients
    const month = today.slice(0, 8)
    seed(first, `${month}02`, [line(2, 1, 45000), line(1, 4, 1200, { discount_kind: 'percent', discount_value: 5 })], { po_number: 'PO-7781', po_date: `${month}01` })
    const paid = TABLES.sales_invoices[0]
    receipt(paid, { id: null, ledger_id: 1, voucher_date: `${month}02`, amount: paid.total, payment_mode: 'NEFT', reference_number: 'UTR 99812' }, partyLedger(first.id).id)
    seed(second, `${month}05`, [line(2, 2, 45000)])
    receipt(TABLES.sales_invoices[0], { id: null, ledger_id: 1, voucher_date: `${month}06`, amount: 50000, payment_mode: 'UPI', reference_number: null }, partyLedger(second.id).id)
    seed(third, `${month}08`, [line(1, 10, 1200, { discount_kind: 'amount', discount_value: 100 })])
    seed(first, `${month}09`, [line(1, 1, 1200)])
    const cancelled = TABLES.sales_invoices[0]
    TABLES.vouchers.splice(TABLES.vouchers.findIndex((one) => one.id === cancelled.voucher_id), 1)
    Object.assign(cancelled, { cancelled_at: new Date().toISOString(), cancel_reason: 'Raised twice by mistake', voucher_id: null })
  } catch (problem) {
    console.error('The sample invoices could not be made', problem)
  }

  return {
    quotes: (rules) => { quoteRules = rules },
    seedFromQuote: (client, date, quoteId, lines) => seed(client, date, lines, { quote_id: quoteId }),
    before: (table) => (old && [...NEW_TABLES, ...FUNCTIONS].includes(table)
      ? fail(404, NEW_TABLES.includes(table) ? 'PGRST205' : 'PGRST202', `Could not find 'public.${table}' in the schema cache`) : null),
    rpc: {
      get_invoice: ({ p_id: id }) => {
        if (!can('invoices.view')) return refuse('You do not have permission to view invoices.', 403)
        const row = TABLES.sales_invoices.find((one) => one.id === id)
        return reply(row ? whole(row) : null)
      },
      save_invoice: (body) => saveInvoice(body),
      cancel_invoices: ({ p_ids: ids, p_reason: reason }) => cancelOrDelete(ids, 'cancel', reason),
      delete_invoices: ({ p_ids: ids }) => cancelOrDelete(ids, 'delete'),
      invoice_choices: choices,
      open_invoices: ({ p_client: clientId, p_voucher: voucherId }) => {
        if (!can('payments.record') && !can('payments.edit')) return refuse('You do not have permission to add receipts.', 403)
        return reply(TABLES.sales_invoices.filter((row) => row.client_id === clientId && !row.cancelled_at).map((row) => {
          const settled = TABLES.invoice_settlements.filter((item) => item.invoice_id === row.id && item.voucher_id !== voucherId).reduce((sum, item) => sum + cents(item.amount), 0) / 100
          return { id: row.id, invoice_number: row.invoice_number, invoice_date: row.invoice_date, total: row.total, settled, due: Math.round((row.total - settled) * 100) / 100, mine: TABLES.invoice_settlements.some((item) => item.invoice_id === row.id && item.voucher_id === voucherId) }
        }).filter((row) => row.due > 0 || row.mine).sort((a, b) => a.invoice_date.localeCompare(b.invoice_date) || a.id - b.id))
      },
      save_receipt: saveReceipt,
    },
    read: (table, rows, select) => (table === 'sales_invoices' && select?.includes('invoice_settlements')
      ? rows.map((row) => ({ ...row, invoice_settlements: TABLES.invoice_settlements.filter((item) => item.invoice_id === row.id).map((item) => ({ amount: item.amount })) }))
      : rows),
    write(table, method) {
      if (table === 'invoice_files' && method === 'DELETE' && !can('invoices.edit')) return reply([])
      return null
    },
  }
}
