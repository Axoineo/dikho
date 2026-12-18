// The preview's stand-in for supabase/migrations/20261217120000_client_details.sql:
// save_client(), delete_clients(), the checks, guards and row rules they rely on,
// the Storage folder and the GST directory. It copies the rules, not the SQL; the
// SQL itself is tested by supabase/tests/clients.sql.
const CHILDREN = ['client_addresses', 'client_opening_bills', 'client_documents']
const ENTITY_TYPES = ['Proprietorship', 'HUF', 'Partnership firm', 'LLP', 'Private limited company', 'Public limited company', 'AOP', 'Trust', 'Others']
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$/

// Each reads like the constraint of the same name.
const short = (max) => (value) => value == null || String(value).length <= max
const CHECKS = {
  clients: {
    clients_entity_type_known: (r) => r.entity_type == null || ENTITY_TYPES.includes(r.entity_type),
    clients_cin_shape: (r) => r.cin == null || /^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/.test(r.cin),
    clients_credit_period_whole: (r) => (r.credit_period == null && r.credit_period_unit == null)
      || (Number.isInteger(r.credit_period) && r.credit_period >= 0 && r.credit_period <= 3650 && ['days', 'months'].includes(r.credit_period_unit)),
    clients_late_interest_rate_range: (r) => r.late_interest_rate == null || (r.late_interest_rate >= 0 && r.late_interest_rate <= 100),
    clients_opening_balance_whole: (r) => (r.opening_balance == null && r.opening_balance_type == null)
      || (r.opening_balance >= 0 && ['debit', 'credit'].includes(r.opening_balance_type)),
    clients_billing_address_name_length: (r) => short(100)(r.billing_address_name),
  },
  client_addresses: {
    client_addresses_kind_check: (r) => ['billing', 'shipping'].includes(r.kind),
    client_addresses_gstin_check: (r) => r.gstin == null || GSTIN.test(r.gstin),
    client_addresses_is_default_check: (r) => r.kind === 'shipping' || !r.is_default,
    client_addresses_pincode_check: (r) => short(12)(r.pincode),
    client_addresses_address_name_check: (r) => short(100)(r.address_name),
  },
  client_opening_bills: {
    client_opening_bills_bill_number_check: (r) => String(r.bill_number || '').trim().length >= 1 && String(r.bill_number).length <= 60,
    client_opening_bills_total_amount_check: (r) => r.total_amount > 0,
    client_opening_bills_received_range: (r) => r.received_amount >= 0 && r.received_amount <= r.total_amount,
    client_opening_bills_due_after_date: (r) => !r.bill_date || !r.due_date || r.due_date >= r.bill_date,
  },
  client_documents: {
    client_documents_own_folder: (r) => String(r.file_path).startsWith(`clients_documents/${r.client_id}/`),
    client_documents_file_size_check: (r) => r.file_size >= 1 && r.file_size <= 10485760,
    client_documents_mime_type_check: (r) => ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(r.mime_type),
  },
}
const CLIENT_COLUMNS = [
  'company_name', 'contact_person', 'designation', 'country_dialcode', 'contact', 'alternate_dialcode', 'alternate_contact', 'email', 'status',
  'gstin', 'gstin_date', 'registration', 'pan_number', 'entity_type', 'cin', 'tds_percentage', 'tds_section', 'billing_address_name',
  'address_line1', 'address_line2', 'city', 'state', 'pincode', 'country', 'shipping_same_as_billing', 'credit_period', 'credit_period_unit',
  'late_interest_rate', 'opening_balance', 'opening_balance_type',
]
const nameKey = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase()

class Refusal extends Error {
  constructor(status, code, message) { super(message); Object.assign(this, { status, code }) }
}
const refuse = (status, code, message) => { throw new Refusal(status, code, message) }
const DENIED = (table) => refuse(403, '42501', `new row violates row-level security policy for table "${table}"`)

function check(table, row) {
  const broken = Object.entries(CHECKS[table] || {}).find(([, holds]) => !holds(row))
  if (broken) refuse(400, '23514', `new row for relation "${table}" violates check constraint "${broken[0]}"`)
}

