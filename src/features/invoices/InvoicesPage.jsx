import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import {
  BulkBar, Cell, ConfirmDialog, EmptyState, Field, PageHeader, Pagination, ResultCount, RowCheck, RowChevron, RowTitle, SearchField, SkeletonRows, SortHeader, StatusPill, Toast,
} from '../../components/crm/CrmUi'
import { useAccess } from '../../lib/access'
import { formatCount, formatRupees } from '../../lib/format'
import { INVOICE, invoiceColumns, invoiceWorkbook, PAYMENT_STATES, PAYMENT_TONES, paymentLabel, paymentState } from '../../lib/invoiceRecord'
import { narrowOrders, orderCell, orderSums, periodDates, PERIODS, sortOrders } from '../../lib/orderRecord'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import { downloadXlsx } from '../../lib/xlsx'
import ColumnsDialog from '../items/ColumnsDialog'
import DeleteRows from '../ledgers/DeleteRows'
import { RowMenu } from '../orders/OrdersPage'
import { errorText } from '../parties/partyApi'
import { cancelInvoices, deleteInvoices, fetchInvoices } from './invoiceApi'

const PAGE_SIZES = [10, 25, 50, 150]
const NO_FILTERS = { search: '', state: '', stage: '', columns: {} }
const STORE = 'dikho-sales_invoice-columns'
// How the list was left, for whoever comes back from an invoice.
let left = {}

function savedColumns(columns) {
  try {
    const keys = JSON.parse(localStorage.getItem(STORE))
    if (Array.isArray(keys)) return ['order_number', ...columns.map((column) => column.key).filter((key) => key !== 'order_number' && keys.includes(key))]
  } catch { /* Private window: the standard ones. */ }
  return columns.filter((column) => column.standard).map((column) => column.key)
}
// The order list's helpers read these names.
const asOrder = (row) => ({ ...row, order_number: row.invoice_number, order_date: row.invoice_date, company: row.party_name })

