import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { capital, formatCount, formatDisplayDate, formatRupees } from '../../lib/format'
import { preferredPageSize, useSettings } from '../../lib/settings'
import {
  financialYear, narrowVouchers, PAYMENT_MODES, sortVouchers, today, totalOf, voucherPermission, voucherRow, yearEnd, yearLabel, yearStart,
} from '../../lib/voucherRecord'
import { Icon } from '../../components/Icon'
import {
  BulkBar, Cell, EmptyState, ListLoadError, RecordList, PageHeader, Pagination, ResultCount, RowCheck, RowChevron, RowTitle, SearchField, SkeletonRows, SortHeader, Toast,
} from '../../components/crm/CrmUi'
import DeleteRows from '../ledgers/DeleteRows'
import { errorText } from '../parties/partyApi'
import BooksLock from './BooksLock'
import { deleteVouchers, fetchLock, fetchVouchers } from './voucherApi'

const PAGE_SIZES = [25, 50, 150]

/** The list of receipts, payments or journals between two dates: this financial year at first. */
export default function VouchersPage({ kind }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const thisYear = financialYear(today())
  const [range, setRange] = useState({ from: yearStart(thisYear), to: yearEnd(thisYear) })
  const [loaded, setLoaded] = useState([])
  const [lock, setLock] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [filters, setFilters] = useState({ search: '', mode: '' })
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
    Promise.all([fetchVouchers(kind, range.from, range.to), fetchLock()])
      .then(([rows, until]) => { if (!cancelled) { setLoaded(rows); setLock(until) } })
      .catch((problem) => { console.error(problem); if (!cancelled) { setLoaded([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [kind, range, reloadKey])
  // Said once: not again when the page is reloaded.
  useEffect(() => { if (location.state?.notice) navigate(kind.path, { replace: true, state: null }) }, [kind, location.state, navigate])

  const rows = useMemo(() => loaded.map((row) => voucherRow(row, kind)), [loaded, kind])
  const matching = useMemo(() => sortVouchers(narrowVouchers(rows, filters), sort), [rows, filters, sort])
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const isLocked = (row) => Boolean(lock && row.date <= lock)
  const mayDelete = can(voucherPermission(kind, 'delete'))
  const mayEdit = can(voucherPermission(kind, 'edit'))
  const tickable = visible.filter((row) => !isLocked(row))
  const ticked = tickable.filter((row) => checked.has(row.id))
  const narrowed = Boolean(filters.search || filters.mode)
  const isJournal = !kind.bankSide
  const columns = [
    { key: 'number', head: 'Number', width: '80px' },
    { key: 'date', head: 'Date', width: '112px', className: 'crm-hide-sm' },
    // 'auto' because old rules in index.css size the columns of every table.
    { key: 'second', head: isJournal ? 'Credit' : kind.partyLabel, width: 'auto' },
    { key: 'first', head: isJournal ? 'Debit' : kind.bankLabel, width: '13%', className: 'crm-hide-sm' },
    { key: 'amount', head: kind.amountLabel, width: '136px', className: 'crm-num' },
    ...(isJournal ? [] : [{ key: 'mode', head: 'Mode and reference', width: '150px', className: 'crm-hide-sm' }]),
    { key: 'note', head: 'Narration', width: '13%', className: 'crm-hide-sm crm-hide-lg' },
  ]
  const columnCount = columns.length + (mayDelete ? 2 : 1)

  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const between = (changes) => { setRange((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => {
    const next = new Set(old)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })
  const years = Array.from({ length: 8 }, (_, index) => thisYear + 1 - index)
  const chosenYear = years.find((year) => range.from === yearStart(year) && range.to === yearEnd(year))
  const newButton = can(voucherPermission(kind, 'create')) && (
    <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate(`${kind.path}/new`)}><Icon name="plus" size={17} /> New {kind.one}</button>
  )

  return (
    <div className="crm-page">
      <PageHeader title={kind.title} subtitle={kind.copy}>{newButton}</PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun={kind.one} onClear={() => setChecked(new Set())}>
              <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setDeleting(ticked)}><Icon name="trash" size={16} /> Delete</button>
            </BulkBar>
          ) : (
            <div className="crm-toolbar">
              <SearchField value={filters.search} onChange={(search) => narrow({ search })} placeholder="Search number, ledger, amount or narration" label={`Search ${kind.many}`} />
              <select className="crm-select crm-toolbar-select" aria-label="Financial year" value={chosenYear ?? ''} onChange={(event) => between({ from: yearStart(Number(event.target.value)), to: yearEnd(Number(event.target.value)) })}>
                {chosenYear === undefined && <option value="">Own dates</option>}
                {years.map((year) => <option key={year} value={year}>{yearLabel(year)}</option>)}
              </select>
              {!isJournal && (
                <select className="crm-select crm-toolbar-select" aria-label="Payment mode" value={filters.mode} onChange={(event) => narrow({ mode: event.target.value })}>
                  <option value="">Any mode</option>
                  {[...new Set([...PAYMENT_MODES, ...rows.map((row) => row.mode).filter(Boolean)])].map((mode) => <option key={mode}>{mode}</option>)}
                </select>
              )}
              <label className="crm-toolbar-choice">From <input type="date" className="crm-input" style={{ width: 'auto' }} value={range.from} onChange={(event) => between({ from: event.target.value })} /></label>
              <label className="crm-toolbar-choice">To <input type="date" className="crm-input" style={{ width: 'auto' }} value={range.to} onChange={(event) => between({ to: event.target.value })} /></label>
              {!loading && !error && <ResultCount shown={matching.length} total={matching.length} noun={kind.one} filtered={narrowed} />}
            </div>
          )}
          {!loading && !error && (
            <div className="crm-entry-summary">
              <BooksLock until={lock} onChanged={(until) => { setLock(until); setChecked(new Set()); setNotice(until ? `Entries are locked up to ${formatDisplayDate(until)}` : 'No entries are locked') }} />
              <span className="crm-entry-total">Total <strong>{formatRupees(totalOf(matching))}</strong></span>
            </div>
          )}

          {error && (
            <div className="crm-note crm-note--danger" role="alert"><Icon name="alert" size={17} /><div><strong>Could not load {kind.many}.</strong> {error}</div></div>
          )}
        </>
      }>
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                {mayDelete && (
                  <th className="crm-col-check crm-hide-sm">
                    <RowCheck label={`Select every ${kind.one} on this page`} checked={tickable.length > 0 && ticked.length === tickable.length} some={ticked.length > 0} onChange={(on) => tick(tickable.map((row) => row.id), on)} />
                  </th>
                )}
                {columns.map(({ key, head, width, className }) => <SortHeader key={key} column={key} sort={sort} onSort={(next) => { setSort(next); goTo(1) }} className={key === 'second' ? 'crm-col-name' : className} style={{ width }}>{head}</SortHeader>)}
                <th className="crm-col-acts" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={columnCount} /> : visible.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="crm-empty-cell">
                    {error ? <ListLoadError onRetry={() => setReloadKey(reloadKey + 1)} />
                      : narrowed ? <EmptyState title={`No ${kind.many} match`} action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => narrow({ search: '', mode: '' })}>Clear search and filters</button>} />
                        : <EmptyState icon="invoice" title={`No ${kind.many} between these dates`} action={newButton} />}
                  </td>
                </tr>
              ) : visible.map((row) => (
                <tr key={row.id} className={`crm-row${checked.has(row.id) ? ' is-checked' : ''}`} onClick={() => navigate(`${kind.path}/${row.id}`)}>
                  {mayDelete && <td className="crm-col-check crm-hide-sm">{!isLocked(row) && <RowCheck label={`Select ${row.number}`} checked={checked.has(row.id)} onChange={(on) => tick([row.id], on)} />}</td>}
                  {columns.map(({ key, className }) => (
                    <td key={key} className={className}>
                      {key === 'number' ? <RowTitle name={row.number} onOpen={() => navigate(`${kind.path}/${row.id}`)} />
                        : <Cell main={key === 'date' ? formatDisplayDate(row.date) : key === 'amount' ? formatRupees(row.amount) : row[key]} mono={key === 'amount'} sub={(key === 'mode' && row.reference) || undefined} />}
                    </td>
                  ))}
                  <td className="crm-col-acts">
                    <div className="crm-row-acts">
                      {mayEdit && !isLocked(row) && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`${kind.path}/${row.id}`) }} aria-label={`Edit ${row.number}`} title="Edit"><Icon name="edit" size={16} /></button>}
                      {mayDelete && !isLocked(row) && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); setDeleting([row]) }} aria-label={`Delete ${row.number}`} title="Delete"><Icon name="trash" size={16} /></button>}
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
      </RecordList>

      {deleting && (
        <DeleteRows noun={kind.one} rows={deleting} remove={deleteVouchers} onClose={() => setDeleting(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? `${capital(kind.one)} deleted` : `${formatCount(ids.length)} ${kind.many} deleted`)
            setReloadKey((key) => key + 1)
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
