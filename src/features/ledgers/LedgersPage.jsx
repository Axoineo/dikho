import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { balanceText, groupLabel, ledgerRow, narrowLedgers, NO_LEDGER_FILTERS, sortLedgers } from '../../lib/ledgerRecord'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { Icon } from '../../components/Icon'
import {
  BulkBar, Cell, EmptyState, PageHeader, Pagination, ResultCount, RowCheck, RowChevron, RowTitle, SearchField, SkeletonRows, SortHeader, StatusPill, Switch, Toast,
} from '../../components/crm/CrmUi'
import { errorText } from '../parties/partyApi'
import DeleteRows from './DeleteRows'
import { deleteLedgers, fetchBalances, fetchGroups, fetchLedgers, setLedgersActive } from './ledgerApi'

const PAGE_SIZES = [25, 50, 150]
const PERMISSION = { client: 'clients', vendor: 'vendors', ledger: 'ledgers' }
const COLUMNS = [
  // 'auto' because an old rule in index.css gives every second column 72px.
  { key: 'name', head: 'Ledger name', width: 'auto' },
  { key: 'group', head: 'Group', width: '124px', className: 'crm-hide-sm' },
  { key: 'gstin', head: 'GSTIN', width: '152px', className: 'crm-hide-sm crm-hide-lg', mono: true },
  { key: 'pan', head: 'PAN', width: '110px', className: 'crm-hide-sm crm-hide-lg', mono: true },
  { key: 'opening', head: 'Opening balance', width: '136px', className: 'crm-num crm-hide-sm', money: true },
  { key: 'closing', head: 'Closing balance', width: '136px', className: 'crm-num', money: true },
]

