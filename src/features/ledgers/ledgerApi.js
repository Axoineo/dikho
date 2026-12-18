// Every read and write of ledgers and groups. Row rules and triggers in
// 20261217180000_ledgers.sql decide who may do what.
import { CLIENT } from '../../lib/clientRecord'
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { VENDOR } from '../../lib/vendorRecord'
import { deleteParties, errorText, setPartiesStatus } from '../parties/partyApi'

const PARTY = { client: CLIENT, vendor: VENDOR }
const partyId = (row) => row.client_id || row.vendor_id

export async function one(request) {
  const { data, error } = await request
  if (error) throw error
  return data
}

export const fetchGroups = () => fetchAll((from, to) => supabase.from('ledger_groups').select('*').order('name').order('id').range(from, to), 'groups')

// No account numbers: the list does not show them.
export const fetchLedgers = () => fetchAll((from, to) => supabase.from('ledgers')
  .select('id, group_id, client_id, vendor_id, name, active, opening_balance, clients(gstin, pan_number), vendors(gstin, pan_number)')
  .order('id').range(from, to), 'ledgers')

/** A Map of ledger id to closing balance on a day, or with everything entered when `asOn` is ''. */
export async function fetchBalances(asOn) {
  const rows = await fetchAll((from, to) => supabase.rpc('ledger_balances', { p_as_on: asOn || null }).order('ledger_id').range(from, to), 'ledgers')
  return new Map(rows.map((row) => [row.ledger_id, Number(row.closing)]))
}

export async function fetchLedger(id) {
  const row = await one(supabase.from('ledgers').select('*').eq('id', id).maybeSingle())
  if (!row) throw new Error('This ledger was removed, or you may no longer see it.')
  return row
}

/** The id of the group a client's or vendor's ledger is in. */
export async function fetchPartyGroup({ one: kind }, id) {
  return (await one(supabase.from('ledgers').select('group_id').eq(`${kind}_id`, id).maybeSingle()))?.group_id ?? null
}

/** Adds (`id` null) or changes a row of `table`, and returns it. */
export async function saveRow(table, id, values, gone) {
  const rows = await one(id ? supabase.from(table).update(values).eq('id', id).select() : supabase.from(table).insert(values).select())
  if (!rows?.length) throw new Error(gone)
  return rows[0]
}
export const saveLedger = (id, values) => saveRow('ledgers', id, values, 'This ledger was removed, or you may not change it.')
const saveGroup = (id, values) => saveRow('ledger_groups', id, values, 'This group was removed, or you may not change it.')

/** Returns the ids of the ledgers that changed. A client's or vendor's status is its own. */
export async function setLedgersActive(rows, active) {
  const changed = []
  const own = rows.filter((row) => row.kind === 'ledger').map((row) => row.id)
  if (own.length) changed.push(...(await one(supabase.from('ledgers').update({ active }).in('id', own).select('id'))).map((row) => row.id))
  for (const kind of ['client', 'vendor']) {
    const of = rows.filter((row) => row.kind === kind)
    if (!of.length) continue
    const done = await setPartiesStatus(PARTY[kind], of.map(partyId), active ? 1 : 0)
    changed.push(...of.filter((row) => done.includes(partyId(row))).map((row) => row.id))
  }
  return changed
}

/** One at a time, so that one which must stay does not keep the others. */
export async function removeEach(table, rows) {
  const answer = { deleted: [], kept: [] }
  for (const row of rows) {
    const { data, error } = await supabase.from(table).delete().eq('id', row.id).select('id')
    if (data?.length) answer.deleted.push(row.id)
    else answer.kept.push({ id: row.id, name: row.name, reason: error ? errorText(error) : 'You may not delete it, or it is already gone.' })
  }
  return answer
}

/** For GroupsPage and GroupDialog, which serve the groups of items too. */
export const LEDGER_GROUPS = {
  title: 'Groups',
  subtitle: 'What kind of account each ledger is. Built-in groups cannot be changed.',
  list: { to: '/ledgers', label: 'Ledgers' },
  module: 'ledgers',
  builtIn: (group) => Boolean(group.code),
  fetch: fetchGroups,
  save: saveGroup,
  remove: (rows) => removeEach('ledger_groups', rows),
}

/** Deletes what may go: { deleted: [ledger ids], kept: [{ id, name, reason }] }. */
export async function deleteLedgers(rows) {
  const answer = await removeEach('ledgers', rows.filter((row) => row.kind === 'ledger'))
  for (const kind of ['client', 'vendor']) {
    const of = rows.filter((row) => row.kind === kind)
    if (!of.length) continue
    try {
      const { kept } = await deleteParties(PARTY[kind], of.map(partyId))
      const reasons = new Map(kept.map((item) => [item.id, item.reason]))
      for (const row of of) {
        if (reasons.has(partyId(row))) answer.kept.push({ id: row.id, name: row.name, reason: reasons.get(partyId(row)) })
        else answer.deleted.push(row.id)
      }
    } catch (problem) {
      answer.kept.push(...of.map((row) => ({ id: row.id, name: row.name, reason: errorText(problem) })))
    }
  }
  return answer
}
