// Every read and write of sales orders and purchase orders. Row rules, triggers and the
// functions in 20261218120000_orders.sql decide who may do what, and work out the amounts.
import { fetchAll } from '../../lib/fetchAll'
import { isPurchase } from '../../lib/orderRecord'
import { supabase } from '../../lib/supabase'
import { one, removeEach } from '../ledgers/ledgerApi'
import { fetchItems, fetchUnits, ITEM_GROUPS } from '../items/itemApi'
import { removeFiles, storeFile } from '../parties/partyDocuments'

// Both live in one table: a row with a vendor address is a purchase order.
const ofKind = (request, kind) => (isPurchase(kind) ? request.not('vendor_address_id', 'is', null) : request.is('vendor_address_id', null))

/** The orders of a period, without their lines. One without a date is in every period. */
export const fetchOrders = (kind, [from, to]) => fetchAll((first, last) => {
  let request = ofKind(supabase.from('salesorder').select('*'), kind)
  const ends = [from && `order_date.gte.${from}`, to && `order_date.lte.${to}`].filter(Boolean)
  if (ends.length) request = request.or(`and(${ends.join(',')}),order_date.is.null`)
  return request.order('id').range(first, last)
}, kind.many)

/** One order with its lines, charges and files. */
export async function fetchOrder(kind, id) {
  const row = /^\d{1,18}$/.test(String(id)) ? await one(supabase.rpc('get_order', { p_id: Number(id) })) : null
  if (!row || (row.vendor_address_id !== null) !== isPurchase(kind)) throw new Error(`This ${kind.one} was removed, or you may no longer see it.`)
  return row
}

/** The ids of the orders entered just before and after one; before a new one is the latest. */
export async function fetchNeighbours(kind, id) {
  const next = (request, ascending) => one(ofKind(request, kind).order('id', { ascending }).limit(1)).then((rows) => rows[0]?.id ?? null)
  const ids = () => supabase.from('salesorder').select('id')
  if (!id) return { previous: await next(ids(), false), next: null }
  const [previous, following] = await Promise.all([next(ids().lt('id', id), false), next(ids().gt('id', id), true)])
  return { previous, next: following }
}

/** { company, settings, ledgers, banks }: see order_choices() in the database. */
export const fetchOrderChoices = (kind) => one(supabase.rpc('order_choices', { p_document: kind.key }))

const PARTY = {
  clients: 'id, company_name, contact_person, gstin, status, address_line1, address_line2, city, state, pincode, country, client_addresses(*)',
  vendors: 'id, company_name, alias, contact_person, gstin, status, vendor_addresses(*)',
}
export const fetchOrderParties = ({ partyTable }) => fetchAll((from, to) => supabase.from(partyTable).select(PARTY[partyTable]).order('company_name').order('id').range(from, to), partyTable)

/** What the lines choose from: { items, units, itemGroups }. */
export async function fetchCatalogue() {
  const [items, units, itemGroups] = await Promise.all([fetchItems(), fetchUnits(), ITEM_GROUPS.fetch()])
  return { items, units, itemGroups }
}

/** The sales orders a purchase can be made for. */
export const fetchSalesOrderNames = () => fetchAll((from, to) => supabase.from('salesorder').select('id, order_number, company, brand_name, crm_reference_id, campaign_start_date, campaign_end_date, cancelled_at')
  .is('vendor_address_id', null).order('id', { ascending: false }).range(from, to), 'sales orders')

/** What the party owes, with debit above zero; null when there is no ledger to say so. */
export async function fetchPartyBalance({ party }, id) {
  const ledger = (await one(supabase.from('ledgers').select('id').eq(`${party}_id`, id).limit(1)))[0]
  if (!ledger) return null
  const rows = await one(supabase.rpc('ledger_balances', { p_as_on: null }).eq('ledger_id', ledger.id))
  return rows.length ? Number(rows[0].closing) : null
}

/** Adds (`id` null) or replaces an order, and returns it as fetchOrder() does. */
export const saveOrder = (id, sent) => one(supabase.rpc('save_order', { p_id: id, ...sent }))

/** 'close', 'reopen' or 'cancel'. Returns the ids that changed. */
export const setOrderState = (ids, state) => one(supabase.rpc('set_order_state', { p_ids: ids, p_state: state }))

/** Deletes what may go, with its files: { deleted: [ids], kept: [{ id, name, reason }] }. */
export async function deleteOrders(rows) {
  const files = await one(supabase.from('order_files').select('order_id, file_path').in('order_id', rows.map((row) => row.id)))
  const answer = await removeEach('salesorder', rows)
  await removeFiles(files.filter((file) => answer.deleted.includes(file.order_id)).map((file) => file.file_path))
  return answer
}

export const ORDER_FILES = { most: 10, megabytes: 2 }
/**
 * Drops `removed` (rows) and sends `files` ([{ key, file }]) one by one, so one bad file
 * does not stop the rest. Returns [{ name, error }] of those that failed.
 */
export async function saveOrderFiles(id, files, removed) {
  const failed = []
  for (const row of removed) {
    try {
      if (!(await one(supabase.from('order_files').delete().eq('id', row.id).select('id'))).length) throw new Error('It may have been removed already, or you may not have permission.')
      await removeFiles([row.file_path])
    } catch (error) {
      failed.push({ name: row.file_name, error })
    }
  }
  for (const [index, { file }] of files.entries()) {
    try {
      await storeFile({ table: 'order_files', owner: 'order_id', folder: 'order_files' }, id, file, index)
    } catch (error) {
      failed.push({ name: file.name, error })
    }
  }
  return failed
}

/** What a new order starts with. */
export async function saveOrderSettings(kind, values) {
  const rows = await one(supabase.from('order_settings').update(values).eq('document', kind.key).select())
  if (!rows.length) throw new Error('You do not have permission to do this.')
  return rows[0]
}
