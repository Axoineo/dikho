import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useAccess } from '../../lib/access'
import { Icon } from '../../components/Icon'
import { Field } from '../../components/crm/CrmUi'
import { numberProblem, seriesText } from '../../lib/numberSeries'
import { today } from '../../lib/voucherRecord'
import SeriesDialog from './SeriesDialog'

/** The series and number of an order. `number` comes from useOrderNumber(); `problem`, once saving was tried. */
export default function OrderNumber({ number, document, label, id, form, onType, problem = '' }) {
  const { can } = useAccess()
  const [editing, setEditing] = useState(null)
  const { isNew, series, active, next, typed, setTyped } = number
  const mayManage = can('settings.manage')

  // As before there were series: an order that exists, or a database without them.
  if (!isNew || (!series && !number.loading && !number.error)) {
    return (
      <Field label={label} htmlFor={id} required hint={problem || (number.locked ? 'Given out automatically' : undefined)} hintTone={problem ? 'error' : undefined}>
        <input id={id} className="crm-input crm-mono-input" value={form.order_number} maxLength={130} readOnly={number.locked} aria-invalid={Boolean(problem)} onChange={(event) => onType(event.target.value)} />
      </Field>
    )
  }
  if (!series) {
    return (
      <Field label={label} htmlFor={id} required hint={number.error || undefined} hintTone={number.error ? 'error' : undefined}>
        {number.error
          ? <button type="button" id={id} className="crm-btn crm-btn--secondary" onClick={number.retry}>Try again</button>
          : <input id={id} className="crm-input" value="" placeholder="Loading…" readOnly />}
      </Field>
    )
  }

  const { method } = series
  const date = form.order_date || today()
  const prefix = next?.prefix ?? seriesText(series.prefix, date)
  const suffix = next?.suffix ?? seriesText(series.suffix, date)
  const given = method === 'automatic' || method === 'automatic_multi_user'
  const wrong = (typed && numberProblem(series, typed)) || problem
  const later = method === 'automatic_multi_user' || next?.failed
  return (
    <>
      {(active.length > 1 || mayManage) && (
        <Field label="Series" htmlFor={`${id}-series`}>
          <div className="crm-affix-edit">
            <select id={`${id}-series`} className="crm-select" value={series.id} onChange={(event) => number.choose(Number(event.target.value))}>
              {active.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
            </select>
            {mayManage && (
              <>
                <button type="button" className="crm-icon-btn" aria-label="Edit this series" title="Edit this series" onClick={() => setEditing({ series })}><Icon name="edit" size={16} /></button>
                <button type="button" className="crm-icon-btn" aria-label="Add a series" title="Add a series" onClick={() => setEditing({ series: null })}><Icon name="plus" size={16} /></button>
              </>
            )}
          </div>
        </Field>
      )}
      <Field label={label} htmlFor={id} required={method === 'manual'} hint={wrong || (later ? 'Given when you save' : undefined)} hintTone={wrong ? 'error' : undefined}>
        <div className={`crm-affix${given ? ' is-given' : ''}`}>
          {prefix && <span>{prefix}</span>}
          <input id={id} className="crm-input crm-mono-input" autoComplete="off" maxLength={method === 'manual' ? 50 : 12} inputMode={method === 'manual' ? 'text' : 'numeric'}
            aria-label={`${label}${prefix || suffix ? `, between ${[prefix, suffix].filter(Boolean).join(' and ')}` : ''}`} aria-invalid={Boolean(wrong)}
            value={given ? (later ? '' : next?.body || '') : typed} placeholder={later ? 'Automatic' : next?.body || ''} readOnly={given} onChange={(event) => setTyped(event.target.value)} />
          {suffix && <span>{suffix}</span>}
        </div>
      </Field>
      {editing && createPortal(
        <SeriesDialog document={document} series={editing.series} all={number.all} onClose={() => setEditing(null)} onSaved={(row) => { number.adopt(row); setEditing(null) }} />,
        window.document.body,
      )}
    </>
  )
}
