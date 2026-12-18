// "Numbering": the number series of every kind of document, as in HisabKitab's form
// settings. Orders pick a series; the database gives out the number.
import { useCallback, useEffect, useState } from 'react'
import { DOCUMENTS, firstNumber, methodLabel } from '../../lib/numberSeries'
import { today } from '../../lib/voucherRecord'
import { Icon } from '../../components/Icon'
import { Switch, Toast } from '../../components/crm/CrmUi'
import { errorText, isOldDatabase } from '../parties/partyApi'
import DeleteRows from '../ledgers/DeleteRows'
import SeriesDialog from '../numbering/SeriesDialog'
import { deleteSeries, fetchSeries, saveSeries } from '../numbering/numberingApi'
import { SectionHead, SettingsCard } from './SettingsParts'

export function NumberingSettings() {
  const [rows, setRows] = useState(null)
  const [loadError, setLoadError] = useState(null)
  // { document, series } while the window is open; series is null for a new one.
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState(null)
  const [notice, setNotice] = useState('')

  const load = useCallback(async () => {
    try {
      setRows(await fetchSeries())
      setLoadError(null)
    } catch (error) {
      console.error(error)
      setLoadError(error)
    }
  }, [])
  useEffect(() => { load() }, [load])

  async function change(row, values, done) {
    setBusy(true)
    setProblem(null)
    try {
      await saveSeries(row.id, values)
      await load()
      setNotice(done)
    } catch (error) {
      console.error(error)
      setProblem({ document: row.document, text: errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  const head = <SectionHead title="Numbering">How sales orders and purchase orders are numbered. A change is for new orders only.</SectionHead>
  if (loadError) {
    return (
      <>
        {head}
        <div className={`crm-note crm-note--${isOldDatabase(loadError) ? 'info' : 'error'}`} role="alert"><Icon name="alert" size={17} /><div>{errorText(loadError)}</div></div>
        {!isOldDatabase(loadError) && <button type="button" className="crm-btn crm-btn--secondary" onClick={load}>Try again</button>}
      </>
    )
  }
  if (!rows) return <>{head}<p className="set-status">Loading…</p></>

  const date = today()
  return (
    <>
      {head}
      {DOCUMENTS.map(({ key, label }) => (
        <SettingsCard key={key} title={label}>
          <ul className="set-list" role="radiogroup" aria-label={`Default series for ${label.toLowerCase()}`}>
            {rows.filter((row) => row.document === key).map((row) => (
              <li key={row.id} className="set-list-item set-series">
                <input type="radio" name={`series-${key}`} checked={row.is_default} disabled={busy || !row.active} aria-label={`Use ${row.name} for new ${label.toLowerCase()}`}
                  onChange={() => change(row, { is_default: true }, `${row.name} is now the default`)} />
                <span className="set-series-name">
                  <span title={row.name}>{row.name}{row.is_default && <span className="crm-tag">Default</span>}</span>
                  <small>{methodLabel(row.method)}{row.method !== 'manual' && row.restart_yearly ? ', starts again every financial year' : ''}</small>
                </span>
                <span className="set-series-example" title="The first number of the series">{row.method === 'manual' && !row.prefix && !row.suffix ? '' : firstNumber(row, date)}</span>
                <Switch checked={row.active} disabled={busy || row.is_default} label={`${row.name}: ${row.active ? 'active' : 'inactive'}`} onChange={(active) => change(row, { active }, `${row.name} is now ${active ? 'active' : 'inactive'}`)} />
                <span className="set-list-actions">
                  <button type="button" className="crm-icon-btn" aria-label={`Edit ${row.name}`} title="Edit" onClick={() => setEditing({ document: key, series: row })}><Icon name="edit" size={15} /></button>
                  <button type="button" className="crm-icon-btn" aria-label={`Delete ${row.name}`} title={row.is_default ? 'The default series cannot be deleted' : 'Delete'} disabled={row.is_default} onClick={() => setDeleting([row])}><Icon name="trash" size={15} /></button>
                </span>
              </li>
            ))}
          </ul>
          <div className="set-list-add">
            <button type="button" className="crm-btn crm-btn--secondary" aria-label={`New series for ${label.toLowerCase()}`} onClick={() => setEditing({ document: key, series: null })}><Icon name="plus" size={15} /> New series</button>
          </div>
          {problem?.document === key && <p className="crm-hint is-error set-series-problem" role="alert">{problem.text}</p>}
        </SettingsCard>
      ))}
      {editing && (
        <SeriesDialog document={editing.document} series={editing.series} all={rows} onClose={() => setEditing(null)}
          onSaved={(row) => { setNotice(editing.series ? 'Series saved' : `${row.name} added`); setEditing(null); load() }} />
      )}
      {deleting && <DeleteRows noun="series" rows={deleting} remove={deleteSeries} onClose={() => setDeleting(null)} onDeleted={(ids) => { if (ids.length) { setNotice('Series deleted'); load() } }} />}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}
