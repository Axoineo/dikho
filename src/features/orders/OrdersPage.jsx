import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import {
  BulkBar, ConfirmDialog, ActionTray, PageHeader, RecordList, Pagination, Toast,
} from '../../components/crm/CrmUi'
import { useRecordColumns } from '../../components/crm/useRecordColumns'
import { useAccess } from '../../lib/access'
import { capital, formatCount } from '../../lib/format'
import { ORDER_STATUS_OPTIONS } from '../../lib/gst'
import {
  isPurchase, orderColumns, orderState, orderWorkbook, periodDates, STATES, STATE_TONES,
} from '../../lib/orderRecord'
import { listValues, preferredPageSize, useSettings } from '../../lib/settings'
import { useEscape } from '../../lib/useEscape'
import { today } from '../../lib/voucherRecord'
import { downloadXlsx } from '../../lib/xlsx'
import ColumnsDialog from '../items/ColumnsDialog'
import DeleteRows from '../ledgers/DeleteRows'
import { errorText } from '../parties/partyApi'
import { deleteOrders, fetchOrders, setOrderState } from './orderApi'
import { defaultPeriod, documentColumns, useDocumentRows } from './useDocumentRows'
import { DocumentGrid, DocumentTools } from './DocumentList'

const PAGE_SIZES = [10, 25, 50, 150]
const NO_FILTERS = { search: '', state: '', stage: '', columns: {} }
// How each list was left, for whoever comes back from an order.
const left = {}

