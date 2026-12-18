// The preview's stand-in for supabase/migrations/20261217150000_vendor_details.sql:
// save_vendor(), delete_vendors(), and the checks, guards and row rules they rely on. It
// copies the rules, not the SQL; the SQL itself is tested by supabase/tests/vendors.sql.
const CHILDREN = ['vendor_dispatch_addresses', 'vendor_opening_bills', 'vendor_documents']
const GSTIN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$/
const COLUMNS = [
  'company_name', 'alias', 'vendor_type', 'contact_person', 'country_code', 'country_dialcode', 'contact', 'alternate_dialcode', 'alternate_contact',
  'email', 'status', 'media_id', 'sub_media_id', 'gstin', 'gstin_date', 'registration', 'pan_number', 'entity_type', 'cin', 'tds_percentage', 'tds_section',
  'payment_term_value', 'payment_term_months', 'payment_term_type', 'payment_term_invoice_date', 'late_interest_rate', 'opening_balance', 'opening_balance_type',
  'dispatch_same_as_billing', 'vendor_bank_name', 'vendor_ifsc_code', 'vendor_account_number', 'vendor_confirm_account_number',
]
const nameKey = (name) => String(name || '').replace(/\s+/g, ' ').trim().toLowerCase()
const byId = (a, b) => a.id - b.id

class Refusal extends Error {
  constructor(status, message, code = `PT${status}`) { super(message); Object.assign(this, { status, code }) }
}
const refuse = (status, message, code) => { throw new Refusal(status, message, code) }
const must = (holds, name) => { if (!holds) refuse(400, `new row violates check constraint "${name}"`, '23514') }

