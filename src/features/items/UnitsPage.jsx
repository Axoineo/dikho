import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { unitLabel } from '../../lib/itemRecord'
import { Icon } from '../../components/Icon'
import { BulkBar, Cell, EmptyState, PageHeader, ResultCount, RowCheck, SearchField, SkeletonRows, SortHeader, Toast } from '../../components/crm/CrmUi'
import { errorText } from '../parties/partyApi'
import DeleteRows from '../ledgers/DeleteRows'
import { deleteUnits, fetchUnits } from './itemApi'
import UnitDialog from './UnitDialog'

export default function UnitsPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const [units, setUnits] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState(null)
  const [checked, setChecked] = useState(() => new Set())
  // { unit } while the window is open; unit is null for a new one.
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [notice, setNotice] = useState('')
  const reload = () => setReloadKey((key) => key + 1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    fetchUnits()
      .then((found) => { if (!cancelled) setUnits(found) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setUnits([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [reloadKey])

  const wanted = search.trim().toLowerCase()
  const { column, ascending } = sort || { column: 'name', ascending: true }
  const rows = units.map((unit) => ({ ...unit, gst: unitLabel(units.find((item) => item.id === unit.gst_unit_id) || unit) }))
    .filter((unit) => !wanted || `${unit.name}\n${unit.code}\n${unit.gst}`.toLowerCase().includes(wanted))
    .sort((a, b) => (a[column].localeCompare(b[column]) || a.name.localeCompare(b.name)) * (ascending ? 1 : -1))
  const own = rows.filter((unit) => !unit.built_in)
  const ticked = own.filter((unit) => checked.has(unit.id))
  const tick = (ids, on) => setChecked((old) => {
    const next = new Set(old)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })

  return (
    <div className="crm-page">
      <PageHeader title="Units" subtitle="What items are counted in. The standard units cannot be changed.">
        <button type="button" className="crm-btn crm-btn--secondary" onClick={() => navigate('/items')}>Items</button>
        {can('items.create') && <button type="button" className="crm-btn crm-btn--primary" onClick={() => setEditing({ unit: null })}><Icon name="plus" size={17} /> New unit</button>}
      </PageHeader>

      {ticked.length > 0 ? (
        <BulkBar count={ticked.length} noun="unit" onClear={() => setChecked(new Set())}>
          <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setDeleting(ticked)}><Icon name="trash" size={16} /> Delete</button>
        </BulkBar>
      ) : (
        <div className="crm-toolbar">
          <SearchField value={search} onChange={setSearch} placeholder="Search by name or code" label="Search units" />
          {!loading && !error && <ResultCount shown={rows.length} total={rows.length} noun="unit" filtered={Boolean(wanted)} />}
        </div>
      )}

      {error && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>Could not load units.</strong> {error}</div>
        </div>
      )}

      <section className="crm-card">
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                {can('items.delete') && (
                  <th className="crm-col-check crm-hide-sm">
                    <RowCheck label="Select every unit of your own" checked={own.length > 0 && ticked.length === own.length} some={ticked.length > 0} onChange={(on) => tick(own.map((unit) => unit.id), on)} />
                  </th>
                )}
                <SortHeader column="name" sort={sort} onSort={setSort} style={{ width: 'auto' }}>Name</SortHeader>
                <SortHeader column="code" sort={sort} onSort={setSort} style={{ width: '110px' }}>Code</SortHeader>
                <SortHeader column="gst" sort={sort} onSort={setSort} className="crm-hide-sm" style={{ width: '34%' }}>For GST</SortHeader>
                <th className="crm-col-acts" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={can('items.delete') ? 5 : 4} /> : rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="crm-empty-cell">
                    {error ? <EmptyState icon="listBullet" title="Nothing to show" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={reload}>Try again</button>} />
                      : <EmptyState title="No units match" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => setSearch('')}>Clear search</button>} />}
                  </td>
                </tr>
              ) : rows.map((unit) => (
                <tr key={unit.id}>
                  {can('items.delete') && (
                    <td className="crm-col-check crm-hide-sm">{!unit.built_in && <RowCheck label={`Select ${unit.name}`} checked={checked.has(unit.id)} onChange={(on) => tick([unit.id], on)} />}</td>
                  )}
                  <td><Cell main={unit.name} strong /></td>
                  <td><Cell main={unit.code} mono /></td>
                  <td className="crm-hide-sm">{unit.gst}</td>
                  <td className="crm-col-acts">
                    {!unit.built_in && (
                      <div className="crm-row-acts is-always">
                        {can('items.edit') && <button type="button" className="crm-icon-btn" onClick={() => setEditing({ unit })} aria-label={`Edit ${unit.name}`} title="Edit"><Icon name="edit" size={16} /></button>}
                        {can('items.delete') && <button type="button" className="crm-icon-btn" onClick={() => setDeleting([unit])} aria-label={`Delete ${unit.name}`} title="Delete"><Icon name="trash" size={16} /></button>}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {editing && (
        <UnitDialog units={units} unit={editing.unit} onClose={() => setEditing(null)}
          onSaved={(saved) => { setNotice(editing.unit ? 'Unit saved' : `${saved.name} added`); setEditing(null); reload() }} />
      )}
      {deleting && (
        <DeleteRows noun="unit" rows={deleting} remove={deleteUnits} onClose={() => setDeleting(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Unit deleted' : `${formatCount(ids.length)} units deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
