// Every read and write of sales invoices. The functions in 20261219120000_invoices.sql
// decide who may do what, work out the amounts and enter invoices in the books.
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { one } from '../ledgers/ledgerApi'
import { removeFiles, storeFile } from '../parties/partyDocuments'

const settledOf = (row) => Math.round((row.invoice_settlements || []).reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0)) / 100

/** The invoices of a period, without their lines, each with what receipts settle of it. */
export async function fetchInvoices([from, to]) {
  const rows = await fetchAll((first, last) => {
    let request = supabase.from('sales_invoices').select('*, invoice_settlements(amount)')
    if (from) request = request.gte('invoice_date', from)
    if (to) request = request.lte('invoice_date', to)
    return request.order('id').range(first, last)
  }, 'invoices')
  return rows.map((row) => { const { invoice_settlements: _left, ...rest } = row; return { ...rest, settled: settledOf(row) } })
}

/** One invoice with its lines, charges, files and receipts. */
export async function fetchInvoice(id) {
  const row = /^\d{1,18}$/.test(String(id)) ? await one(supabase.rpc('get_invoice', { p_id: Number(id) })) : null
  if (!row) throw new Error('This invoice was removed, or you may no longer see it.')
  return row
}

/** The ids of the invoices entered just before and after one; before a new one is the latest. */
export async function fetchInvoiceNeighbours(id) {
  const next = (request, ascending) => one(request.order('id', { ascending }).limit(1)).then((rows) => rows[0]?.id ?? null)
  const ids = () => supabase.from('sales_invoices').select('id')
  if (!id) return { previous: await next(ids(), false), next: null }
  const [previous, following] = await Promise.all([next(ids().lt('id', id), false), next(ids().gt('id', id), true)])
  return { previous, next: following }
}

/** { company, settings, ledgers, banks, locked_until }: see invoice_choices(). */
export const fetchInvoiceChoices = () => one(supabase.rpc('invoice_choices'))

/** The clients an invoice can be for, with what the form fills in from them. */
export const fetchInvoiceClients = () => fetchAll((from, to) => supabase.from('clients')
  .select('id, company_name, contact_person, gstin, pan_number, status, address_line1, address_line2, city, state, pincode, country, client_addresses(*)')
  .order('company_name').order('id').range(from, to), 'clients')

/** The sales orders an invoice can be made for, newest first. */
export const fetchOrdersToInvoice = () => fetchAll((from, to) => supabase.from('salesorder').select('id, order_number, company, client_id, cancelled_at')
  .is('vendor_address_id', null).order('id', { ascending: false }).range(from, to), 'sales orders')

/** Adds (`id` null) or replaces an invoice, and returns it as fetchInvoice() does. */
export const saveInvoice = (id, sent) => one(supabase.rpc('save_invoice', { p_id: id, ...sent }))

/** { done: [ids], kept: [{ id, name, reason }] }. */
export const cancelInvoices = (ids, reason) => one(supabase.rpc('cancel_invoices', { p_ids: ids, p_reason: reason || null }))

/** Deletes what may go, with its files: { deleted: [ids], kept: [{ id, name, reason }] }. */
export async function deleteInvoices(rows) {
  const files = await one(supabase.from('invoice_files').select('invoice_id, file_path').in('invoice_id', rows.map((row) => row.id)))
  const answer = await one(supabase.rpc('delete_invoices', { p_ids: rows.map((row) => row.id) }))
  await removeFiles(files.filter((file) => answer.deleted.includes(file.invoice_id)).map((file) => file.file_path))
  return answer
}

export const INVOICE_FILES = { most: 10, megabytes: 2 }
/** As saveOrderFiles(): returns [{ name, error }] of the files that failed. */
export async function saveInvoiceFiles(id, files, removed) {
  const failed = []
  for (const row of removed) {
    try {
      if (!(await one(supabase.from('invoice_files').delete().eq('id', row.id).select('id'))).length) throw new Error('It may have been removed already, or you may not have permission.')
      await removeFiles([row.file_path])
    } catch (error) {
      failed.push({ name: row.file_name, error })
    }
  }
  for (const [index, { file }] of files.entries()) {
    try {
      await storeFile({ table: 'invoice_files', owner: 'invoice_id', folder: 'invoice_files' }, id, file, index)
    } catch (error) {
      failed.push({ name: file.name, error })
    }
  }
  return failed
}

/** The invoices of a client a receipt can settle, with what each still owes. */
export const fetchOpenInvoices = (clientId, voucherId = null) => one(supabase.rpc('open_invoices', { p_client: clientId, p_voucher: voucherId }))

/** What a receipt settles now: [{ invoice_id, amount, adjust_ledger_id, adjust_amount }]. */
export const fetchSettlements = (voucherId) => one(supabase.from('invoice_settlements').select('invoice_id, amount, adjust_ledger_id, adjust_amount').eq('voucher_id', voucherId))

/** save_voucher() for a receipt, with the invoices it settles. */
export const saveReceipt = (id, [voucher, lines], settlements) => one(supabase.rpc('save_receipt', { p_id: id, p_voucher: voucher, p_lines: lines, p_settlements: settlements }))