export function vendorsStandIn({ TABLES, can, newId, reply, fail, old }) {
  if (!old) {
    for (const table of CHILDREN) TABLES[table] = []
    for (const vendor of TABLES.vendors) Object.assign(vendor, Object.fromEntries(COLUMNS.filter((column) => !(column in vendor)).map((column) => [column, null])), { dispatch_same_as_billing: true })
    for (const address of TABLES.vendor_addresses) Object.assign(address, { address_name: null, address_line2: null, gstin: null })
  }
  const of = (table, id) => TABLES[table].filter((row) => row.vendor_id === id).sort(byId)
  const full = (vendor) => ({ ...vendor, ...Object.fromEntries(['vendor_addresses', ...CHILDREN].map((table) => [table, of(table, vendor.id)])) })
  const orderOf = (address) => TABLES.salesorder.some((order) => order.vendor_address_id === address.id)
  function nameIsFree(next, before) {
    if (nameKey(next.company_name) !== nameKey(before?.company_name)
      && TABLES.vendors.some((other) => other.id !== next.id && nameKey(other.company_name) === nameKey(next.company_name))) refuse(409, 'A vendor with this name already exists.')
  }

  function save({ p_id: id, p_vendor: sent, p_addresses: addresses, p_dispatch: dispatch, p_bills: bills }) {
    if (!can(id == null ? 'vendors.create' : 'vendors.edit')) refuse(403, `You do not have permission to ${id == null ? 'add' : 'edit'} vendors.`)
    const unknown = Object.keys(sent).filter((key) => !COLUMNS.includes(key))
    if (unknown.length) console.error('save_vendor: not columns of vendors:', unknown)
    const row = Object.fromEntries(COLUMNS.map((column) => [column, sent[column] ?? null]))
    row.company_name = String(row.company_name || '').trim()
    if (!row.company_name) refuse(400, 'Enter the company name.')
    if (addresses?.filter((address) => address.is_default).length !== 1) refuse(400, 'Choose the main billing address.')
    const before = id == null ? null : TABLES.vendors.find((vendor) => vendor.id === id)
    if (id != null && !before) refuse(404, 'This vendor was removed, so it could not be saved.')
    if (bills.length) {
      const sum = bills.reduce((total, bill) => total + (['purchase', 'credit_note'].includes(bill.bill_type) ? 1 : -1) * (bill.total_amount - (bill.paid_amount || 0)), 0)
      Object.assign(row, { opening_balance: Math.abs(Math.round(sum * 100) / 100), opening_balance_type: sum < 0 ? 'debit' : 'credit' })
    } else if (!row.opening_balance) Object.assign(row, { opening_balance: null, opening_balance_type: null })
    must(row.payment_term_months == null || row.payment_term_value == null, 'one payment term')
    must(row.alternate_contact == null || /^[0-9]{4,15}$/.test(row.alternate_contact), 'vendors_alternate_contact_digits')
    must(row.late_interest_rate == null || (row.late_interest_rate >= 0 && row.late_interest_rate <= 100), 'vendors_late_interest_rate_range')

    // Everything is checked before anything is written: all of it, or none of it.
    const vendorId = id ?? newId()
    nameIsFree({ ...row, id: vendorId }, before)
    const next = (table, rows) => rows.map((sentRow) => {
      if (sentRow.id && !of(table, vendorId).some((saved) => saved.id === sentRow.id)) refuse(409, 'An address was removed by someone else. Close this form and open the vendor again.')
      must(sentRow.gstin == null || GSTIN.test(sentRow.gstin), `${table}_gstin_shape`)
      return { ...sentRow, vendor_id: vendorId, id: sentRow.id || newId() }
    })
    const nextAddresses = next('vendor_addresses', addresses.map((address) => ({ ...address, address: address.address ?? '', state: address.state ?? '' })))
    const gone = of('vendor_addresses', vendorId).find((address) => !nextAddresses.some((kept) => kept.id === address.id) && orderOf(address))
    if (gone) refuse(409, `A purchase order uses the address "${gone.address_name || gone.address || gone.city || 'without details'}", so it cannot be removed.`)
    const nextDispatch = next('vendor_dispatch_addresses', dispatch)
    if (!row.dispatch_same_as_billing && !nextDispatch.some((address) => address.is_default)) refuse(400, 'Choose the dispatch address to use.')
    const nextBills = bills.map((bill) => {
      must(String(bill.bill_number || '').trim() && bill.total_amount > 0 && bill.paid_amount >= 0 && bill.paid_amount <= bill.total_amount && !(bill.due_date < bill.bill_date), 'vendor_opening_bills')
      return { ...bill, vendor_id: vendorId, id: newId(), pending_amount: bill.total_amount - bill.paid_amount }
    })

    const vendor = before || { id: vendorId, vendor_document_file_path: null, vendor_document_file_name: null }
    Object.assign(vendor, row)
    if (!before) TABLES.vendors.unshift(vendor)
    for (const [table, rows] of [['vendor_addresses', nextAddresses], ['vendor_dispatch_addresses', nextDispatch], ['vendor_opening_bills', nextBills]]) {
      // In place: the orders of the preview hold on to this array.
      const others = TABLES[table].filter((saved) => saved.vendor_id !== vendorId)
      TABLES[table].splice(0, TABLES[table].length, ...others, ...rows)
    }
    return full(vendor)
  }

  function remove({ p_ids: ids }) {
    if (!can('vendors.delete')) refuse(403, 'You do not have permission to delete vendors.')
    const answer = { deleted: [], kept: [], files: [] }
    for (const id of ids) {
      const vendor = TABLES.vendors.find((row) => row.id === id)
      if (!vendor) continue
      if (of('vendor_addresses', id).some(orderOf)) {
        answer.kept.push({ id, name: vendor.company_name, reason: `This vendor has purchase orders, so it cannot be deleted.${vendor.status === 1 ? ' Make it inactive instead.' : ''}` })
        continue
      }
      answer.files.push(...new Set([...of('vendor_documents', id).map((row) => row.file_path), vendor.vendor_document_file_path].filter(Boolean)))
      TABLES.vendors.splice(TABLES.vendors.indexOf(vendor), 1)
      for (const table of ['vendor_addresses', ...CHILDREN]) TABLES[table].splice(0, TABLES[table].length, ...TABLES[table].filter((row) => row.vendor_id !== id))
      answer.deleted.push(id)
    }
    return answer
  }

  const answer = (work) => {
    try { return reply(work()) } catch (error) {
      if (!(error instanceof Refusal)) throw error
      return fail(error.status, error.code, error.message)
    }
  }

  return {
    children: CHILDREN,
    rpc(name, args) {
      if (old) return fail(404, 'PGRST202', `Could not find the function public.${name} in the schema cache`)
      if (name === 'save_vendor' && window.__crmFail === 'save') { window.__crmFail = null; return fail(500, 'XX000', 'The database is restarting.') }
      return answer(() => (name === 'save_vendor' ? save(args) : remove(args)))
    },
    /** `place.state=eq.X` and the like: vendors with one address that answers all of them. */
    inPlace(rows, params, test) {
      const wanted = [...params].filter(([key]) => key.startsWith('place.'))
      wanted.forEach(([key]) => params.delete(key))
      return wanted.length ? rows.filter((row) => of('vendor_addresses', row.id).some((address) => wanted.every(([key, value]) => test(address, key.slice(6), value)))) : rows
    },
    embed: (vendor, select) => ({ ...vendor, ...Object.fromEntries(['vendor_addresses', ...(old ? [] : CHILDREN)].filter((table) => new RegExp(`(^|[ ,])${table}\\(`).test(select)).map((table) => [table, of(table, vendor.id)])) }),
    /** Row rules and triggers for a direct write; null lets the request go on. */
    write(table, method, matched, body) {
      if (table === 'vendors' && method === 'PATCH' && !can('vendors.edit')) return reply([])
      if (table !== 'vendor_documents') return null
      if (method === 'POST') {
        if (!can('vendors.create') && !can('vendors.edit')) return fail(403, '42501', 'new row violates row-level security policy')
        for (const row of [body].flat()) {
          const vendor = TABLES.vendors.find((item) => item.id === row.vendor_id)
          if (!row.file_path.startsWith(`vendors_documents/${vendor?.id}/`)) return fail(400, '23514', 'vendor_documents_own_folder')
          Object.assign(row, { uploaded_by: 'preview-user', created_at: new Date().toISOString() })
          if (!vendor.vendor_document_file_path) Object.assign(vendor, { vendor_document_file_path: row.file_path, vendor_document_file_name: row.file_name })
        }
      }
      if (method === 'DELETE') {
        for (const row of matched) {
          const vendor = TABLES.vendors.find((item) => item.id === row.vendor_id)
          if (vendor?.vendor_document_file_path === row.file_path) Object.assign(vendor, { vendor_document_file_path: null, vendor_document_file_name: null })
        }
      }
      return null
    },
  }
}
