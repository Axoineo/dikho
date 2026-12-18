import { useEffect, useMemo, useRef, useState } from 'react'
import { apiPublicGet } from '../../lib/api'
import { REGISTRATIONS } from '../../lib/partyRecord'
import { matchColumns, NO_RECORD, pickHeader, planImport, sampleOf, wantsGstDetails, withGstDetails } from '../../lib/partySheet'
import { capital, formatCount } from '../../lib/format'
import { parseContactFile } from '../../lib/parseSheet'
import { indianStateName, indianStateNamed } from '../../lib/places'
import { listValues } from '../../lib/settings'
import { downloadXlsx } from '../../lib/xlsx'
import { Icon } from '../../components/Icon'
import { CheckToggle, Disclosure, Field, FormModal, FormSection, StatusPill } from '../../components/crm/CrmUi'
import { errorText, everyParty, fetchParty, isOffline, isOldDatabase, saveParty } from './partyApi'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 2000
const SHOWN = 200
// The GST lookup takes 12 requests a minute from one place, and 500 a day that the
// public vendor form needs too (src/api/routes/gstn/index.js).
const LOOKUP_EVERY_MS = 5200
const LOOKUP_TIMEOUT_MS = 15_000
const MAX_LOOKUPS = 100
const ACTIONS = { add: ['active', 'Add'], update: ['pending', 'Update'], same: ['neutral', 'No change'], skip: ['danger', 'Skip'] }
const words = (count, one, many) => `${formatCount(count)} ${count === 1 ? one : many}`

function lookUpHint(kind, file, wanting) {
  if (!file) return `For ${kind.many} with a GSTIN: its date, the type of business and what else the directory has.`
  if (!wanting) return `No ${kind.one} in this file has a GSTIN with details missing.`
  const some = Math.min(wanting, MAX_LOOKUPS)
  const minutes = Math.ceil((some * LOOKUP_EVERY_MS) / 60000)
  return `${wanting > some ? `The first ${formatCount(some)} of ${formatCount(wanting)} ${kind.many}` : words(some, kind.one, kind.many)}, one every 5 seconds: about ${words(minutes, 'minute', 'minutes')}.`
}

const planOf = (sheet, context, rows, existing, columns, update) => planImport({
  sheet, rows, columns, existing, update,
  context: { ...context, registrations: listValues('registration', REGISTRATIONS), stateName: indianStateName, stateNamed: indianStateNamed },
})

/** Asks the GST directory about one GSTIN after another, no faster than the API allows. */
function directoryReader(stop) {
  let next = 0
  return async (gstin) => {
    while (Date.now() < next && !stop.current) await new Promise((resolve) => { setTimeout(resolve, 200) })
    if (stop.current) return null
    next = Date.now() + LOOKUP_EVERY_MS
    try {
      return (await apiPublicGet(`/gstn/${gstin}`, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) })).taxpayer
    } catch (problem) {
      if (problem.status === 404) return NO_RECORD
      throw problem.name === 'TimeoutError' ? new Error('The GST directory did not answer in time.') : problem
    }
  }
}

function RowList({ title, rows }) {
  if (!rows.length) return null
  return (
    <FormSection title={title}>
      <div className="crm-lines">
        {rows.slice(0, SHOWN).map((row, index) => (
          <div className="crm-line" key={`${index}-${row.name}`}>
            <div className="crm-line-head"><span className="crm-line-name">{row.name}</span></div>
            <div className="crm-line-meta">{row.reason || row.note}</div>
          </div>
        ))}
      </div>
      {rows.length > SHOWN && <p className="crm-section-note">The first {formatCount(SHOWN)} are shown.</p>}
    </FormSection>
  )
}

/**
 * Clients or vendors from a spreadsheet: shows what each row will do, then saves them one
 * by one. `sheet` and `context`: see src/lib/partySheet.js.
 */
