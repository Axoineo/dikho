import { useEffect, useMemo, useRef, useState } from 'react'
import { formatCount } from '../../lib/format'
import { formToItem, KINDS } from '../../lib/itemRecord'
import { itemColumnsOf, itemHeader, itemSample, ITEM_SHEET, planItems } from '../../lib/itemSheet'
import { parseContactFile } from '../../lib/parseSheet'
import { downloadXlsx } from '../../lib/xlsx'
import { Icon } from '../../components/Icon'
import { CheckToggle, Disclosure, Field, FormModal, FormSection, Segmented, StatusPill } from '../../components/crm/CrmUi'
import { errorText, isOffline, isOldDatabase } from '../parties/partyApi'
import { fetchChoices, fetchItem, fetchItems, saveItem } from './itemApi'

const MAX_BYTES = 5 * 1024 * 1024
const MAX_ROWS = 2000
const SHOWN = 200
const ACTIONS = { add: ['active', 'Add'], update: ['pending', 'Update'], same: ['neutral', 'No change'], skip: ['danger', 'Skip'] }
const items = (count) => `${formatCount(count)} ${count === 1 ? 'item' : 'items'}`

/** Items from a spreadsheet: shows what each row will do, then saves them one by one. */
export default function ItemImport({ choices, canUpdate, onClose, onImported }) {
  const input = useRef(null)
  const stop = useRef(false)
  // { name, headers, rows, existing, choices }
  const [file, setFile] = useState(null)
  const [columns, setColumns] = useState({})
  const [kind, setKind] = useState('goods')
  const [update, setUpdate] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(null)
  const [result, setResult] = useState(null)

  const plan = useMemo(() => (file ? planItems({ rows: file.rows, existing: file.existing, choices: file.choices, columns, update, kind }) : []), [file, columns, update, kind])
  const count = (action) => plan.filter((row) => row.action === action).length
  const todo = plan.filter((row) => row.action === 'add' || row.action === 'update')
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
      const table = await parseContactFile(chosen, { pickHeader: itemHeader })
      if (!table.rows.length) throw new Error('This file has no rows under its headers.')
      if (table.rows.length > MAX_ROWS) throw new Error(`This file has ${formatCount(table.rows.length)} rows. Import up to ${formatCount(MAX_ROWS)} at a time.`)
      const [existing, now] = await Promise.all([fetchItems(), fetchChoices()])
      setColumns(itemColumnsOf(table.columns))
      setFile({ name: chosen.name, headers: table.columns, rows: table.rows, existing, choices: now })
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setReading(false)
  }

  // A change starts from what is saved now, or it would undo a colleague's edit.
  async function upToDate(planned) {
    if (!planned.original) return planned
    const [row] = planItems({ rows: [file.rows[plan.indexOf(planned)]], existing: [await fetchItem(planned.original.id)], choices: file.choices, columns, update, kind })
    if (row.action === 'skip' || !row.original) throw new Error(row.reason || 'This item was renamed while the import ran. Import the file again.')
    return row
  }

  async function run() {
    stop.current = false
    setError('')
    const done = { add: 0, update: 0, same: 0, left: 0, failed: [], offline: false }
    for (const [index, planned] of todo.entries()) {
      setProgress(index + 1)
      if (stop.current) { done.left = todo.length - index; break }
      try {
        const row = await upToDate(planned)
        if (row.action !== 'same') await saveItem(row.original?.id ?? null, formToItem(row.form))
        done[row.action] += 1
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

  const rowsOf = (rows, pill) => (
    <>
      <div className="crm-lines">
        {rows.slice(0, SHOWN).map((row, index) => (
          <div className="crm-line" key={`${index}-${row.name}`}>
            <div className="crm-line-head"><span className="crm-line-name">{row.name}</span>{pill && <StatusPill tone={ACTIONS[row.action][0]}>{ACTIONS[row.action][1]}</StatusPill>}</div>
            {row.reason && <div className="crm-line-meta">{row.reason}</div>}
          </div>
        ))}
      </div>
      {rows.length > SHOWN && <p className="crm-section-note">The first {formatCount(SHOWN)} are shown.</p>}
    </>
  )
  // What the file had that was not saved, and why: the rows to correct and bring again.
  const notSaved = result ? [...result.failed, ...plan.filter((row) => row.action === 'skip')] : []

  return (
    <FormModal title="Import items" subtitle="From an Excel (.xlsx) or CSV file. You see what each row does before anything is saved."
      onClose={onClose} onSubmit={(event) => { event.preventDefault(); if (result) onClose(); else run() }}
      busy={progress !== null} busyLabel={`Saving ${formatCount(progress || 0)} of ${formatCount(todo.length)}…`} submitDisabled={!result && (reading || !todo.length)}
      submitLabel={result ? 'Done' : todo.length ? `Import ${items(todo.length)}` : 'Import'} finished={Boolean(result)}
      footerActions={progress !== null && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => { stop.current = true }}>Stop</button>}
      error={error} errorTitle="Could not import">
      {result ? (
        <>
          <FormSection title={result.left ? 'Import stopped' : 'Import finished'}
            description={`${formatCount(result.add)} added, ${formatCount(result.update)} updated, ${formatCount(notSaved.length)} not saved${result.same ? `, ${formatCount(result.same)} unchanged` : ''}${result.left ? `, ${formatCount(result.left)} left when ${result.offline ? 'the connection was lost' : 'you stopped'}` : ''}.`} />
          {notSaved.length > 0 && <FormSection title="Not saved">{rowsOf(notSaved)}</FormSection>}
        </>
      ) : (
        // What was chosen when the import began is what it does.
        <fieldset className="crm-lock" disabled={progress !== null}>
          <FormSection title="File">
            <input ref={input} type="file" accept=".xlsx,.csv" hidden aria-label="Spreadsheet" onChange={(event) => { choose(event.target.files[0]); event.target.value = '' }} />
            <div className="crm-form-add">
              <button type="button" className="crm-btn crm-btn--secondary" onClick={() => input.current?.click()} disabled={reading}><Icon name="upload" size={16} /> {reading ? 'Reading…' : file ? 'Choose another file' : 'Choose a file'}</button>
              <button type="button" className="crm-btn crm-btn--ghost" onClick={() => downloadXlsx('Items sample.xlsx', itemSample(choices))}><Icon name="download" size={16} /> Sample file</button>
            </div>
            {file && <p className="crm-section-note">{file.name}: {formatCount(file.rows.length)} {file.rows.length === 1 ? 'row' : 'rows'}.{unused.length > 0 && ` Columns not imported: ${unused.join(', ')}.`}</p>}
            <Field label="Rows without a type are" className="crm-field--gap"><Segmented label="Rows without a type are" value={kind} options={KINDS} onChange={setKind} /></Field>
            {canUpdate && (
              <div>
                <CheckToggle checked={update} onChange={setUpdate}>Update items that are already in the list</CheckToggle>
                {update && <p className="crm-hint">Items are matched by name. Empty cells keep what is saved.</p>}
              </div>
            )}
          </FormSection>
          {file && (
            <FormSection title="Columns" description={columns.name ? undefined : 'Choose which column holds the item name.'}>
              <Disclosure label="Check the columns" count={`${Object.values(columns).filter(Boolean).length} found`} defaultOpen={!columns.name}>
                <div className="crm-grid crm-grid--3">
                  {ITEM_SHEET.columns.map(({ key, header }) => (
                    <Field key={key} label={header} htmlFor={`item-import-${key}`}>
                      <select id={`item-import-${key}`} className="crm-select" value={columns[key] || ''} onChange={(event) => setColumns((current) => ({ ...current, [key]: event.target.value || undefined }))}>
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
              {rowsOf(plan, true)}
            </FormSection>
          )}
        </fieldset>
      )}
    </FormModal>
  )
}
