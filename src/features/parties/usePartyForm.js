import { useEffect, useMemo, useRef, useState } from 'react'
import { useSettings } from '../../lib/settings'
import { useGstinLookup } from '../../lib/useGstinLookup'
import { normalizeGstin } from '../../lib/gstin'
import { applyGstFields, cleanCode, gstFormFields, nameKey, partyProblems, partyToForm, undoGstFields } from '../../lib/partyRecord'
import { indianStateName } from '../../lib/places'
import { errorText, partyWith, saveParty, setPartyGroup } from './partyApi'
import { documentLink, saveDocuments } from './partyDocuments'

/** Asks, a moment after typing stops, which other row already has this value. */
function useAlreadyUsed(kind, column, value, ownId) {
  const [answer, setAnswer] = useState({ value: '', name: '' })
  useEffect(() => {
    if (!value) return undefined
    let stale = false
    const timer = setTimeout(async () => {
      const name = await partyWith(kind, column, value, ownId)
      if (!stale) setAnswer({ value, name })
    }, 400)
    return () => { stale = true; clearTimeout(timer) }
  }, [kind, column, value, ownId])
  return answer.value === value ? answer.name : ''
}

const squeeze = (text) => text.replace(/\s+/g, ' ').trim()

/**
 * Everything a client or vendor form does, for the sections in ./PartyForm.jsx:
 * adding one, or editing `row` (complete, as fetchParty() returns it).
 * - `books`: { groups, groupId }, the ledger groups it can be in and the one it is in, or
 *   null without them. `start`: { name, groupId } to begin a new one with.
 * - `onSaved(row, again, groupId)` runs once all of it is saved; `again` asks for a fresh form.
 */
