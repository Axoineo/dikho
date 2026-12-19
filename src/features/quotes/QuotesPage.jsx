import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import {
  BulkBar, ConfirmDialog, ActionTray, PageHeader, RecordList, Pagination, Toast,
} from '../../components/crm/CrmUi'
import { useRecordColumns } from '../../components/crm/useRecordColumns'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { INVOICE } from '../../lib/invoiceRecord'
import { orderCell, periodDates, SALES } from '../../lib/orderRecord'
import { QUOTE, quoteColumns, quoteQuantities, QUOTE_STATES, QUOTE_TONES, quoteState, quoteWorkbook } from '../../lib/quoteRecord'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import { downloadXlsx } from '../../lib/xlsx'
import ColumnsDialog from '../items/ColumnsDialog'
import DeleteRows from '../ledgers/DeleteRows'
import { RowMenu } from '../orders/OrdersPage'
import { errorText } from '../parties/partyApi'
import { deleteQuotes, fetchQuotes, setQuoteState } from './quoteApi'
import { defaultPeriod, documentColumns, useDocumentRows } from '../orders/useDocumentRows'
import { DocumentGrid, DocumentTools } from '../orders/DocumentList'

const PAGE_SIZES = [10, 25, 50, 150]
const NO_FILTERS = { search: '', state: '', stage: '', columns: {} }
const STANDARD = ['order_number', 'company', 'order_date', 'valid_until', 'sub_total', 'total']
const STORE = 'dikho-quote-columns'
// How the list was left, for whoever comes back from a quote.
let left = {}

// The order list's helpers read these names.
const stateOf = (row, day) => quoteState(row, row.progress, day)
const asOrder = (row) => ({ ...row, order_number: row.quote_number, order_date: row.quote_date, company: row.party_name })

// What each change is called, for the question and the notice.
const STATE_WORDS = {
  close: { title: 'Close', button: 'Close', done: 'closed', body: 'A closed quote cannot be changed or invoiced until it is reopened. Invoices made from it stay as they are.' },
  reopen: { title: 'Reopen', button: 'Reopen', done: 'reopened', body: 'It can then be changed and invoiced again.' },
  cancel: { title: 'Cancel', button: 'Cancel quote', done: 'cancelled', body: 'A cancelled quote keeps its number and can only be deleted. One that invoices were made from cannot be cancelled: close it instead.' },
}