/** Every order of a period in one list, so any column can be searched, sorted and added up. */
export default function OrdersPage({ kind }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const day = today()
  const allColumns = useMemo(() => documentColumns(orderColumns(kind)), [kind])
  const [start] = useState(() => (location.state?.back !== false && left[kind.key]) || {})
  const [period, setPeriod] = useState(start.period || defaultPeriod)
  const [rows, setRows] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [filters, setFilters] = useState(start.filters || NO_FILTERS)
  const [sort, setSort] = useState(start.sort || null)
  const [page, setPage] = useState(start.page || 1)
  const [pageSize, setPageSize] = useState(() => start.pageSize || preferredPageSize(PAGE_SIZES))
  const standard = allColumns.filter((column) => column.standard).map((column) => column.key)
  const { shown, applyColumns } = useRecordColumns({
    store: `dikho-${kind.key}-columns`, columns: allColumns, standard, locked: 'order_number', setFilters, setSort,
  })
  const [checked, setChecked] = useState(() => new Set())
  // 'columns', { deleting: rows }, { asking: { state, rows } }.
  const [open, setOpen] = useState(null)
  const [notice, setNotice] = useState(location.state?.notice || '')
  const reload = () => setReloadKey((key) => key + 1)
  const dates = periodDates(period.value, day, period)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    fetchOrders(kind, dates)
      .then((found) => { if (!cancelled) setRows(found) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setRows([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // `dates` by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, dates[0], dates[1], reloadKey])
  useEffect(() => { left[kind.key] = { period, filters, sort, page, pageSize } }, [kind, period, filters, sort, page, pageSize])
  useEffect(() => { if (location.state) navigate(kind.path, { replace: true, state: null }) }, [location.state, navigate, kind])

  const { columns, counts, matching } = useDocumentRows({
    rows, allColumns, shown, filters, day, states: STATES, stateOf: orderState, sort,
  })
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const may = Object.fromEntries(['create', 'edit', 'delete', 'export'].map((action) => [action, can(`${kind.module}.${action}`)]))
  const narrowed = Boolean(filters.search || filters.state || filters.stage || Object.values(filters.columns).some(Boolean))
  const stages = listValues('order_status', ORDER_STATUS_OPTIONS)

  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const reset = () => { narrow(NO_FILTERS); setPeriod(defaultPeriod) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next })
  const openOrder = (row) => navigate(`${kind.path}/${row.id}`)
  const nameOf = (row) => row.order_number || `#${row.id}`

  async function changeState(state, wanted) {
    setOpen(null)
    setActionError('')
    try {
      const changed = new Set(await setOrderState(wanted.map((row) => row.id), state))
      const done = { close: 'closed', reopen: 'reopened', cancel: 'cancelled' }[state]
      if (changed.size) setNotice(changed.size === 1 ? `${capital(kind.one)} ${done}` : `${formatCount(changed.size)} ${kind.many} ${done}`)
      if (changed.size < wanted.length) setActionError(`${formatCount(wanted.length - changed.size)} could not be ${done}. They may already be, or you may not have permission.`)
      reload()
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    setChecked(new Set())
  }

  const exportRows = (chosen) => downloadXlsx(`${kind.title} ${day}.xlsx`, orderWorkbook(chosen, kind, allColumns, day))
  const stateAction = (state, wanted) => setOpen({ asking: { state, rows: wanted } })

  const newButton = may.create && <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate(`${kind.path}/new`)}><Icon name="plus" size={17} /> New {kind.one}</button>

  return (
    <div className="crm-page record-page document-page">
      <PageHeader title={kind.title}>
        <ActionTray label="List actions">
          {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(matching)} disabled={loading || !matching.length}><Icon name="download" size={16} /> Export</button>}
        </ActionTray>
        {newButton}
      </PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun={kind.one} onClear={() => setChecked(new Set())}>
              {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(ticked)}><Icon name="download" size={16} /> Export</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => stateAction('close', ticked)}>Mark as closed</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => stateAction('cancel', ticked)}>Cancel</button>}
              {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ deleting: ticked })}><Icon name="trash" size={16} /> Delete</button>}
            </BulkBar>
          ) : (
            <DocumentTools kind={kind} states={STATES} counts={loading || error ? null : counts} columns={columns}
              period={period} onPeriod={(next) => { setPeriod(next); goTo(1) }} filters={filters} narrow={narrow}
              onColumns={() => setOpen('columns')} reset={narrowed || period.value !== 'year' ? reset : null}>
              <select className="crm-select crm-toolbar-select" aria-label="Stage" value={filters.stage} onChange={(event) => narrow({ stage: event.target.value })}>
                <option value="">Any stage</option>
                {stages.map((stage) => <option key={stage}>{stage}</option>)}
              </select>
            </DocumentTools>
          )}

          {(error || actionError) && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{error ? `Could not load ${kind.many}.` : 'That did not work.'}</strong> {error || actionError}</div>
            </div>
          )}
        </>
      }>
        <DocumentGrid kind={kind} columns={columns} visible={visible} matching={matching} loading={loading}
          error={error} reload={reload} narrowed={narrowed} onClear={reset} period={period} newButton={newButton}
          sort={sort} onSort={(next) => { setSort(next); goTo(1) }} checked={checked} tick={tick} onOpen={openOrder}
          day={day} states={STATES} tones={STATE_TONES} stateOf={orderState}>
          {(row, state) => {
            const cancelled = state === 'cancelled'
            return (
              <>
                <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`${kind.path}/${row.id}/print`) }} aria-label={`PDF of ${nameOf(row)}`} title="PDF"><Icon name="file" size={16} /></button>
                <RowMenu label={`More for ${nameOf(row)}`} items={[
                  !cancelled && may.edit && { label: 'Edit', icon: 'edit', run: () => openOrder(row) },
                  may.create && { label: 'Duplicate', icon: 'copy', run: () => navigate(`${kind.path}/new`, { state: { copyId: row.id } }) },
                  !isPurchase(kind) && { label: 'Tax invoice', icon: 'invoice', run: () => navigate(`${kind.path}/${row.id}/invoice`) },
                  may.edit && (state === 'open' || state === 'expired') && { label: 'Mark as closed', icon: 'check', run: () => stateAction('close', [row]) },
                  may.edit && state === 'closed' && { label: 'Reopen', icon: 'retry', run: () => stateAction('reopen', [row]) },
                  may.edit && !cancelled && { label: 'Cancel', icon: 'close', run: () => stateAction('cancel', [row]) },
                  may.delete && { label: 'Delete', icon: 'trash', run: () => setOpen({ deleting: [row] }) },
                ].filter(Boolean)} />
              </>
            )
          }}
        </DocumentGrid>
        {!error && (
          <Pagination page={current} totalPages={totalPages} start={matching.length === 0 ? 0 : (current - 1) * pageSize + 1} end={Math.min(current * pageSize, matching.length)} total={matching.length}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={goTo} onPageSize={(size) => { setPageSize(size); goTo(1) }} />
        )}
      </RecordList>

      {open === 'columns' && <ColumnsDialog columns={allColumns} shown={shown} standard={standard} locked="order_number" onClose={() => setOpen(null)} onApply={(keys) => { applyColumns(keys); setOpen(null) }} />}
      {open?.asking && <StateDialog kind={kind} {...open.asking} onClose={() => setOpen(null)} onConfirm={() => changeState(open.asking.state, open.asking.rows)} />}
      {open?.deleting && (
        <DeleteRows noun={kind.one} rows={open.deleting.map((row) => ({ ...row, name: nameOf(row) }))} remove={deleteOrders} onClose={() => setOpen(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? `${capital(kind.one)} deleted` : `${formatCount(ids.length)} ${kind.many} deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}

const ASK = {
  close: { title: 'Close', confirm: 'Mark as closed', copy: 'A closed order cannot be changed until someone reopens it.' },
  reopen: { title: 'Reopen', confirm: 'Reopen', copy: 'It can be changed again.' },
  cancel: { title: 'Cancel', confirm: 'Cancel order', copy: 'A cancelled order stays to be looked up, cannot be changed or reopened, and counts for nothing in the totals. Only deleting is left.' },
}
function StateDialog({ kind, state, rows, onClose, onConfirm }) {
  const what = rows.length === 1 ? `${kind.one} ${rows[0].order_number || `#${rows[0].id}`}` : `${formatCount(rows.length)} ${kind.many}`
  return (
    <ConfirmDialog title={`${ASK[state].title} ${what}?`} danger={state === 'cancel'} confirmLabel={ASK[state].confirm} cancelLabel={state === 'cancel' ? 'Keep it' : 'Cancel'} onConfirm={onConfirm} onClose={onClose}>
      <p>{ASK[state].copy}</p>
    </ConfirmDialog>
  )
}

/** More actions of a row, behind one button. The list floats above the page, so no scrolling table cuts it off. */
export function RowMenu({ label, items }) {
  const [place, setPlace] = useState(null)
  const button = useRef(null)
  const list = useRef(null)
  const close = () => setPlace(null)
  useEscape(() => { close(); button.current?.focus() }, Boolean(place), true)
  useEffect(() => {
    if (!place) return undefined
    const away = (event) => { if (!list.current?.contains(event.target) && !button.current?.contains(event.target)) close() }
    document.addEventListener('mousedown', away)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    list.current?.querySelector('button')?.focus()
    return () => {
      document.removeEventListener('mousedown', away)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [place])
  if (!items.length) return null
  function toggle(event) {
    event.stopPropagation()
    if (place) { close(); return }
    const box = event.currentTarget.getBoundingClientRect()
    // Near the bottom of the screen it opens upwards.
    const up = box.bottom > window.innerHeight - 44 * items.length - 24
    setPlace({ right: Math.max(8, window.innerWidth - box.right), ...(up ? { bottom: window.innerHeight - box.top + 4 } : { top: box.bottom + 4 }) })
  }
  return (
    <div className="crm-menu" onClick={(event) => event.stopPropagation()}>
      <button ref={button} type="button" className="crm-icon-btn" aria-haspopup="menu" aria-expanded={Boolean(place)} onClick={toggle} aria-label={label} title="More"><Icon name="more" size={16} /></button>
      {place && createPortal(
        <div ref={list} className="crm-menu-list" role="menu" aria-label={label} style={{ position: 'fixed', ...place }} onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key === 'Tab') { close(); return }
            if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
            event.preventDefault()
            const buttons = [...event.currentTarget.querySelectorAll('button')]
            const at = buttons.indexOf(document.activeElement)
            buttons[(at + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus()
          }}>
          {items.map((item) => (
            <button type="button" role="menuitem" key={item.label} onClick={() => { close(); item.run() }}><Icon name={item.icon} size={15} /> {item.label}</button>
          ))}
        </div>, document.body)}
    </div>
  )
}