export function usePartyForm({ kind, row, books, start, onSaved }) {
  useSettings()
  // What is saved so far. Grows out of `row`, or out of the first save when a
  // document then fails, so trying again never adds it twice.
  const [record, setRecord] = useState(row || null)
  const [draft, setDraft] = useState(() => {
    const form = partyToForm(row, kind)
    return { form: !row && start?.name ? { ...form, company_name: start.name } : form, filled: {} }
  })
  const [savedGroup, setSavedGroup] = useState(books?.groupId)
  const [groupId, setGroupId] = useState((!row && start?.groupId) || books?.groupId)
  const [files, setFiles] = useState([])
  const [removed, setRemoved] = useState([])
  const [addingGroup, setAddingGroup] = useState(false)
  const [tried, setTried] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState({ title: '', text: '' })
  const formRef = useRef(null)
  const { form } = draft
  const before = useMemo(() => partyToForm(record, kind), [record, kind])

  const setForm = (change) => setDraft((current) => ({ ...current, form: change(current.form) }))
  const update = (changes) => setForm((current) => ({ ...current, ...changes }))
  const updateRow = (list, key, changes) => setForm((current) => ({ ...current, [list]: current[list].map((item) => (item.key === key ? { ...item, ...changes } : item)) }))
  const removeRow = (list, key) => setForm((current) => {
    const rows = current[list].filter((item) => item.key !== key)
    const inUse = list === 'shipping' && !rows.some((item) => item.key === current.shipping_in_use) ? { shipping_in_use: rows[0]?.key || '' } : {}
    return { ...current, [list]: rows, ...inUse }
  })

  /* ── What the GSTIN and the list already know ─────────────────────────── */

  const gstin = normalizeGstin(form.gstin)
  const gstinChanged = gstin !== normalizeGstin(before.gstin)
  const gstLookup = useGstinLookup(form.gstin, {
    mapTaxpayer: kind.fromDirectory,
    enabled: gstinChanged,
    onAutofill: (fields, { gstin: about }) => setDraft((current) => {
      // A late answer about a GSTIN that is no longer in the field.
      if (about && about !== normalizeGstin(current.form.gstin)) return current
      return applyGstFields(current.form, gstFormFields(fields, current.form, indianStateName), current.filled)
    }),
  })
  const changeGstin = (value) => setDraft((current) => {
    const next = cleanCode(value, 15)
    // Emptied, or back to the saved one: what the other GSTIN filled in goes too.
    const { form: kept, filled } = !next || next === normalizeGstin(before.gstin) ? undoGstFields(current.form, current.filled, before) : current
    return { form: { ...kept, gstin: next }, filled }
  })
  // Back to the saved GSTIN: whatever was said about another one no longer counts.
  const lookup = gstinChanged ? gstLookup : { status: 'idle', message: '' }
  const gstinOwner = useAlreadyUsed(kind, 'gstin', gstinChanged && gstin.length === 15 ? gstin : '', record?.id)

  const name = squeeze(form.company_name)
  // Tidied too: double spaces in a saved name do not make it a new one.
  const savedName = squeeze(before.company_name)
  const nameOwner = useAlreadyUsed(kind, 'company_name', nameKey(name) !== nameKey(savedName) ? name : '', record?.id)

  /* ── Rules ────────────────────────────────────────────────────────────── */

  const problems = useMemo(() => {
    const found = partyProblems(form, record, kind)
    if (nameOwner) found.company_name = `${nameOwner} is already a ${kind.one}.`
    return found
  }, [form, record, kind, nameOwner])
  const shown = tried ? problems : {}
  const dirty = files.length > 0 || groupId !== savedGroup || removed.length > 0 || JSON.stringify(form) !== JSON.stringify(before)
  const idOf = (key) => `${kind.one}-${key.replace(/:/g, '-')}`

  /* ── Saving ───────────────────────────────────────────────────────────── */

  async function save(another) {
    if (Object.keys(problems).length) {
      setTried(true)
      // After the marks are drawn: the first one, top to bottom.
      setTimeout(() => (formRef.current?.querySelector('[aria-invalid="true"]') || document.getElementById(idOf('shipping')))?.focus(), 0)
      return
    }
    setSaving(true)
    setError({ title: '', text: '' })
    let result
    try {
      result = await saveParty(kind, form, record)
    } catch (problem) {
      console.error(problem)
      setSaving(false)
      setError({ title: `Could not save the ${kind.one}`, text: errorText(problem) })
      return
    }
    // What is left hangs on the saved record, so each part that fails is told on its own.
    const { saved, failed } = await saveDocuments(kind, result, files, removed)
    if (groupId !== savedGroup) {
      try {
        await setPartyGroup(kind, saved.id, groupId)
        setSavedGroup(groupId)
      } catch (problem) {
        console.error(problem)
        failed.unshift({ name: 'Group', error: problem })
      }
    }
    setSaving(false)
    if (failed.length) {
      // The rest is safe; stay here with only what is left to do.
      setRecord(saved)
      setDraft({ form: partyToForm(saved, kind), filled: {} })
      setFiles(files.filter(({ key }) => failed.some((item) => item.key === key)))
      setRemoved(failed.filter((item) => item.row).map((item) => item.row))
      setError({
        title: `The ${kind.one} is saved, but not all of it`,
        text: failed.map((item) => `${item.name}: ${errorText(item.error)}`).join(' '),
      })
      return
    }
    onSaved(saved, another, groupId)
  }

  async function openDocument(document) {
    try {
      window.open(await documentLink(document), '_blank', 'noopener,noreferrer')
    } catch (problem) {
      setError({ title: 'Could not open the document', text: errorText(problem) })
    }
  }

  /* ── For the fields ───────────────────────────────────────────────────── */

  const input = (field) => ({
    id: idOf(field),
    className: 'crm-input',
    value: form[field],
    onChange: (event) => update({ [field]: event.target.value }),
    'aria-invalid': Boolean(shown[field]),
  })
  const label = (field, words, hint) => ({
    label: words, htmlFor: idOf(field), hint: shown[field] || hint, hintTone: shown[field] ? 'error' : undefined,
  })
  /** The problems of one row, without the part of their name that says which row. */
  const problemsOf = (prefix) => Object.fromEntries(Object.entries(shown).filter(([key]) => key.startsWith(prefix)).map(([key, text]) => [key.slice(prefix.length), text]))

  return {
    kind, isEdit: Boolean(record?.id), record, form, before, shown, problemsOf, formRef, idOf, input, label,
    setForm, update, updateRow, removeRow,
    changeGstin, lookup, gstinOwner, nameOwner, renamed: name !== savedName,
    groups: books?.groups, groupId, setGroupId, addingGroup, setAddingGroup,
    files, setFiles, removed, setRemoved, openDocument,
    save, saving, error, dirty,
  }
}
