// Every read and write of receipts, payments and journals. They are written only by
// save_voucher() and delete_vouchers() in 20261217180000_ledgers.sql.
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { financialYear } from '../../lib/voucherRecord'

const COLUMNS = 'id, kind, number, voucher_date, payment_mode, reference_number, narration, voucher_lines(position, ledger_id, debit, credit, ledgers(name))'

async function data(request) {
  const { data: found, error } = await request
  if (error) throw error
  return found
}

export const fetchVouchers = ({ kind, many }, from, to) => fetchAll((first, last) => {
  let request = supabase.from('vouchers').select(COLUMNS).eq('kind', kind)
  if (from) request = request.gte('voucher_date', from)
  if (to) request = request.lte('voucher_date', to)
  return request.order('id').range(first, last)
}, many)

export async function fetchVoucher({ kind, one }, id) {
  const row = await data(supabase.from('vouchers').select(COLUMNS).eq('kind', kind).eq('id', id).maybeSingle())
  if (!row) throw new Error(`This ${one} was removed, or you may no longer see it.`)
  return row
}

/** Every number used for this kind in the financial year of a date. */
export async function fetchNumbers({ kind, many }, date) {
  const rows = await fetchAll((first, last) => supabase.from('vouchers').select('id, number').eq('kind', kind).eq('financial_year', financialYear(date)).order('id').range(first, last), many)
  return rows.map((row) => row.number)
}

export const saveVoucher = (id, [voucher, lines]) => data(supabase.rpc('save_voucher', { p_id: id, p_voucher: voucher, p_lines: lines }))

/** { deleted: [ids], kept: [{ id, name, reason }] }. The database takes 100 at a time. */
export async function deleteVouchers(rows) {
  const answer = { deleted: [], kept: [] }
  for (let i = 0; i < rows.length; i += 100) {
    const { deleted, kept } = await data(supabase.rpc('delete_vouchers', { p_ids: rows.slice(i, i + 100).map((row) => row.id) }))
    answer.deleted.push(...deleted)
    answer.kept.push(...kept)
  }
  return answer
}

/** The date up to which nothing may change, or null. */
export const fetchLock = async () => (await data(supabase.from('books_lock').select('locked_until').maybeSingle()))?.locked_until || null
export const setLock = (until) => data(supabase.rpc('set_books_lock', { p_until: until || null }))
