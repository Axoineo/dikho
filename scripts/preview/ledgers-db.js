// The preview's stand-in for supabase/migrations/20261217180000_ledgers.sql: groups,
// ledgers that follow clients and vendors, and closing balances. It copies the rules, not
// the SQL; the SQL itself is tested by supabase/tests/ledgers.sql.
const MAIN = [
  ['Bank', 'bank', 'asset'], ['Capital', 'capital', 'liability'], ['Cash', 'cash', 'asset'], ['Current Investment', 'current_investment', 'asset'],
  ['Customers', 'customers', 'asset'], ['Expense', 'expense', 'expense'], ['Fixed Asset', 'fixed_asset', 'asset'], ['Income', 'income', 'income'],
  ['Other Current Assets', 'other_current_assets', 'asset'], ['Supplier', 'supplier', 'liability'], ['Taxes - GST', 'taxes_gst', 'liability'], ['Unsecured Loan', 'unsecured_loan', 'liability'],
]
const yearOf = (date) => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0)
const key = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase()

export function ledgersStandIn({ TABLES, can, newId, reply, fail, old }) {
  const groups = MAIN.map(([name, code, nature], index) => ({ id: index + 1, name, code, parent_id: null, root_code: code, nature }))
  const at = (code) => groups.find((group) => group.code === code)
  groups.push({ id: 20, name: 'TDS Receivable', code: 'tds_receivable', parent_id: at('other_current_assets').id, root_code: 'other_current_assets', nature: 'asset' })
  groups.push({ id: 21, name: 'Media buyers', code: null, parent_id: at('customers').id, root_code: 'customers', nature: 'asset' })
  const blank = { client_id: null, vendor_id: null, active: true, opening_balance: 0, account_holder: null, account_number: null, account_type: null, ifsc: null, bank_name: null, bank_branch: null, upi_id: null, swift_code: null }
  const ledgers = [
    { ...blank, id: 1, name: 'Sample Bank', group_id: at('bank').id, opening_balance: 250000, account_holder: 'Sample Media LLP', account_number: '50100012345678', ifsc: 'HDFC0001234', bank_name: 'HDFC Bank' },
    { ...blank, id: 2, name: 'Cash', group_id: at('cash').id, opening_balance: 12500.5 },
    { ...blank, id: 3, name: 'Bank charges', group_id: at('expense').id },
    { ...blank, id: 4, name: 'Output IGST', group_id: at('taxes_gst').id, opening_balance: -1800 },
    { ...blank, id: 5, name: 'Old loan', group_id: at('unsecured_loan').id, active: false },
    { ...blank, id: 6, name: 'TDS receivable', group_id: 20 },
  ]
  const line = (ledger_id, debit, credit, position) => ({ position, ledger_id, debit, credit })
  const voucher = (id, kind, number, voucher_date, lines, more) => ({ id, kind, number, voucher_date, financial_year: yearOf(voucher_date), payment_mode: null, reference_number: null, narration: null, ...more, voucher_lines: lines })
  const vouchers = [
    voucher(1, 'payment', '1', '2026-06-02', [line(3, 305, 0, 1), line(1, 0, 305, 2)], { payment_mode: 'Bank transfer', narration: 'Charges of May' }),
    voucher(2, 'receipt', '1', '2026-06-10', [line(1, 59000, 0, 1), line(100000 + TABLES.clients[0].id, 0, 59000, 2)], { payment_mode: 'UPI', reference_number: 'UTR 4471' }),
    voucher(3, 'receipt', '2', '2026-11-20', [line(2, 2500.5, 0, 1), line(100000 + TABLES.clients[1].id, 0, 2500.5, 2)], { payment_mode: 'Cash' }),
    voucher(4, 'journal', '1', '2026-09-30', [line(3, 100, 0, 1), line(4, 18, 0, 2), line(200000 + TABLES.vendors[0].id, 0, 118, 3)], { narration: 'Charges not yet billed' }),
    voucher(5, 'receipt', '9', '2026-02-10', [line(1, 700, 0, 1), line(2, 0, 700, 2)]),
  ]
  const lock = { id: true, locked_until: '2026-02-28' }
  const movedBy = (id, asOn) => vouchers.filter((row) => !asOn || row.voucher_date <= asOn).flatMap((row) => row.voucher_lines)
    .filter((item) => item.ledger_id === id).reduce((sum, item) => sum + Math.round((item.debit - item.credit) * 100), 0) / 100
  const moved = { has: (id) => vouchers.some((row) => row.voucher_lines.some((item) => item.ledger_id === id)) }
  Object.assign(TABLES, { ledger_groups: groups, ledgers, vouchers, books_lock: [lock] })

  function follow(kind, rows, base) {
    const column = `${kind}_id`
    for (let i = ledgers.length - 1; i >= 0; i -= 1) if (ledgers[i][column] && !rows.some((row) => row.id === ledgers[i][column])) ledgers.splice(i, 1)
    for (const row of rows) {
      let ledger = ledgers.find((item) => item[column] === row.id)
      if (!ledger) ledgers.push(ledger = { ...blank, id: base + row.id, [column]: row.id, group_id: at(kind === 'client' ? 'customers' : 'supplier').id })
      const amount = Number(row.opening_balance) || 0
      const credit = kind === 'client' ? row.opening_balance_type === 'credit' : row.opening_balance_type !== 'debit'
      Object.assign(ledger, { name: row.company_name, active: row.status === 1, opening_balance: amount && credit ? -amount : amount })
    }
  }
  const sees = (row) => can(row.client_id ? 'clients.view' : row.vendor_id ? 'vendors.view' : 'ledgers.view')
  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  const denied = () => fail(403, '42501', 'new row violates row-level security policy')

  function writeGroup(method, matched, body) {
    if (!can(`ledgers.${{ POST: 'create', PATCH: 'edit', DELETE: 'delete' }[method]}`)) return method === 'POST' ? denied() : reply([])
    const row = matched[0]
    if (method !== 'POST' && !row) return reply([])
    if (row?.code) return refuse(`The group "${row.name}" is built in, so it cannot be changed.`, 403)
    if (method === 'DELETE') {
      if (ledgers.some((item) => item.group_id === row.id) || groups.some((item) => item.parent_id === row.id)) return refuse(`The group "${row.name}" has ledgers or groups in it, so it cannot be deleted.`)
      groups.splice(groups.indexOf(row), 1)
      return reply([row])
    }
    const next = { ...row, ...(Array.isArray(body) ? body[0] : body) }
    if (groups.some((item) => item !== row && key(item.name) === key(next.name))) return refuse('A group with this name already exists.')
    const parent = groups.find((item) => item.id === next.parent_id)
    if (!parent) return refuse('Choose the parent group.', 400)
    Object.assign(next, { root_code: parent.root_code, nature: parent.nature, code: null, id: row?.id ?? newId() })
    if (row) Object.assign(row, next)
    else groups.push(next)
    return reply([next])
  }

  function writeLedger(method, matched, body) {
    if (method === 'POST') {
      if (!can('ledgers.create')) return denied()
      const next = { ...blank, ...(Array.isArray(body) ? body[0] : body), id: newId() }
      if (ledgers.some((item) => !item.client_id && !item.vendor_id && key(item.name) === key(next.name))) return refuse('A ledger with this name already exists.')
      ledgers.push(next)
      return reply([next])
    }
    const allowed = matched.filter((row) => (method === 'DELETE' ? !row.client_id && !row.vendor_id && can('ledgers.delete') : can(row.client_id ? 'clients.edit' : row.vendor_id ? 'vendors.edit' : 'ledgers.edit')))
    if (method === 'DELETE') {
      if (allowed.some((row) => moved.has(row.id))) return refuse('This ledger has entries in the books, so it cannot be deleted. Make it inactive instead.')
      allowed.forEach((row) => ledgers.splice(ledgers.indexOf(row), 1))
      return reply(allowed)
    }
    if (body.name && ledgers.some((item) => !matched.includes(item) && !item.client_id && !item.vendor_id && key(item.name) === key(body.name))) return refuse('A ledger with this name already exists.')
    allowed.forEach((row) => Object.assign(row, body))
    return reply(allowed)
  }

  return {
    /** Before a request to these tables: what is there now, or why not. */
    before(table) {
      if (!['ledgers', 'ledger_groups', 'vouchers', 'books_lock'].includes(table)) return null
      if (old) return fail(404, 'PGRST205', `Could not find the table 'public.${table}' in the schema cache`)
      follow('client', TABLES.clients, 100000)
      follow('vendor', TABLES.vendors, 200000)
      return null
    },
    read: (table, rows) => (table === 'vouchers' ? rows.filter((row) => can(row.kind === 'journal' ? 'journals.view' : 'payments.view')).map((row) => ({
      ...row,
      voucher_lines: row.voucher_lines.map((item) => {
        const ledger = ledgers.find((one) => one.id === item.ledger_id)
        return { ...item, ledgers: ledger && sees(ledger) ? { name: ledger.name } : null }
      }),
    })) : table !== 'ledgers' ? rows : rows.filter(sees).map((row) => ({
      ...row,
      clients: TABLES.clients.find((item) => item.id === row.client_id) || null,
      vendors: TABLES.vendors.find((item) => item.id === row.vendor_id) || null,
    }))),
    write: (table, method, matched, body) => (table === 'ledgers' ? writeLedger(method, matched, body) : table === 'ledger_groups' ? writeGroup(method, matched, body) : null),
    balances(params, args) {
      if (old) return fail(404, 'PGRST202', 'Could not find the function public.ledger_balances in the schema cache')
      if (!can('ledgers.balances')) return refuse('You do not have permission to see closing balances.', 403)
      const offset = Number(params.get('offset') || 0)
      return reply(ledgers.filter(sees).sort((a, b) => a.id - b.id).slice(offset, offset + Number(params.get('limit') || 1000))
        .map((row) => ({ ledger_id: row.id, opening: row.opening_balance, closing: row.opening_balance + movedBy(row.id, args?.p_as_on) })))
    },
    rpc: {
      save_voucher: ({ p_id, p_voucher, p_lines }) => {
        const { kind } = p_voucher
        const may = kind === 'journal' ? (p_id ? 'journals.edit' : 'journals.create') : p_id ? 'payments.edit' : 'payments.record'
        if (!can(may)) return refuse(`You do not have permission to ${p_id ? 'edit' : 'add'} ${kind}s.`, 403)
        const answer = (row) => reply({ ...row, voucher_lines: undefined, lines: row.voucher_lines })
        const twice = !p_id && vouchers.find((row) => row.request_id && row.request_id === p_voucher.request_id)
        if (twice) return answer(twice)
        const was = vouchers.find((row) => row.id === p_id)
        if (p_id && !was) return refuse('This entry was removed, so it could not be saved.', 404)
        if ([p_voucher.voucher_date, was?.voucher_date].some((date) => date && lock.locked_until && date <= lock.locked_until)) return refuse(`Entries are locked up to ${lock.locked_until}.`)
        const sum = (side) => p_lines.reduce((all, item) => all + Math.round((item[side] || 0) * 100), 0)
        if (sum('debit') !== sum('credit')) return refuse('Debit and credit must be equal.', 400)
        const off = p_lines.map((item) => ledgers.find((one) => one.id === item.ledger_id)).find((one) => !one.active && !was?.voucher_lines.some((item) => item.ledger_id === one.id))
        if (off) return refuse(`"${off.name}" is inactive, so it cannot be used.`)
        const year = yearOf(p_voucher.voucher_date)
        const others = vouchers.filter((row) => row !== was && row.kind === kind && row.financial_year === year)
        if (p_voucher.number && others.some((row) => row.number === p_voucher.number)) return refuse(`The number ${p_voucher.number} is already used in this financial year.`)
        const number = p_voucher.number || String(Math.max(0, ...others.map((row) => Number(row.number)).filter(Number.isFinite)) + 1)
        const row = voucher(was?.id ?? newId(), kind, number, p_voucher.voucher_date, p_lines.map((item, index) => line(item.ledger_id, item.debit || 0, item.credit || 0, index + 1)),
          { payment_mode: p_voucher.payment_mode || null, reference_number: p_voucher.reference_number || null, narration: p_voucher.narration || null, request_id: was ? was.request_id : p_voucher.request_id })
        if (was) Object.assign(was, row)
        else vouchers.push(row)
        return answer(row)
      },
      delete_vouchers: ({ p_ids }) => {
        const found = vouchers.filter((row) => p_ids.includes(row.id))
        if (found.some((row) => !can(row.kind === 'journal' ? 'journals.delete' : 'payments.delete'))) return refuse('You do not have permission to delete entries.', 403)
        const kept = found.filter((row) => lock.locked_until && row.voucher_date <= lock.locked_until)
        const gone = found.filter((row) => !kept.includes(row))
        gone.forEach((row) => vouchers.splice(vouchers.indexOf(row), 1))
        return reply({ deleted: gone.map((row) => row.id), kept: kept.map((row) => ({ id: row.id, name: row.number, reason: `Entries are locked up to ${lock.locked_until}.` })) })
      },
      set_books_lock: ({ p_until }) => {
        if (!can('books.lock')) return refuse('You do not have permission to lock entries.', 403)
        lock.locked_until = p_until
        return reply(p_until)
      },
    },
  }
}