/** Every estimate and quote of a period in one list, as HisabKitab's: with what invoices bill of each. */
export default function QuotesPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const day = today()
  const allColumns = useMemo(() => documentColumns(quoteColumns(), STANDARD), [])
  const [start] = useState(() => (location.state?.back !== false && left) || {})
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
    store: STORE, columns: allColumns, standard, locked: 'order_number', setFilters, setSort,
  })
  const [checked, setChecked] = useState(() => new Set())
  // 'columns', { deleting: rows }, { state: 'close' | 'reopen' | 'cancel', rows }.
  const [open, setOpen] = useState(null)
  const [notice, setNotice] = useState(location.state?.notice || '')
  const reload = () => setReloadKey((key) => key + 1)
  const dates = periodDates(period.value, day, period)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    fetchQuotes(dates)
      .then((found) => { if (!cancelled) setRows(found.map(asOrder)) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setRows([]); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
    // `dates` by value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates[0], dates[1], reloadKey])
  useEffect(() => { left = { period, filters, sort, page, pageSize } }, [period, filters, sort, page, pageSize])
  useEffect(() => { if (location.state) navigate(QUOTE.path, { replace: true, state: null }) }, [location.state, navigate])

  const { columns, counts, matching } = useDocumentRows({
    rows, allColumns, shown, filters, day, states: QUOTE_STATES, stateOf: stateOf, sort,
  })
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const may = Object.fromEntries(['create', 'edit', 'delete', 'export'].map((action) => [action, can(`quotes.${action}`)]))
  const narrowed = Boolean(filters.search || filters.state || Object.values(filters.columns).some(Boolean))

  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const reset = () => { narrow(NO_FILTERS); setPeriod(defaultPeriod) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => { const next = new Set(old); ids.forEach((id) => (on ? next.add(id) : next.delete(id))); return next })
  const openQuote = (row) => navigate(`${QUOTE.path}/${row.id}`)

  async function change(state, wanted) {
    setOpen(null)
    setActionError('')
    try {
      const { done, kept } = await setQuoteState(wanted.map((row) => row.id), state)
      if (done.length) setNotice(done.length === 1 ? `Quote ${STATE_WORDS[state].done}` : `${formatCount(done.length)} quotes ${STATE_WORDS[state].done}`)
      if (kept.length) setActionError(kept.map((item) => `${item.name}: ${item.reason}`).join(' '))
      reload()
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    setChecked(new Set())
  }

  const exportRows = (chosen) => downloadXlsx(`Quotes ${day}.xlsx`, quoteWorkbook(chosen, allColumns, orderCell, day))

  const newButton = may.create && <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate(`${QUOTE.path}/new`)}><Icon name="plus" size={17} /> New quote</button>
  const live = (row) => !row.cancelled_at && !row.closed_at

  return (
    <div className="crm-page record-page document-page">
      <PageHeader title={QUOTE.title}>
        <ActionTray label="List actions">
          {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(matching)} disabled={loading || !matching.length}><Icon name="download" size={16} /> Export</button>}
        </ActionTray>
        {newButton}
      </PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun="quote" onClear={() => setChecked(new Set())}>
              {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(ticked)}><Icon name="download" size={16} /> Export</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ state: 'close', rows: ticked.filter(live) })} disabled={!ticked.some(live)}>Close</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ state: 'cancel', rows: ticked.filter((row) => !row.cancelled_at) })} disabled={ticked.every((row) => row.cancelled_at)}>Cancel</button>}
              {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ deleting: ticked })}><Icon name="trash" size={16} /> Delete</button>}
            </BulkBar>
          ) : (
            <DocumentTools kind={QUOTE} states={QUOTE_STATES} counts={loading || error ? null : counts} columns={columns}
              period={period} onPeriod={(next) => { setPeriod(next); goTo(1) }} filters={filters} narrow={narrow}
              onColumns={() => setOpen('columns')} reset={narrowed || period.value !== 'year' ? reset : null} />
          )}

          {(error || actionError) && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{error ? 'Could not load quotes.' : 'That did not work for all of them.'}</strong> {error || actionError}</div>
            </div>
          )}
        </>
      }>
        <DocumentGrid kind={QUOTE} columns={columns} visible={visible} matching={matching} loading={loading}
          error={error} reload={reload} narrowed={narrowed} onClear={reset} period={period} newButton={newButton}
          sort={sort} onSort={(next) => { setSort(next); goTo(1) }} checked={checked} tick={tick} onOpen={openQuote}
          day={day} states={QUOTE_STATES} tones={QUOTE_TONES} stateOf={stateOf}>
          {(row) => {
            const invoiced = Number(row.progress?.invoices) > 0
            const pending = quoteQuantities(row.progress).pending > 0
            return (
              <>
                <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`${QUOTE.path}/${row.id}/print`) }} aria-label={`PDF of ${row.quote_number}`} title="PDF"><Icon name="file" size={16} /></button>
                <RowMenu label={`More for ${row.quote_number}`} items={[
                  live(row) && may.edit && { label: 'Edit', icon: 'edit', run: () => openQuote(row) },
                  live(row) && pending && can('invoices.create') && { label: 'Create invoice', icon: 'invoice', run: () => navigate(`${INVOICE.path}/new`, { state: { fromQuote: row.id } }) },
                  live(row) && can('sales_orders.create') && { label: 'Create sales order', icon: 'plus', run: () => navigate(`${SALES.path}/new`, { state: { fromQuote: row.id } }) },
                  may.create && { label: 'Duplicate', icon: 'copy', run: () => navigate(`${QUOTE.path}/new`, { state: { copyId: row.id } }) },
                  live(row) && may.edit && { label: 'Close', icon: 'check', run: () => setOpen({ state: 'close', rows: [row] }) },
                  row.closed_at && may.edit && { label: 'Reopen', icon: 'retry', run: () => setOpen({ state: 'reopen', rows: [row] }) },
                  !row.cancelled_at && !invoiced && may.edit && { label: 'Cancel', icon: 'close', run: () => setOpen({ state: 'cancel', rows: [row] }) },
                  !invoiced && may.delete && { label: 'Delete', icon: 'trash', run: () => setOpen({ deleting: [row] }) },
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
      {open?.state && (
        <ConfirmDialog title={`${STATE_WORDS[open.state].title} ${open.rows.length === 1 ? `quote ${open.rows[0].quote_number}` : `${formatCount(open.rows.length)} quotes`}?`}
          danger={open.state === 'cancel'} confirmLabel={STATE_WORDS[open.state].button} cancelLabel="Keep it" onConfirm={() => change(open.state, open.rows)} onClose={() => setOpen(null)}>
          <p>{STATE_WORDS[open.state].body}</p>
        </ConfirmDialog>
      )}
      {open?.deleting && (
        <DeleteRows noun="quote" rows={open.deleting.map((row) => ({ ...row, name: row.quote_number }))} remove={deleteQuotes} onClose={() => setOpen(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Quote deleted' : `${formatCount(ids.length)} quotes deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
