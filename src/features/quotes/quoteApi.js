// Every read and write of estimates and quotes. The functions in 20261220120000_quotes.sql
// decide who may do what and work out the amounts.
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { one } from '../ledgers/ledgerApi'
import { removeFiles, storeFile } from '../parties/partyDocuments'

/** The quotes of a period, without their lines, each with its row of quote_progress(). */
export async function fetchQuotes([from, to]) {
  const rows = await fetchAll((first, last) => {
    let request = supabase.from('quotes').select('*')
    if (from) request = request.gte('quote_date', from)
    if (to) request = request.lte('quote_date', to)
    return request.order('id').range(first, last)
  }, 'quotes')
  const progress = new Map()
  for (let at = 0; at < rows.length; at += 1000) {
    const found = await one(supabase.rpc('quote_progress', { p_ids: rows.slice(at, at + 1000).map((row) => row.id) }))
    for (const row of found) progress.set(row.quote_id, row)
  }
  return rows.map((row) => ({ ...row, progress: progress.get(row.id) || null }))
}

/** One quote with its lines (each with what invoices bill of it), charges, files and invoices. */
export async function fetchQuote(id) {
  const row = /^\d{1,18}$/.test(String(id)) ? await one(supabase.rpc('get_quote', { p_id: Number(id) })) : null
  if (!row) throw new Error('This quote was removed, or you may no longer see it.')
  return row
}

/** The ids of the quotes entered just before and after one; before a new one is the latest. */
export async function fetchQuoteNeighbours(id) {
  const next = (request, ascending) => one(request.order('id', { ascending }).limit(1)).then((rows) => rows[0]?.id ?? null)
  const ids = () => supabase.from('quotes').select('id')
  if (!id) return { previous: await next(ids(), false), next: null }
  const [previous, following] = await Promise.all([next(ids().lt('id', id), false), next(ids().gt('id', id), true)])
  return { previous, next: following }
}

/** { company, settings, ledgers, banks }: see quote_choices(). */
export const fetchQuoteChoices = () => one(supabase.rpc('quote_choices'))

/** Adds (`id` null) or replaces a quote, and returns it as fetchQuote() does. */
export const saveQuote = (id, sent) => one(supabase.rpc('save_quote', { p_id: id, ...sent }))

/** 'close', 'reopen' or 'cancel': { done: [ids], kept: [{ id, name, reason }] }. */
export const setQuoteState = (ids, state) => one(supabase.rpc('set_quote_state', { p_ids: ids, p_state: state }))

/** Deletes what may go, with its files: { deleted: [ids], kept: [{ id, name, reason }] }. */
export async function deleteQuotes(rows) {
  const files = await one(supabase.from('quote_files').select('quote_id, file_path').in('quote_id', rows.map((row) => row.id)))
  const answer = await one(supabase.rpc('delete_quotes', { p_ids: rows.map((row) => row.id) }))
  await removeFiles(files.filter((file) => answer.deleted.includes(file.quote_id)).map((file) => file.file_path))
  return answer
}

export const QUOTE_FILES = { most: 10, megabytes: 2 }
/** As saveOrderFiles(): returns [{ name, error }] of the files that failed. */
export async function saveQuoteFiles(id, files, removed) {
  const failed = []
  for (const row of removed) {
    try {
      if (!(await one(supabase.from('quote_files').delete().eq('id', row.id).select('id'))).length) throw new Error('It may have been removed already, or you may not have permission.')
      await removeFiles([row.file_path])
    } catch (error) {
      failed.push({ name: row.file_name, error })
    }
  }
  for (const [index, { file }] of files.entries()) {
    try {
      await storeFile({ table: 'quote_files', owner: 'quote_id', folder: 'quote_files' }, id, file, index)
    } catch (error) {
      failed.push({ name: file.name, error })
    }
  }
  return failed
}
