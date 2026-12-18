// The documents of a client or vendor, and the images of an item: the file in Storage, and
// the row that names it (client_documents, vendor_documents, item_images). Who may do what is decided there, in
// 20261217120000_client_details.sql and 20261217150000_vendor_details.sql.
import { supabase } from '../../lib/supabase'

const BUCKET = 'Dikho'
const safeName = (name) => name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-100)

/** Sends one file and adds the row that names it; `more` are further columns of that row. */
export async function storeFile({ table, owner, folder }, ownerId, file, index, more = {}) {
  const path = `${folder}/${ownerId}/${Date.now()}-${index}-${safeName(file.name)}`
  const { error: uploadError } = await supabase.storage.from(BUCKET)
    .upload(path, file, { cacheControl: '3600', upsert: false, contentType: file.type })
  if (uploadError) throw uploadError
  const { data, error } = await supabase.from(table)
    .insert([{ [owner]: ownerId, file_name: file.name.slice(0, 255), file_path: path, file_size: file.size, mime_type: file.type, ...more }])
    .select('*').single()
  if (error) {
    // Without its row nobody would ever find the file again.
    await supabase.storage.from(BUCKET).remove([path])
    throw error
  }
  return data
}

async function removeDocument({ table }, ownerId, row) {
  // The record first: a file nothing names is only wasted space, a name without its
  // file is a document that will not open.
  const { data, error } = row.id === 'named'
    ? await supabase.from('vendors').update({ vendor_document_file_path: null, vendor_document_file_name: null })
      .eq('id', ownerId).eq('vendor_document_file_path', row.file_path).select('id')
    : await supabase.from(table).delete().eq('id', row.id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('It may have been removed already, or you may not have permission.')
  await removeFiles([row.file_path])
}

/** Best effort: the record is already right, so a file left behind is not worth an error. */
export async function removeFiles(paths) {
  if (!paths?.length) return
  const { error } = await supabase.storage.from(BUCKET).remove(paths)
  if (error) console.warn('Files left in Storage:', error.message)
}

/**
 * Sends `files` ([{ key, file }]) and drops `removed` (documents as kind.read() lists
 * them). Each stands on its own, so one bad file does not stop the rest. Returns
 * `saved` with its documents as they are now, and
 * failed: [{ name, error, key?, row? }].
 */
export async function saveDocuments({ documents }, saved, files, removed) {
  const gone = []
  const added = []
  const failed = []
  for (const row of removed) {
    try {
      await removeDocument(documents, saved.id, row)
      gone.push(row.file_path)
    } catch (error) {
      failed.push({ name: row.file_name, error, row })
    }
  }
  for (const [index, { key, file }] of files.entries()) {
    try {
      added.push(await storeFile(documents, saved.id, file, index))
    } catch (error) {
      failed.push({ name: file.name, error, key })
    }
  }
  const rows = [...(saved[documents.table] || []).filter((row) => !gone.includes(row.file_path)), ...added]
  const unnamed = gone.includes(saved.vendor_document_file_path) ? { vendor_document_file_path: null, vendor_document_file_name: null } : {}
  return { saved: { ...saved, ...unnamed, [documents.table]: rows }, failed }
}

/** A link that opens one document for ten minutes; `download` names the saved file. */
export async function documentLink(row, { download = false } = {}) {
  const { data, error } = await supabase.storage.from(BUCKET)
    .createSignedUrl(row.file_path, 600, download ? { download: row.file_name } : undefined)
  if (error) throw error
  return data.signedUrl
}