export function clientsStandIn({ TABLES, can, newId, reply, fail, old }) {
  const FILES = new Map()
  if (!old) {
    for (const table of CHILDREN) TABLES[table] = []
    for (const client of TABLES.clients) {
      Object.assign(client, Object.fromEntries(CLIENT_COLUMNS.filter((column) => !(column in client)).map((column) => [column, null])), { shipping_same_as_billing: true })
    }
  }

  const ordersOf = (client) => TABLES.salesorder.some((order) => !order.vendor_address_id && nameKey(order.company) === nameKey(client.company_name))
  const twinOf = (client) => TABLES.clients.some((other) => other.id !== client.id && nameKey(other.company_name) === nameKey(client.company_name))
  const full = (client) => ({ ...client, ...Object.fromEntries(CHILDREN.map((table) => [table, TABLES[table].filter((row) => row.client_id === client.id).sort((a, b) => a.id - b.id)])) })

  // What the two triggers and the checks do on every way in, direct writes included.
  function checkClient(next, before) {
    if (!old) check('clients', next)
    if (!old && nameKey(next.company_name) !== nameKey(before?.company_name) && twinOf(next)) refuse(409, 'PT409', 'A client with this name already exists.')
  }
  function dropClient(client) {
    if (!old && ordersOf(client) && !twinOf(client)) refuse(409, 'PT409', `This client has sales orders, so it cannot be deleted.${client.status === 1 ? ' Make it inactive instead.' : ''}`)
    TABLES.clients.splice(TABLES.clients.indexOf(client), 1)
    if (!old) for (const table of CHILDREN) TABLES[table] = TABLES[table].filter((row) => row.client_id !== client.id)
  }

  function saveClient({ p_id: id, p_client: sent, p_addresses: addresses, p_bills: bills }) {
    if (!can(id == null ? 'clients.create' : 'clients.edit')) refuse(403, 'PT403', `You do not have permission to ${id == null ? 'add' : 'edit'} clients.`)
    const row = { ...Object.fromEntries(CLIENT_COLUMNS.map((column) => [column, sent[column] ?? null])) }
    row.company_name = String(row.company_name || '').trim()
    if (!row.company_name) refuse(400, 'PT400', 'Enter the company name.')
    row.status ??= 1
    row.shipping_same_as_billing ??= true
    const before = id == null ? null : TABLES.clients.find((client) => client.id === id)
    if (id != null && !before) refuse(404, 'PT404', 'This client was removed, so it could not be saved.')
    if (bills?.length) {
      const sum = bills.reduce((total, bill) => total + (['sale', 'debit_note'].includes(bill.bill_type || 'sale') ? 1 : -1) * (bill.total_amount - (bill.received_amount || 0)), 0)
      row.opening_balance = Math.abs(Math.round(sum * 100) / 100)
      row.opening_balance_type = sum < 0 ? 'credit' : 'debit'
    } else if (!bills && before && TABLES.client_opening_bills.some((bill) => bill.client_id === id)) {
      Object.assign(row, { opening_balance: before.opening_balance, opening_balance_type: before.opening_balance_type })
    } else if (!row.opening_balance) Object.assign(row, { opening_balance: null, opening_balance_type: null })

    // Everything is checked before anything is written: all of it, or none of it.
    const clientId = id ?? newId()
    checkClient({ ...row, id: clientId }, before)
    const mine = TABLES.client_addresses.filter((address) => address.client_id === clientId)
    const nextAddresses = (addresses || mine).map((address) => {
      if (address.id && !mine.some((other) => other.id === address.id)) refuse(409, 'PT409', 'An address was removed by someone else. Close this form and open the client again.')
      const next = { is_default: false, country: 'India', ...address, client_id: clientId, id: address.id || newId() }
      check('client_addresses', next)
      return next
    })
    if (nextAddresses.filter((address) => address.is_default).length > 1) refuse(409, '23505', 'duplicate key value violates unique constraint "client_addresses_one_in_use"')
    if (!row.shipping_same_as_billing && !nextAddresses.some((address) => address.is_default)) refuse(400, 'PT400', 'Choose the shipping address to use.')
    const nextBills = bills?.map((bill) => {
      const next = { bill_type: 'sale', received_amount: 0, ...bill, client_id: clientId, id: newId() }
      check('client_opening_bills', next)
      return { ...next, pending_amount: next.total_amount - next.received_amount }
    })

    const client = before || { id: clientId }
    Object.assign(client, row)
    if (!before) TABLES.clients.unshift(client)
    TABLES.client_addresses = [...TABLES.client_addresses.filter((address) => address.client_id !== clientId), ...nextAddresses]
    if (nextBills) TABLES.client_opening_bills = [...TABLES.client_opening_bills.filter((bill) => bill.client_id !== clientId), ...nextBills]
    return full(client)
  }

  function deleteClients({ p_ids: ids }) {
    if (!can('clients.delete')) refuse(403, 'PT403', 'You do not have permission to delete clients.')
    if (!ids?.length || ids.length > 100) refuse(400, 'PT400', 'Choose between 1 and 100 clients to delete.')
    const answer = { deleted: [], kept: [], files: [] }
    for (const id of [...new Set(ids)].sort((a, b) => a - b)) {
      const client = TABLES.clients.find((row) => row.id === id)
      if (!client) continue
      const files = TABLES.client_documents.filter((row) => row.client_id === id).map((row) => row.file_path)
      try {
        dropClient(client)
        answer.deleted.push(id)
        answer.files.push(...files)
      } catch (error) {
        if (error.code !== 'PT409') throw error
        answer.kept.push({ id, name: client.company_name, reason: error.message })
      }
    }
    return answer
  }

  // Makes the next request of a kind fail: window.__crmFail = 'save' | 'upload' | 'network'.
  function planned(kind) {
    if (window.__crmFail !== kind) return false
    window.__crmFail = null
    return true
  }
  const answer = (work) => {
    if (planned('network')) return Promise.reject(new TypeError('Failed to fetch'))
    try { return reply(work()) } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return fail(error.status, error.code, error.message)
    }
  }

  return {
    children: CHILDREN,
    /** Adds the rows a select asks for; on an old database that relation does not exist. */
    embed: (client, select) => ({ ...client, ...Object.fromEntries(CHILDREN.filter((table) => select.includes(`${table}(`)).map((table) => [table, full(client)[table]])) }),
    rpc(name, args) {
      if (old) return fail(404, 'PGRST202', `Could not find the function public.${name} in the schema cache`)
      if (name === 'save_client') return planned('save') ? fail(500, 'XX000', 'The database is restarting.') : answer(() => saveClient(args))
      return answer(() => deleteClients(args))
    },
    /** Row rules, checks and triggers for a direct write; null lets the request go on. */
    write(table, method, matched, body) {
      const key = { POST: 'clients.create', PATCH: 'clients.edit', DELETE: 'clients.delete' }[method]
      const mayEdit = can('clients.create') || can('clients.edit')
      try {
        if (table === 'clients') {
          // A row one may not change is simply not found; adding is refused outright.
          if (!can(key)) return method === 'POST' ? DENIED(table) : reply([])
          if (method === 'POST') [body].flat().forEach((row) => checkClient({ ...row, id: null }, null))
          if (method === 'PATCH') matched.forEach((row) => checkClient({ ...row, ...body }, row))
          if (method === 'DELETE') { matched.forEach(dropClient); return reply(matched) }
        } else if (table === 'client_documents') {
          if (method === 'PATCH' || (method === 'DELETE' && !can('clients.edit') && !can('clients.delete'))) return reply([])
          if (method === 'POST') {
            if (!mayEdit) DENIED(table)
            ;[body].flat().forEach((row) => { check(table, row); Object.assign(row, { uploaded_by: 'preview-user', created_at: new Date().toISOString() }) })
          }
        }
        return null
      } catch (error) {
        if (!(error instanceof Refusal)) throw error
        return fail(error.status, error.code, error.message)
      }
    },
    /** /storage/v1/object/...: keeps files in memory. */
    storage(url, method, body) {
      const path = decodeURIComponent(url.pathname.replace(/^.*\/storage\/v1\/object\//, ''))
      const no = (status, message) => reply({ statusCode: String(status), error: message, message }, { status: 400 })
      if (method === 'DELETE') {
        const gone = JSON.parse(body).prefixes.filter((name) => FILES.delete(name))
        return reply(gone.map((name) => ({ name })))
      }
      if (path.startsWith('sign/')) {
        const name = path.replace(/^sign\/Dikho\//, '')
        return FILES.has(name) ? reply({ signedURL: `/object/sign/Dikho/${name}?token=preview` }) : no(404, 'Object not found')
      }
      const name = path.replace(/^Dikho\//, '')
      if (planned('upload')) return no(500, 'The file store is busy.')
      const [folder, id, file, ...deeper] = name.split('/')
      const kind = { clients_documents: 'clients', vendors_documents: 'vendors', items_images: 'items' }[folder]
      const known = kind && file && !deeper.length && TABLES[kind].some((row) => String(row.id) === id)
      if (kind && (!known || !(can(`${kind}.create`) || can(`${kind}.edit`)))) return no(403, 'new row violates row-level security policy')
      FILES.set(name, body)
      return reply({ Id: name, Key: `Dikho/${name}` })
    },
    files: FILES,
    /**
     * The GST directory. Nothing is looked up: the PAN's first letters choose the
     * answer (ZZ no record, YY cancelled, XX limit reached). ?gst=v2 adds the address
     * the fuller subscription would return.
     */
    gstn(gstin, v2) {
      const pan = gstin.slice(2, 12)
      const data = (status, message) => reply({ success: false, error: { message } }, { status })
      if (pan.startsWith('ZZ')) return data(404, 'No record')
      if (pan.startsWith('XX')) return data(429, 'Too many GST lookups.')
      const constitution = { P: 'Proprietorship', F: 'Partnership', C: 'Private Limited Company', H: 'Hindu Undivided Family' }[pan[3]] || 'Society/ Club/ Trust/ AOP'
      return reply({ success: true, data: { taxpayer: {
        pan, legalName: `SAMPLE ${pan.slice(0, 5)} TRADERS`, tradeName: '', constitution, taxpayerType: 'Regular',
        status: pan.startsWith('YY') ? 'Cancelled' : 'Active', registrationDate: '01/07/2017',
        address: v2 ? { street: '12, Sample Street', city: 'Surat', district: 'Surat', pincode: '395007', state: 'Gujarat' } : {},
      } } })
    },
  }
}
