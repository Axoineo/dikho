import { useRef, useState } from 'react'
import { CheckToggle, Field, FormModal } from '../../components/crm/CrmUi'
import { AFFIX_MAX, DOCUMENTS, firstNumber, formToSeries, METHODS, newSeries, partChoices, SERIES_NAME_MAX, seriesProblems, seriesToForm } from '../../lib/numberSeries'
import { today } from '../../lib/voucherRecord'
import { errorText } from '../parties/partyApi'
import { saveSeries } from './numberingApi'

/** Adds a series for `document`, or changes `series`. */
export default function SeriesDialog({ document, series, all, onClose, onSaved }) {
  const [form, setForm] = useState(() => (series ? seriesToForm(series) : newSeries(document)))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const inputs = useRef({})
  const problems = seriesProblems(form, all, series?.id)
  const shown = tried ? problems : {}
  const date = today()
  const put = (change) => setForm((old) => ({ ...old, ...change }))
  const kind = DOCUMENTS.find((item) => item.key === form.document)

  async function submit(event) {
    event.preventDefault()
    // Opened from an order form, which must not be sent too.
    event.stopPropagation()
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError('')
    try {
      onSaved(await saveSeries(series?.id ?? null, formToSeries(form)))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }

  function insert(key, code) {
    const input = inputs.current[key]
    const at = input?.selectionStart ?? form[key].length
    const next = `${form[key].slice(0, at)}${code}${form[key].slice(input?.selectionEnd ?? at)}`
    if (next.length > AFFIX_MAX) return
    put({ [key]: next })
    requestAnimationFrame(() => { input?.focus(); input?.setSelectionRange(at + code.length, at + code.length) })
  }

  const affix = (key, label) => (
    <Field label={label} htmlFor={`series-${key}`} hint={shown[key]} hintTone={shown[key] ? 'error' : undefined}>
      <div className="crm-affix-edit">
        <input id={`series-${key}`} ref={(node) => { inputs.current[key] = node }} className="crm-input" value={form[key]} maxLength={AFFIX_MAX} autoComplete="off" spellCheck={false}
          aria-invalid={Boolean(shown[key])} onChange={(event) => put({ [key]: event.target.value })} />
        <select className="crm-select" value="" aria-label={`Insert into the ${label.toLowerCase()}`} onChange={(event) => insert(key, event.target.value)}>
          <option value="">Insert…</option>
          {partChoices(date).map((part) => <option key={part.code} value={part.code}>{part.label}</option>)}
        </select>
      </div>
    </Field>
  )

  return (
    <FormModal title={series ? 'Edit series' : 'New series'} subtitle={`For ${kind.label.toLowerCase()}.${series ? ' Orders already saved keep their number.' : ''}`} onClose={onClose} onSubmit={submit} busy={busy} error={error}
      submitLabel={series ? 'Save changes' : 'Add series'} footerInfo={problems.start_number || problems.prefix || problems.suffix ? null : <>{form.method === 'manual' ? 'Looks like' : 'First number'} <strong>{firstNumber(form, date)}</strong></>}>
      <div className="crm-form-section">
        <div className="crm-grid">
          <Field label="Series name" htmlFor="series-name" required hint={shown.name} hintTone={shown.name ? 'error' : undefined}>
            <input id="series-name" className="crm-input" value={form.name} maxLength={SERIES_NAME_MAX} autoComplete="off" aria-invalid={Boolean(shown.name)} onChange={(event) => put({ name: event.target.value })} />
          </Field>
          <Field label="Numbering" htmlFor="series-method" required hint={METHODS.find((item) => item.value === form.method).hint}>
            <select id="series-method" className="crm-select" value={form.method} onChange={(event) => put({ method: event.target.value })}>
              {METHODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          {affix('prefix', 'Prefix')}
          {affix('suffix', 'Suffix')}
          {form.method !== 'manual' && <Field label="Start number" htmlFor="series-start_number" required hint={shown.start_number || 'For the first order in the series. 001 keeps three digits.'} hintTone={shown.start_number ? 'error' : undefined}>
            <input id="series-start_number" className="crm-input crm-mono-input" inputMode="numeric" value={form.start_number} maxLength={12} autoComplete="off" aria-invalid={Boolean(shown.start_number)} onChange={(event) => put({ start_number: event.target.value })} />
          </Field>}
          {form.method !== 'manual' && <div className="crm-affix-year">
            <CheckToggle checked={form.restart_yearly} onChange={(restart_yearly) => put({ restart_yearly })}>Start again every financial year</CheckToggle>
          </div>}
        </div>
      </div>
    </FormModal>
  )
}
