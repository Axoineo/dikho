import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { Icon } from '../../components/Icon'
import { BulkBar, Cell, EmptyState, PageHeader, ResultCount, RowCheck, SearchField, SkeletonRows, SortHeader, Toast } from '../../components/crm/CrmUi'
import { errorText } from '../parties/partyApi'
import DeleteRows from './DeleteRows'
import GroupDialog from './GroupDialog'
import { LEDGER_GROUPS } from './ledgerApi'

/** The groups of ledgers, or of items: `of` says which (LEDGER_GROUPS, ITEM_GROUPS). */
export default function GroupsPage({ of = LEDGER_GROUPS }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const [groups, setGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState(null)
  const [checked, setChecked] = useState(() => new Set())
  // { group } while the window is open; group is null for a new one.
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [notice, setNotice] = useState('')
  const reload = () => setReloadKey((key) => key + 1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    of.fetch()
      .then((found) => { if (!cancelled) setGroups(found) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setGroups([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [of, reloadKey])

  const wanted = search.trim().toLowerCase()
  const { column, ascending } = sort || { column: 'name', ascending: true }
  const rows = groups.map((group) => ({ ...group, parent: groups.find((item) => item.id === group.parent_id)?.name || '' }))
    .filter((group) => !wanted || `${group.name}\n${group.parent}`.toLowerCase().includes(wanted))
    .sort((a, b) => (a[column].localeCompare(b[column]) || a.name.localeCompare(b.name)) * (ascending ? 1 : -1))
  const own = rows.filter((group) => !of.builtIn(group))
  const ticked = own.filter((group) => checked.has(group.id))
  const tick = (ids, on) => setChecked((old) => {
    const next = new Set(old)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })

  return (
    <div className="crm-page">
      <PageHeader title={of.title} subtitle={of.subtitle}>
        <button type="button" className="crm-btn crm-btn--secondary" onClick={() => navigate(of.list.to)}>{of.list.label}</button>
        {can(`${of.module}.create`) && <button type="button" className="crm-btn crm-btn--primary" onClick={() => setEditing({ group: null })}><Icon name="plus" size={17} /> New group</button>}
      </PageHeader>

      {ticked.length > 0 ? (
        <BulkBar count={ticked.length} noun="group" onClear={() => setChecked(new Set())}>
          <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setDeleting(ticked)}><Icon name="trash" size={16} /> Delete</button>
        </BulkBar>
      ) : (
        <div className="crm-toolbar">
          <SearchField value={search} onChange={setSearch} placeholder="Search by name or parent group" label="Search groups" />
          {!loading && !error && <ResultCount shown={rows.length} total={rows.length} noun="group" filtered={Boolean(wanted)} />}
        </div>
      )}

      {error && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>Could not load groups.</strong> {error}</div>
        </div>
      )}

      <section className="crm-card">
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                {can(`${of.module}.delete`) && (
                  <th className="crm-col-check crm-hide-sm">
                    <RowCheck label="Select every group of your own" checked={own.length > 0 && ticked.length === own.length} some={ticked.length > 0} onChange={(on) => tick(own.map((group) => group.id), on)} />
                  </th>
                )}
                <SortHeader column="name" sort={sort} onSort={setSort} style={{ width: 'auto' }}>Name</SortHeader>
                <SortHeader column="parent" sort={sort} onSort={setSort} style={{ width: '40%' }}>Parent group</SortHeader>
                <th className="crm-col-acts" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={can(`${of.module}.delete`) ? 4 : 3} /> : rows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="crm-empty-cell">
                    {error ? <EmptyState icon="listBullet" title="Nothing to show" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={reload}>Try again</button>} />
                      : <EmptyState title="No groups match" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => setSearch('')}>Clear search</button>} />}
                  </td>
                </tr>
              ) : rows.map((group) => (
                <tr key={group.id}>
                  {can(`${of.module}.delete`) && (
                    <td className="crm-col-check crm-hide-sm">{!of.builtIn(group) && <RowCheck label={`Select ${group.name}`} checked={checked.has(group.id)} onChange={(on) => tick([group.id], on)} />}</td>
                  )}
                  <td><Cell main={group.name} strong /></td>
                  <td>{group.parent || <span className="crm-section-note">Main group</span>}</td>
                  <td className="crm-col-acts">
                    {!of.builtIn(group) && (
                      <div className="crm-row-acts is-always">
                        {can(`${of.module}.edit`) && <button type="button" className="crm-icon-btn" onClick={() => setEditing({ group })} aria-label={`Edit ${group.name}`} title="Edit"><Icon name="edit" size={16} /></button>}
                        {can(`${of.module}.delete`) && <button type="button" className="crm-icon-btn" onClick={() => setDeleting([group])} aria-label={`Delete ${group.name}`} title="Delete"><Icon name="trash" size={16} /></button>}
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
        <GroupDialog of={of} groups={groups} group={editing.group} onClose={() => setEditing(null)}
          onSaved={(saved) => { setNotice(editing.group ? 'Group saved' : `${saved.name} added`); setEditing(null); reload() }} />
      )}
      {deleting && (
        <DeleteRows noun="group" rows={deleting} remove={of.remove} onClose={() => setDeleting(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Group deleted' : `${formatCount(ids.length)} groups deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
