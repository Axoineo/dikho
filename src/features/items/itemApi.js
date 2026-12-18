// Every read and write of items, their groups and units. Row rules, triggers and
// save_item() in 20261217210000_items.sql decide who may do what.
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { one, removeEach, saveRow } from '../ledgers/ledgerApi'
import { removeFiles, storeFile } from '../parties/partyDocuments'

const all = (table, order = 'name') => fetchAll((from, to) => supabase.from(table).select('*').order(order).order('id').range(from, to), 'items')

export const fetchUnits = () => all('item_units')
export const saveUnit = (id, values) => saveRow('item_units', id, values, 'This unit was removed, or you may not change it.')
export const deleteUnits = (rows) => removeEach('item_units', rows)

/** For GroupsPage and GroupDialog. */
export const ITEM_GROUPS = {
  title: 'Item groups',
  subtitle: 'Categories for items. The built-in group cannot be changed.',
  list: { to: '/items', label: 'Items' },
  module: 'items',
  builtIn: (group) => group.built_in,
  fetch: () => all('item_groups'),
  save: (id, values) => saveRow('item_groups', id, values, 'This group was removed, or you may not change it.'),
  remove: (rows) => removeEach('item_groups', rows),
}

/** What an item points to: { groups, units, ledgers }, the ledgers with only their names. */
export async function fetchChoices() {
  const [groups, units, ledgers] = await Promise.all([
    ITEM_GROUPS.fetch(), fetchUnits(),
    fetchAll((from, to) => supabase.rpc('item_ledgers').order('name').order('id').range(from, to), 'items'),
  ])
  return { groups, units, ledgers }
}

const WHOLE = '*, item_prices(*), item_images(*)'
export const fetchItems = () => fetchAll((from, to) => supabase.from('items').select('*, item_prices(*)').order('id').range(from, to), 'items')

export async function fetchItem(id) {
  const row = await one(supabase.from('items').select(WHOLE).eq('id', id).maybeSingle())
  if (!row) throw new Error('This item was removed, or you may no longer see it.')
  return row
}

/** Adds (`id` null) or changes an item with its prices, and returns it with its images. */
export const saveItem = (id, { item, prices }) => one(supabase.rpc('save_item', { p_id: id, p_item: item, p_prices: prices }))

/** Returns the ids of the items that changed. */
export async function setItemsActive(ids, active) {
  return (await one(supabase.from('items').update({ active }).in('id', ids).select('id'))).map((row) => row.id)
}

/** Deletes what may go, with its images: { deleted: [ids], kept: [{ id, name, reason }] }. */
export async function deleteItems(rows) {
  const images = await one(supabase.from('item_images').select('item_id, file_path').in('item_id', rows.map((row) => row.id)))
  const answer = await removeEach('items', rows)
  await removeFiles(images.filter((image) => answer.deleted.includes(image.item_id)).map((image) => image.file_path))
  return answer
}

/* ── Images ─────────────────────────────────────────────────────────────── */

/**
 * Drops `removed` (rows) and sends `files` ([{ key, file, isMain }]), one by one, so one
 * bad file does not stop the rest. Returns { images, failed: [{ name, error, key?, row? }] }.
 */
export async function saveImages(item, files, removed) {
  let images = item.item_images || []
  const failed = []
  // First, so that a new main image finds its place free.
  for (const row of removed) {
    try {
      if (!(await one(supabase.from('item_images').delete().eq('id', row.id).select('id'))).length) throw new Error('It may have been removed already, or you may not have permission.')
      images = images.filter((image) => image.id !== row.id)
      await removeFiles([row.file_path])
    } catch (error) {
      failed.push({ name: row.file_name, error, row })
    }
  }
  for (const [index, { key, file, isMain }] of files.entries()) {
    try {
      images = [...images, await storeFile({ table: 'item_images', owner: 'item_id', folder: 'items_images' }, item.id, file, index, { is_main: isMain })]
    } catch (error) {
      failed.push({ name: file.name, error, key })
    }
  }
  return { images, failed }
}