export default function PartyImport({ sheet, context, canUpdate, onClose, onImported }) {
  const { kind } = sheet
  const input = useRef(null)
  const stop = useRef(false)
  const [file, setFile] = useState(null)
  const [columns, setColumns] = useState({})
  const [update, setUpdate] = useState(false)
  const [lookUp, setLookUp] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)

  const plan = useMemo(() => (file ? planOf(sheet, context, file.rows, file.existing, columns, update) : []), [sheet, context, file, columns, update])
  const count = (action) => plan.filter((row) => row.action === action).length
  const wanting = lookUp ? plan.filter(wantsGstDetails) : []
  const asked = new Set(wanting.slice(0, MAX_LOOKUPS))
  const todo = plan.filter((row) => row.action === 'add' || row.action === 'update' || asked.has(row))
  // What the file had that was not saved, and why: the rows to correct and bring again.
  const notSaved = result ? [...result.failed, ...plan.filter((row) => row.action === 'skip')] : []
  const unused = file ? file.headers.filter((header) => !Object.values(columns).includes(header)) : []

  // Leaving the page leaves the rest of the file for another time.
  useEffect(() => () => { stop.current = true }, [])

  async function choose(chosen) {
    if (!chosen) return
    setError('')
    setFile(null)
    if (chosen.size > MAX_BYTES) { setError('Use a file of up to 5 MB.'); return }
    if (/\.xls$/i.test(chosen.name)) { setError('This is an old Excel file. Save it as .xlsx or .csv first.'); return }
    setReading(true)
    try {
      const table = await parseContactFile(chosen, { pickHeader: (matrix) => pickHeader(matrix, sheet) })
      if (!table.rows.length) throw new Error('This file has no rows under its headers.')
      if (table.rows.length > MAX_ROWS) throw new Error(`This file has ${formatCount(table.rows.length)} rows. Import up to ${formatCount(MAX_ROWS)} at a time.`)
      const existing = await everyParty(kind)
      setColumns(matchColumns(table.columns, sheet))
      setFile({ name: chosen.name, headers: table.columns, rows: table.rows, existing })
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setReading(false)
  }

  // An import can take minutes. A change to a row starts from what is saved now,
  // not from what was when the file was chosen, or it would undo a colleague's edit.
  async function upToDate(planned) {
    if (!planned.original) return planned
    const [row] = planOf(sheet, context, [file.rows[plan.indexOf(planned)]], [await fetchParty(kind, planned.original.id)], columns, update)
    if (!row.original) throw new Error(row.reason || `This ${kind.one} was renamed while the import ran. Import the file again.`)
    return { ...row, note: planned.note }
  }

  async function run() {
    stop.current = false
    setError('')
    const done = { add: 0, update: 0, same: 0, left: 0, failed: [], noted: [], lookups: '', offline: false }
    const lookUpNext = directoryReader(stop)
    for (const [index, planned] of todo.entries()) {
      setProgress(index + 1)
      let taxpayer = null
      if (asked.has(planned) && !done.lookups) {
        // Busy or out of reach: the rest is saved without. The rows matter more.
        try { taxpayer = await lookUpNext(planned.form.gstin) } catch (problem) { done.lookups = errorText(problem) }
      }
      if (stop.current) { done.left = todo.length - index; break }
      try {
        let row = await upToDate(planned)
        if (taxpayer) row = withGstDetails(row, taxpayer, sheet, { stateName: indianStateName })
        if (row.action !== 'same') await saveParty(kind, row.form, row.original)
        done[row.action] += 1
        if (row.note) done.noted.push({ name: row.name, note: row.note })
      } catch (problem) {
        console.error(problem)
        if (isOldDatabase(problem)) {
          setProgress(null)
          setError(errorText(problem))
          return
        }
        done.failed.push({ name: planned.name, reason: errorText(problem) })
        // The rest would fail the same way, after several seconds each.
        if (isOffline(problem)) { done.offline = true; done.left = todo.length - index - 1; break }
      }
    }
    setProgress(null)
    setResult(done)
    if (done.add || done.update) onImported()
  }

  return (
    <FormModal
      title={`Import ${kind.many}`}
      subtitle="From an Excel (.xlsx) or CSV file. You see what each row does before anything is saved."
      onClose={onClose}
      onSubmit={(event) => { event.preventDefault(); if (result) onClose(); else run() }}
      busy={progress !== null}
      busyLabel={`Saving ${formatCount(progress || 0)} of ${formatCount(todo.length)}…`}
      submitDisabled={!result && (reading || !todo.length)}
      submitLabel={result ? 'Done' : todo.length ? `Import ${words(todo.length, kind.one, kind.many)}` : 'Import'}
      finished={Boolean(result)}
      footerActions={progress !== null && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => { stop.current = true }}>Stop</button>}
      error={error}
      errorTitle="Could not import"
    >
      {result ? (
        <>
          <FormSection title={result.left ? 'Import stopped' : 'Import finished'} description={`${formatCount(result.add)} added, ${formatCount(result.update)} updated, ${formatCount(notSaved.length)} not saved${result.same ? `, ${formatCount(result.same)} unchanged` : ''}${result.left ? `, ${formatCount(result.left)} left when ${result.offline ? 'the connection was lost' : 'you stopped'}` : ''}.`}>
            {result.lookups && <p className="crm-section-note">Not every {kind.one} got its GST details: {result.lookups} Import the file again later, with updating on, to add them.</p>}
          </FormSection>
          <RowList title="Not saved" rows={notSaved} />
          <RowList title="Notes" rows={result.noted} />
        </>
      ) : (
        // What was chosen when the import began is what it does.
        <fieldset className="crm-lock" disabled={progress !== null}>
          <FormSection title="File">
            <input ref={input} type="file" accept=".xlsx,.csv" hidden aria-label="Spreadsheet" onChange={(event) => { choose(event.target.files[0]); event.target.value = '' }} />
            <div className="crm-form-add">
              <button type="button" className="crm-btn crm-btn--secondary" onClick={() => input.current?.click()} disabled={reading}>
                <Icon name="upload" size={16} /> {reading ? 'Reading…' : file ? 'Choose another file' : 'Choose a file'}
              </button>
              <button type="button" className="crm-btn crm-btn--ghost" onClick={() => downloadXlsx(`${capital(kind.many)} sample.xlsx`, sampleOf(sheet, context))}><Icon name="download" size={16} /> Sample file</button>
            </div>
            {file && <p className="crm-section-note">{file.name}: {words(file.rows.length, 'row', 'rows')}.{unused.length > 0 && ` Columns not imported: ${unused.join(', ')}.`}</p>}
            {canUpdate && (
              <div>
                <CheckToggle checked={update} onChange={setUpdate}>Update {kind.many} that are already in the list</CheckToggle>
                {update && <p className="crm-hint">{capital(kind.many)} are matched by name. Empty cells keep what is saved.</p>}
              </div>
            )}
            <div>
              <CheckToggle checked={lookUp} onChange={setLookUp}>Fill in missing details from the GST directory</CheckToggle>
              {lookUp && <p className="crm-hint">{lookUpHint(kind, file, wanting.length)}</p>}
            </div>
          </FormSection>
          {file && (
            <FormSection title="Columns" description={columns.company_name ? undefined : 'Choose which column holds the company name.'}>
              <Disclosure label="Check the columns" count={`${Object.values(columns).filter(Boolean).length} found`} defaultOpen={!columns.company_name}>
                <div className="crm-grid crm-grid--3">
                  {sheet.columns.map(({ key, header }) => (
                    <Field key={key} label={header} htmlFor={`${kind.one}-import-${key}`}>
                      <select id={`${kind.one}-import-${key}`} className="crm-select" value={columns[key] || ''} onChange={(event) => setColumns((current) => ({ ...current, [key]: event.target.value || undefined }))}>
                        <option value="">Not in this file</option>
                        {file.headers.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </Field>
                  ))}
                </div>
              </Disclosure>
            </FormSection>
          )}
          {file && (
            <FormSection title="What will happen" description={`${formatCount(count('add'))} to add, ${formatCount(count('update'))} to update, ${formatCount(count('same'))} unchanged, ${formatCount(count('skip'))} skipped.`}>
              <div className="crm-lines">
                {plan.slice(0, SHOWN).map((row, index) => (
                  <div className="crm-line" key={`${index}-${row.name}`}>
                    <div className="crm-line-head">
                      <span className="crm-line-name">{row.name}</span>
                      <StatusPill tone={ACTIONS[row.action][0]}>{ACTIONS[row.action][1]}</StatusPill>
                    </div>
                    {(row.reason || row.note) && <div className="crm-line-meta">{row.reason || row.note}</div>}
                  </div>
                ))}
              </div>
              {plan.length > SHOWN && <p className="crm-section-note">The first {formatCount(SHOWN)} rows are shown. All of them are imported.</p>}
            </FormSection>
          )}
        </fieldset>
      )}
    </FormModal>
  )
}