/** Every account in one list. It is loaded whole, so any column can be searched and sorted. */
export default function LedgersPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const seesBalances = can('ledgers.balances')
  const [data, setData] = useState({ groups: [], ledgers: [] })
  const [balances, setBalances] = useState(null)
  const [asOn, setAsOn] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [balanceError, setBalanceError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [filters, setFilters] = useState(NO_LEDGER_FILTERS)
  const [sort, setSort] = useState(null)
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => preferredPageSize(PAGE_SIZES))
  const [checked, setChecked] = useState(() => new Set())
  const [deleting, setDeleting] = useState(null)
  const [notice, setNotice] = useState(location.state?.notice || '')

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all([fetchGroups(), fetchLedgers()])
      .then(([groups, ledgers]) => { if (!cancelled) setData({ groups, ledgers }) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setData({ groups: [], ledgers: [] }); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [reloadKey])

  useEffect(() => {
    if (!seesBalances) return undefined
    let cancelled = false
    setBalances(null)
    setBalanceError('')
    fetchBalances(asOn)
      .then((found) => { if (!cancelled) setBalances(found) })
      .catch((problem) => { console.error(problem); if (!cancelled) setBalanceError(errorText(problem)) })
    return () => { cancelled = true }
  }, [asOn, reloadKey, seesBalances])

  // Said once: not again when the page is reloaded.
  useEffect(() => { if (location.state?.notice) navigate('/ledgers', { replace: true, state: null }) }, [location.state, navigate])

  const { groups, ledgers } = data
  const rows = useMemo(() => ledgers.map((row) => ledgerRow(row, groups, balances)), [ledgers, groups, balances])
  const matching = useMemo(() => sortLedgers(narrowLedgers(rows, filters, groups), sort), [rows, filters, groups, sort])
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const columns = COLUMNS.filter(({ key }) => key !== 'closing' || seesBalances)
  const may = (row, what) => can(`${PERMISSION[row.kind]}.${what}`)
  const canTick = ['ledgers', 'clients', 'vendors'].some((module) => can(`${module}.edit`) || can(`${module}.delete`))
  const columnCount = columns.length + (canTick ? 3 : 2)
  const narrowed = Boolean(filters.search || filters.status || filters.group || filters.hideZero || Object.values(filters.columns).some(Boolean))

  // What was ticked may no longer be on the page.
  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => {
    const next = new Set(old)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })

  async function changeStatus(wanted, active) {
    setActionError('')
    try {
      const changed = new Set(await setLedgersActive(wanted, active))
      setData((old) => ({ ...old, ledgers: old.ledgers.map((row) => (changed.has(row.id) ? { ...row, active } : row)) }))
      if (changed.size) setNotice(changed.size === 1 ? `Ledger is now ${active ? 'active' : 'inactive'}` : `${formatCount(changed.size)} ledgers are now ${active ? 'active' : 'inactive'}`)
      if (changed.size < wanted.length) setActionError(`${formatCount(wanted.length - changed.size)} could not be changed. You may not have permission to edit them.`)
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
      // Some may have changed before it went wrong.
      setReloadKey((key) => key + 1)
    }
    setChecked(new Set())
  }

  const newButton = can('ledgers.create') && (
    <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate('/ledgers/new')}><Icon name="plus" size={17} /> New ledger</button>
  )

  return (
    <div className="crm-page">
      <PageHeader title="Ledgers" subtitle="Every account: clients, vendors, banks, taxes, income and expenses.">
        <button type="button" className="crm-btn crm-btn--secondary" onClick={() => navigate('/ledger-groups')}>Groups</button>
        {newButton}
      </PageHeader>

      {ticked.length > 0 ? (
        <BulkBar count={ticked.length} noun="ledger" onClear={() => setChecked(new Set())}>
          {ticked.every((row) => may(row, 'edit')) && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => changeStatus(ticked, true)}>Make active</button>}
          {ticked.every((row) => may(row, 'edit')) && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => changeStatus(ticked, false)}>Make inactive</button>}
          {ticked.every((row) => may(row, 'delete')) && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setDeleting(ticked)}><Icon name="trash" size={16} /> Delete</button>}
        </BulkBar>
      ) : (
        <div className="crm-toolbar">
          <SearchField value={filters.search} onChange={(search) => narrow({ search })} placeholder="Search by name, group, GSTIN or PAN" label="Search ledgers" />
          <select className="crm-select crm-toolbar-select" aria-label="Status" value={filters.status} onChange={(event) => narrow({ status: event.target.value })}>
            <option value="">Any status</option><option value="active">Active</option><option value="inactive">Inactive</option>
          </select>
          <select className="crm-select crm-toolbar-select" aria-label="Group" value={filters.group} onChange={(event) => narrow({ group: event.target.value })}>
            <option value="">Any group</option>
            {groups.map((group) => <option key={group.id} value={group.id}>{groupLabel(groups, group.id)}</option>)}
          </select>
          {seesBalances && (
            <>
              <label className="crm-toolbar-choice">Balance as on <input type="date" className="crm-input" style={{ width: 'auto' }} value={asOn} onChange={(event) => setAsOn(event.target.value)} /></label>
              <span className="crm-toolbar-choice is-switch"><Switch checked={filters.hideZero} onChange={(hideZero) => narrow({ hideZero })} label="Hide zero closing balance" /> Hide zero balance</span>
            </>
          )}
          {!loading && !error && <ResultCount shown={matching.length} total={matching.length} noun="ledger" filtered={narrowed} />}
        </div>
      )}

      {(error || actionError || balanceError) && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>{error ? 'Could not load ledgers.' : actionError ? 'That did not work.' : 'Could not load closing balances.'}</strong> {error || actionError || balanceError}</div>
        </div>
      )}

      <section className="crm-card">
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                {canTick && (
                  <th className="crm-col-check crm-hide-sm">
                    <RowCheck label="Select every ledger on this page" checked={visible.length > 0 && ticked.length === visible.length} some={ticked.length > 0} onChange={(on) => tick(visible.map((row) => row.id), on)} />
                  </th>
                )}
                {columns.map(({ key, head, width, className }) => <SortHeader key={key} column={key} sort={sort} onSort={(next) => { setSort(next); goTo(1) }} className={className} style={{ width }}>{head}</SortHeader>)}
                <SortHeader column="active" sort={sort} onSort={(next) => { setSort(next); goTo(1) }} className="crm-hide-sm" style={{ width: canTick ? '68px' : '104px' }}>Status</SortHeader>
                <th className="crm-col-acts" aria-label="Actions" />
              </tr>
              <tr className="crm-col-search crm-hide-sm">
                {canTick && <th />}
                {columns.map(({ key, head, className }) => (
                  <th key={key} className={className}>
                    <input value={filters.columns[key] || ''} aria-label={`Search ${head.toLowerCase()}`} autoComplete="off" onChange={(event) => narrow({ columns: { ...filters.columns, [key]: event.target.value } })} />
                  </th>
                ))}
                <th /><th />
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={columnCount} /> : visible.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="crm-empty-cell">
                    {error ? (
                      <EmptyState icon="listBullet" title="Nothing to show" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => setReloadKey(reloadKey + 1)}>Try again</button>} />
                    ) : narrowed ? (
                      <EmptyState title="No ledgers match" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => narrow(NO_LEDGER_FILTERS)}>Clear search and filters</button>}>Try part of the name, or another group.</EmptyState>
                    ) : (
                      <EmptyState icon="listBullet" title="No ledgers yet" action={newButton}>Add your bank accounts, cash and expenses. Clients and vendors appear here by themselves.</EmptyState>
                    )}
                  </td>
                </tr>
              ) : visible.map((row) => (
                <tr key={row.id} className={`crm-row${checked.has(row.id) ? ' is-checked' : ''}`} onClick={() => navigate(`/ledgers/${row.id}`)}>
                  {canTick && <td className="crm-col-check crm-hide-sm"><RowCheck label={`Select ${row.name}`} checked={checked.has(row.id)} onChange={(on) => tick([row.id], on)} /></td>}
                  {columns.map(({ key, className, mono, money }) => (
                    <td key={key} className={className}>
                      {key === 'name' ? <RowTitle name={row.name} onOpen={() => navigate(`/ledgers/${row.id}`)} />
                        : <Cell mono={mono || money} main={money ? (row[key] === null ? '' : balanceText(row[key])) : row[key]} />}
                    </td>
                  ))}
                  <td className="crm-hide-sm">
                    {may(row, 'edit') ? (
                      <Switch checked={row.active} onChange={(on) => changeStatus([row], on)} label={`${row.name}: active`} />
                    ) : <StatusPill tone={row.active ? 'active' : 'inactive'}>{row.active ? 'Active' : 'Inactive'}</StatusPill>}
                  </td>
                  <td className="crm-col-acts">
                    <div className="crm-row-acts">
                      {may(row, 'edit') && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`/ledgers/${row.id}`) }} aria-label={`Edit ${row.name}`} title="Edit"><Icon name="edit" size={16} /></button>}
                      {may(row, 'delete') && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); setDeleting([row]) }} aria-label={`Delete ${row.name}`} title="Delete"><Icon name="trash" size={16} /></button>}
                      <RowChevron />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!error && (
          <Pagination page={current} totalPages={totalPages} start={matching.length === 0 ? 0 : (current - 1) * pageSize + 1} end={Math.min(current * pageSize, matching.length)} total={matching.length}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={goTo} onPageSize={(size) => { setPageSize(size); goTo(1) }} />
        )}
      </section>

      {deleting && (
        <DeleteRows noun="ledger" rows={deleting} remove={deleteLedgers} onClose={() => setDeleting(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Ledger deleted' : `${formatCount(ids.length)} ledgers deleted`)
            setReloadKey((key) => key + 1)
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