/** Every invoice of a period in one list, as HisabKitab's sales list: what each comes to and what is still due. */
export default function InvoicesPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const day = today()
  const allColumns = useMemo(() => invoiceColumns(), [])
  const [start] = useState(() => (location.state?.back !== false && left) || {})
  const [period, setPeriod] = useState(start.period || { value: 'year', from: '', to: '' })
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [filters, setFilters] = useState(start.filters || NO_FILTERS)
  const [sort, setSort] = useState(start.sort || null)
  const [page, setPage] = useState(start.page || 1)
  const [pageSize, setPageSize] = useState(() => start.pageSize || preferredPageSize(PAGE_SIZES))
  const [shown, setShown] = useState(() => savedColumns(allColumns))
  const [checked, setChecked] = useState(() => new Set())
  // 'columns', { deleting: rows }, { cancelling: rows }.
  const [open, setOpen] = useState(null)
  const [notice, setNotice] = useState(location.state?.notice || '')
  const reload = () => setReloadKey((key) => key + 1)
  const dates = periodDates(period.value, day, period)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    fetchInvoices(dates)
      .then((found) => { if (!cancelled) setRows(found.map(asOrder)) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setRows([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // `dates` by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates[0], dates[1], reloadKey])
  useEffect(() => { left = { period, filters, sort, page, pageSize } }, [period, filters, sort, page, pageSize])
  useEffect(() => { if (location.state) navigate(INVOICE.path, { replace: true, state: null }) }, [location.state, navigate])

  const columns = allColumns.filter((column) => shown.includes(column.key))
  const matching = useMemo(() => {
    const found = narrowOrders(rows, { ...filters, state: '', stage: '' }, columns, day).filter((row) => !filters.state || paymentState(row) === filters.state)
    if (sort?.column !== 'state') return sortOrders(found, sort, columns, day)
    const order = PAYMENT_STATES.map((item) => item.value)
    return sortOrders(found, null, columns, day).sort((a, b) => (order.indexOf(paymentState(a)) - order.indexOf(paymentState(b))) * (sort.ascending ? 1 : -1))
  }, [rows, filters, columns, sort, day])
  const sums = useMemo(() => orderSums(matching, columns), [matching, columns])
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const may = Object.fromEntries(['create', 'edit', 'delete', 'export'].map((action) => [action, can(`invoices.${action}`)]))
  const columnCount = columns.length + 3
  const narrowed = Boolean(filters.search || filters.state || Object.values(filters.columns).some(Boolean))

  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next })
  const openInvoice = (row) => navigate(`${INVOICE.path}/${row.id}`)

  async function cancel(wanted, reason) {
    setOpen(null)
    setActionError('')
    try {
      const { done, kept } = await cancelInvoices(wanted.map((row) => row.id), reason)
      if (done.length) setNotice(done.length === 1 ? 'Invoice cancelled' : `${formatCount(done.length)} invoices cancelled`)
      if (kept.length) setActionError(kept.map((item) => `${item.name}: ${item.reason}`).join(' '))
      reload()
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    setChecked(new Set())
  }
  function applyColumns(keys) {
    setShown(keys)
    try { localStorage.setItem(STORE, JSON.stringify(keys)) } catch { /* for this visit only */ }
    setFilters((old) => ({ ...old, columns: Object.fromEntries(Object.entries(old.columns).filter(([key]) => keys.includes(key))) }))
    if (sort && sort.column !== 'state' && !keys.includes(sort.column)) setSort(null)
    setOpen(null)
  }
  const exportRows = (chosen) => downloadXlsx(`Invoices ${day}.xlsx`, invoiceWorkbook(chosen, allColumns, orderCell))

  const newButton = may.create && <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate(`${INVOICE.path}/new`)}><Icon name="plus" size={17} /> New invoice</button>

  return (
    <div className="crm-page">
      <PageHeader title="Invoices" subtitle="Tax invoices to clients, entered in the books, with what is still due.">
        {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(matching)} disabled={!matching.length}><Icon name="download" size={16} /> Export</button>}
        {newButton}
      </PageHeader>

      {ticked.length > 0 ? (
        <BulkBar count={ticked.length} noun="invoice" onClear={() => setChecked(new Set())}>
          {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(ticked)}><Icon name="download" size={16} /> Export</button>}
          {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ cancelling: ticked.filter((row) => !row.cancelled_at) })} disabled={ticked.every((row) => row.cancelled_at)}>Cancel</button>}
          {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ deleting: ticked })}><Icon name="trash" size={16} /> Delete</button>}
        </BulkBar>
      ) : (
        <div className="crm-toolbar">
          <SearchField value={filters.search} onChange={(search) => narrow({ search })} placeholder="Search by number, client, GSTIN or amount" label="Search invoices" />
          <select className="crm-select crm-toolbar-select" aria-label="Period" value={period.value} onChange={(event) => { setPeriod({ ...period, value: event.target.value }); setPage(1); setChecked(new Set()) }}>
            {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          {period.value === 'custom' && (
            <>
              <input type="date" className="crm-input crm-toolbar-select" aria-label="From" value={period.from} onChange={(event) => setPeriod({ ...period, from: event.target.value })} />
              <input type="date" className="crm-input crm-toolbar-select" aria-label="To" value={period.to} onChange={(event) => setPeriod({ ...period, to: event.target.value })} />
            </>
          )}
          <select className="crm-select crm-toolbar-select" aria-label="Payment status" value={filters.state} onChange={(event) => narrow({ state: event.target.value })}>
            <option value="">Any payment status</option>
            {PAYMENT_STATES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
          <button type="button" className="crm-btn crm-btn--secondary crm-hide-sm" onClick={() => setOpen('columns')}>Columns</button>
          {!loading && !error && <ResultCount shown={matching.length} total={matching.length} noun="invoice" filtered={narrowed} />}
        </div>
      )}

      {(error || actionError) && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>{error ? 'Could not load invoices.' : 'That did not work for all of them.'}</strong> {error || actionError}</div>
        </div>
      )}

      <section className="crm-card">
        <div className="crm-table-scroll">
          <table className={`crm-table crm-table--wide${shown.includes('company') ? ' has-party' : ''}`} style={{ '--crm-table-min': `${columns.reduce((sum, column) => sum + column.width, 40 + 120 + 116)}px` }}>
            <thead>
              <tr>
                <th className="crm-col-check crm-hide-sm">
                  <RowCheck label="Select every invoice on this page" checked={visible.length > 0 && ticked.length === visible.length} some={ticked.length > 0} onChange={(on) => tick(visible.map((row) => row.id), on)} />
                </th>
                {columns.map(({ key, head, width, money }) => (
                  <SortHeader key={key} column={key} sort={sort} onSort={(next) => { setSort(next); goTo(1) }} style={{ width: key === 'company' ? 'auto' : `${width}px` }}
                    className={`${money ? 'crm-num' : ''}${key === 'order_number' ? ' crm-col-name' : key === 'total' ? '' : ' crm-hide-sm'}`}>{head}</SortHeader>
                ))}
                <SortHeader column="state" sort={sort} onSort={(next) => { setSort(next); goTo(1) }} className="crm-hide-sm" style={{ width: '120px' }}>Payment status</SortHeader>
                <th className="crm-col-acts crm-col-acts--3" aria-label="Actions" />
              </tr>
              <tr className="crm-col-search crm-hide-sm">
                <th />
                {columns.map(({ key, head }) => (
                  <th key={key} className={key === 'order_number' ? 'crm-col-name' : undefined}>
                    <input value={filters.columns[key] || ''} aria-label={`Search ${head}`} autoComplete="off" onChange={(event) => narrow({ columns: { ...filters.columns, [key]: event.target.value } })} />
                  </th>
                ))}
                <th /><th />
              </tr>
              {!loading && matching.length > 0 && (
                <tr className="crm-sums crm-hide-sm">
                  <td />
                  {columns.map((column) => (
                    <td key={column.key} className={`${column.money ? 'crm-num crm-mono' : ''}${column.key === 'order_number' ? ' crm-col-name' : ''}`}>
                      {column.key === 'order_number' ? 'Total' : column.total ? formatRupees(sums[column.key]) : ''}
                    </td>
                  ))}
                  <td /><td />
                </tr>
              )}
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={columnCount} /> : visible.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="crm-empty-cell">
                    {error ? (
                      <EmptyState icon="listBullet" title="Nothing to show" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={reload}>Try again</button>} />
                    ) : narrowed ? (
                      <EmptyState title="No invoices match" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => narrow(NO_FILTERS)}>Clear search and filters</button>}>Try part of the number or the name, or another period.</EmptyState>
                    ) : (
                      <EmptyState icon="listBullet" title={period.value === 'all' ? 'No invoices yet' : 'No invoices in this period'} action={newButton}>
                        {period.value === 'all' ? 'Add the first invoice.' : 'Choose another period above, or add one.'}
                      </EmptyState>
                    )}
                  </td>
                </tr>
              ) : visible.map((row) => {
                const state = paymentState(row)
                const cancelled = state === 'cancelled'
                const settled = Number(row.settled) > 0
                return (
                  <tr key={row.id} className={`crm-row${checked.has(row.id) ? ' is-checked' : ''}`} onClick={() => openInvoice(row)}>
                    <td className="crm-col-check crm-hide-sm"><RowCheck label={`Select ${row.invoice_number}`} checked={checked.has(row.id)} onChange={(on) => tick([row.id], on)} /></td>
                    {columns.map((column) => (
                      <td key={column.key} className={`${column.money ? 'crm-num' : ''}${column.key === 'order_number' ? ' crm-col-name' : column.key === 'total' ? '' : ' crm-hide-sm'}`}>
                        {column.key === 'order_number'
                          ? <RowTitle name={row.invoice_number} sub={row.party_name} onOpen={() => openInvoice(row)} />
                          : <Cell mono={column.mono || column.money} main={orderCell(column, row)} title={orderCell(column, row)} />}
                      </td>
                    ))}
                    <td className="crm-hide-sm"><StatusPill tone={PAYMENT_TONES[state]}>{paymentLabel(state)}</StatusPill></td>
                    <td className="crm-col-acts">
                      <div className="crm-row-acts is-always">
                        <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`${INVOICE.path}/${row.id}/print`) }} aria-label={`PDF of ${row.invoice_number}`} title="PDF"><Icon name="file" size={16} /></button>
                        <RowMenu label={`More for ${row.invoice_number}`} items={[
                          !cancelled && may.edit && { label: 'Edit', icon: 'edit', run: () => openInvoice(row) },
                          may.create && { label: 'Duplicate', icon: 'copy', run: () => navigate(`${INVOICE.path}/new`, { state: { copyId: row.id } }) },
                          !cancelled && state !== 'paid' && can('payments.record') && { label: 'Create receipt', icon: 'plus', run: () => navigate('/receipts/new', { state: { settleInvoice: { id: row.id, client_id: row.client_id } } }) },
                          !cancelled && !settled && may.edit && { label: 'Cancel', icon: 'close', run: () => setOpen({ cancelling: [row] }) },
                          !settled && may.delete && { label: 'Delete', icon: 'trash', run: () => setOpen({ deleting: [row] }) },
                        ].filter(Boolean)} />
                        <RowChevron />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {!error && (
          <Pagination page={current} totalPages={totalPages} start={matching.length === 0 ? 0 : (current - 1) * pageSize + 1} end={Math.min(current * pageSize, matching.length)} total={matching.length}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={goTo} onPageSize={(size) => { setPageSize(size); goTo(1) }} />
        )}
      </section>

      {open === 'columns' && <ColumnsDialog columns={allColumns} shown={shown} standard={allColumns.filter((column) => column.standard).map((column) => column.key)} locked="order_number" onClose={() => setOpen(null)} onApply={applyColumns} />}
      {open?.cancelling && <CancelDialog rows={open.cancelling} onClose={() => setOpen(null)} onConfirm={(reason) => cancel(open.cancelling, reason)} />}
      {open?.deleting && (
        <DeleteRows noun="invoice" rows={open.deleting.map((row) => ({ ...row, name: row.invoice_number }))} remove={deleteInvoices} onClose={() => setOpen(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Invoice deleted' : `${formatCount(ids.length)} invoices deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}

function CancelDialog({ rows, onClose, onConfirm }) {
  const [reason, setReason] = useState('')
  const what = rows.length === 1 ? `invoice ${rows[0].invoice_number}` : `${formatCount(rows.length)} invoices`
  return (
    <ConfirmDialog title={`Cancel ${what}?`} danger confirmLabel="Cancel invoice" cancelLabel="Keep it" onConfirm={() => onConfirm(reason.trim())} onClose={onClose}>
      <p>A cancelled invoice keeps its number, leaves the books and cannot be changed again. One that a receipt settles is not cancelled.</p>
      <Field label="Reason" htmlFor="invoice-cancel-reason"><textarea id="invoice-cancel-reason" className="crm-input crm-textarea" rows={2} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
    </ConfirmDialog>
  )
}
