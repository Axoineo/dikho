// Every read and write of a client or vendor that the screens share. `kind` is CLIENT or
// VENDOR (src/lib/clientRecord.js, src/lib/vendorRecord.js). Row rules and the functions
// in 20261217120000_client_details.sql and 20261217150000_vendor_details.sql decide who
// may do what.
import { supabase } from '../../lib/supabase'
import { formToParty } from '../../lib/partyRecord'
import { fetchAll } from '../../lib/fetchAll'
import { escapeLike } from '../../lib/postgrestSearch'
import { removeFiles } from './partyDocuments'

/** A row with everything that belongs to it. */
const complete = ({ parts }) => ['*', ...parts.map((part) => `${part}(*)`)].join(', ')

// The codes a database without the migration answers with: no such function,
// relation, table or column.
const OLD_DATABASE = new Set(['PGRST200', 'PGRST202', 'PGRST204', 'PGRST205', '42703', '42P01', '42883'])
export const isOldDatabase = (error) => OLD_DATABASE.has(error?.code)

export const isOffline = (error) => /failed to fetch|networkerror|load failed/i.test(error?.message || '')

/** What went wrong, in words for the person at the screen. */
export function errorText(error) {
  if (isOldDatabase(error)) return 'This needs a database update that has not been applied yet.'
  if (error?.code === '42501' || /row-level security/i.test(error?.message || '')) return 'You do not have permission to do this.'
  // Class 22: a number too large, or a character the database cannot hold.
  if (error?.code === '23514' || /^22/.test(error?.code || '')) return 'The database refused one of the values. Check them and try again.'
  if (isOffline(error)) return 'Could not reach the server. Check your connection and try again.'
  return error?.message || 'Something went wrong. Please try again.'
}

/**
 * One page of a list: { rows, total }. `query` is { columns, narrow }: what to read of
 * each row, and narrow(request, sort), which adds the filters and the order.
 */
export async function listParties({ table }, { columns, narrow }, sort, from, to) {
  const { data, count, error } = await narrow(supabase.from(table).select(columns, { count: 'exact' }), sort).range(from, to)
  // Past the last row (deletes shrank the list under this page) is an empty page.
  if (error?.code === 'PGRST103') return { rows: [], total: count || 0 }
  if (error) throw error
  return { rows: data || [], total: count || 0 }
}

/** Every row the query matches, with addresses: for the export. `ids` narrows it to the ticked rows. */
export function exportedParties({ table, many }, { exported, narrow }, sort, ids) {
  return fetchAll((from, to) => {
    const request = supabase.from(table).select(exported)
    return narrow(ids ? request.in('id', ids) : request, sort).range(from, to)
  }, many)
}

/** Every row with all that belongs to it: what an import compares its rows with. */
export function everyParty(kind) {
  return fetchAll((from, to) => supabase.from(kind.table).select(complete(kind)).order('id').range(from, to), kind.many)
}

/** One row with everything that belongs to it, as saveParty() returns it. */
export async function fetchParty(kind, id) {
  let request = supabase.from(kind.table).select(complete(kind)).eq('id', id)
  for (const part of kind.parts) request = request.order('id', { referencedTable: part })
  const { data, error } = await request.maybeSingle()
  if (error) throw error
  if (!data) throw new Error(`This ${kind.one} was removed, or you may no longer see it.`)
  return data
}

/** Puts its ledger in another group (20261217180000_ledgers.sql). */
export async function setPartyGroup({ one }, id, groupId) {
  const { data, error } = await supabase.from('ledgers').update({ group_id: groupId }).eq(`${one}_id`, id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('You do not have permission to do this.')
}

/** Adds what is in `form`, or replaces `original` with it. Returns the saved row. */
export async function saveParty(kind, form, original) {
  const { data, error } = await supabase.rpc(...kind.save(original?.id ?? null, formToParty(form, original, kind)))
  if (error) throw error
  return data
}

/** Makes rows active (1) or inactive (0). Returns the ids that changed. */
export async function setPartiesStatus({ table }, ids, status) {
  const { data, error } = await supabase.from(table).update({ status }).in('id', ids).select('id')
  if (error) throw error
  return (data || []).map((row) => row.id)
}

/** Deletes what may go: { deleted: [ids], kept: [{ id, name, reason }] }. */
export async function deleteParties(kind, ids) {
  const { data, error } = await supabase.rpc(kind.remove, { p_ids: ids })
  if (error) throw error
  await removeFiles(data.files)
  return data
}

/** The name of another one that already has this value, whatever its capitals, or ''. */
export async function partyWith({ table }, column, value, exceptId) {
  let request = supabase.from(table).select('company_name').ilike(column, escapeLike(value)).limit(1)
  if (exceptId) request = request.neq('id', exceptId)
  const { data } = await request
  return data?.[0]?.company_name || ''
}
