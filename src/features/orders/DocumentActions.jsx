import { Link } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { ActionTray } from '../../components/crm/CrmUi'
import { formatRupees } from '../../lib/format'
import './documentEditor.css'

export function DocumentActions({ kind, record, neighbours, onSettings }) {
  const adjacent = (id, direction) => {
    const label = `${direction} ${kind.one}`
    const arrow = <Icon name="chevron" size={16} />
    return id
      ? <Link className="crm-icon-btn" to={`${kind.path}/${id}`} aria-label={label} title={label}>{arrow}</Link>
      : <span className="crm-icon-btn" aria-disabled="true" title={label}>{arrow}</span>
  }
  return (
    <ActionTray label={`Actions for ${kind.many}`}>
      {(neighbours.previous || neighbours.next) && <>
        <span className="crm-flip">{adjacent(neighbours.previous, 'Previous')}</span>
        {adjacent(neighbours.next, 'Next')}
      </>}
      {record && <Link className="crm-btn crm-btn--secondary" to={`${kind.path}/${record.id}/print`}><Icon name="file" size={16} /> PDF</Link>}
      {onSettings && <button type="button" className="crm-icon-btn" onClick={onSettings} aria-label={`Settings of ${kind.many}`} title="Settings"><Icon name="sliders" size={16} /></button>}
    </ActionTray>
  )
}

export function DocumentBar({ readOnly, busy, onPrint, amount, label, headingRef }) {
  function showTotals() {
    headingRef.current?.focus({ preventScroll: true })
    headingRef.current?.scrollIntoView({ block: 'start' })
  }
  return (
    <>
      {!readOnly && <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={onPrint}>Save and print</button>}
      <button type="button" className="document-running-total" title="Go to totals" onClick={showTotals}>
        {label}<strong>{formatRupees(amount)}</strong>
        <Icon name="chevron" size={16} />
      </button>
    </>
  )
}
