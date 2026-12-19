import { useState } from 'react'
import { formatCount } from '../../lib/format'
import { Icon } from '../Icon'
import { SearchField } from './CrmUi'
import './records.css'

export default function RecordTools({
  noun, views, view, viewLabel, onView, counts, columns, filters, narrow, reset, onColumns, placeholder, children,
}) {
  const [expanded, setExpanded] = useState(false)
  const active = Object.values(filters.columns).filter(Boolean).length
  const options = [{ value: '', label: `All ${noun}` }, ...views]
  return (
    <>
      <div className="record-views" role="group" aria-label={viewLabel}>
        {options.map(({ value, label }) => (
          <button type="button" key={value} aria-pressed={view === value} onClick={() => onView(value)}>
            {label}{counts && <span>{formatCount(counts[value] || 0)}</span>}
          </button>
        ))}
      </div>
      <div className="crm-toolbar">
        <div className="record-finder">
          <SearchField label={`Search ${noun}`} placeholder={placeholder || `Search ${noun}`} value={filters.search} onChange={(search) => narrow({ search })} />
          <div className="record-controls">
            <button type="button" className="crm-btn crm-btn--secondary" title="Column filters" aria-label={active ? `Filters (${active})` : 'Filters'} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
              <Icon name="filter" size={16} /><span>Filters</span>{active > 0 && active}
            </button>
            {onColumns && <button type="button" className="crm-btn crm-btn--secondary" aria-label="Columns" title="Columns" onClick={onColumns}><Icon name="panel" size={16} /><span>Columns</span></button>}
            {reset && <button type="button" className="crm-btn crm-btn--ghost" title="Reset filters" aria-label="Reset filters" onClick={reset}><Icon name="retry" size={16} /><span>Reset</span></button>}
          </div>
        </div>
        <select className="crm-select crm-toolbar-select record-view-select" aria-label={viewLabel} value={view} onChange={(event) => onView(event.target.value)}>
          {options.map(({ value, label }) => <option key={value} value={value}>{!value && noun.endsWith('orders') ? 'All orders' : label}{counts && ` (${formatCount(counts[value] || 0)})`}</option>)}
        </select>
        {children}
      </div>
      {expanded && (
        <div className="record-filters" role="group" aria-label="Column filters">
          {columns.map(({ key, head }) => (
            <label className="crm-field" key={key}>
              <span className="crm-label">{head}</span>
              <input className="crm-input" value={filters.columns[key] || ''} autoComplete="off"
                onChange={(event) => narrow({ columns: { ...filters.columns, [key]: event.target.value } })} />
            </label>
          ))}
        </div>
      )}
    </>
  )
}
