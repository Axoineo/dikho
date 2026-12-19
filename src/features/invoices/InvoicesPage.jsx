import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import {
  BulkBar, ConfirmDialog, Field, ActionTray, PageHeader, RecordList, Pagination, Toast,
} from '../../components/crm/CrmUi'
import { useRecordColumns } from '../../components/crm/useRecordColumns'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { INVOICE, invoiceColumns, invoiceWorkbook, PAYMENT_STATES, PAYMENT_TONES, paymentState } from '../../lib/invoiceRecord'
import { orderCell, periodDates } from '../../lib/orderRecord'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import { downloadXlsx } from '../../lib/xlsx'
import ColumnsDialog from '../items/ColumnsDialog'
import DeleteRows from '../ledgers/DeleteRows'
import { RowMenu } from '../orders/OrdersPage'
import { errorText } from '../parties/partyApi'
import { cancelInvoices, deleteInvoices, fetchInvoices } from './invoiceApi'
import { defaultPeriod, documentColumns, useDocumentRows } from '../orders/useDocumentRows'
import { DocumentGrid, DocumentTools } from '../orders/DocumentList'

const PAGE_SIZES = [10, 25, 50, 150]
const NO_FILTERS = { search: '', state: '', stage: '', columns: {} }
const STANDARD = ['order_number', 'company', 'order_date', 'total', 'settled', 'due']
const STORE = 'dikho-sales_invoice-columns'
// How the list was left, for whoever comes back from an invoice.
let left = {}

// The order list's helpers read these names.
const asOrder = (row) => ({ ...row, order_number: row.invoice_number, order_date: row.invoice_date, company: row.party_name })

/** Every invoice of a period in one list, as HisabKitab's sales list: what each comes to and what is still due. */
export default function InvoicesPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const day = today()
  const allColumns = useMemo(() => documentColumns(invoiceColumns(), STANDARD), [])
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

  const { columns, counts, matching } = useDocumentRows({
    rows, allColumns, shown, filters, day, states: PAYMENT_STATES, stateOf: paymentState, sort,
  })
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const may = Object.fromEntries(['create', 'edit', 'delete', 'export'].map((action) => [action, can(`invoices.${action}`)]))
  const narrowed = Boolean(filters.search || filters.state || Object.values(filters.columns).some(Boolean))

  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const reset = () => { narrow(NO_FILTERS); setPeriod(defaultPeriod) }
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

  const exportRows = (chosen) => downloadXlsx(`Invoices ${day}.xlsx`, invoiceWorkbook(chosen, allColumns, orderCell))

  const newButton = may.create && <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate(`${INVOICE.path}/new`)}><Icon name="plus" size={17} /> New invoice</button>

  return (
    <div className="crm-page record-page document-page">
      <PageHeader title={INVOICE.title}>
        <ActionTray label="List actions">
          {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(matching)} disabled={loading || !matching.length}><Icon name="download" size={16} /> Export</button>}
        </ActionTray>
        {newButton}
      </PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun="invoice" onClear={() => setChecked(new Set())}>
              {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(ticked)}><Icon name="download" size={16} /> Export</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ cancelling: ticked.filter((row) => !row.cancelled_at) })} disabled={ticked.every((row) => row.cancelled_at)}>Cancel</button>}
              {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ deleting: ticked })}><Icon name="trash" size={16} /> Delete</button>}
            </BulkBar>
          ) : (
            <DocumentTools kind={INVOICE} states={PAYMENT_STATES} counts={loading || error ? null : counts} columns={columns}
              period={period} onPeriod={(next) => { setPeriod(next); goTo(1) }} filters={filters} narrow={narrow}
              onColumns={() => setOpen('columns')} reset={narrowed || period.value !== 'year' ? reset : null} />
          )}

          {(error || actionError) && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{error ? 'Could not load invoices.' : 'That did not work for all of them.'}</strong> {error || actionError}</div>
            </div>
          )}
        </>
      }>
        <DocumentGrid kind={INVOICE} columns={columns} visible={visible} matching={matching} loading={loading}
          error={error} reload={reload} narrowed={narrowed} onClear={reset} period={period} newButton={newButton}
          sort={sort} onSort={(next) => { setSort(next); goTo(1) }} checked={checked} tick={tick} onOpen={openInvoice}
          day={day} states={PAYMENT_STATES} tones={PAYMENT_TONES} stateOf={paymentState}>
          {(row, state) => {
            const cancelled = state === 'cancelled'
            const settled = Number(row.settled) > 0
            return (
              <>
                <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); navigate(`${INVOICE.path}/${row.id}/print`) }} aria-label={`PDF of ${row.invoice_number}`} title="PDF"><Icon name="file" size={16} /></button>
                <RowMenu label={`More for ${row.invoice_number}`} items={[
                  !cancelled && may.edit && { label: 'Edit', icon: 'edit', run: () => openInvoice(row) },
                  may.create && { label: 'Duplicate', icon: 'copy', run: () => navigate(`${INVOICE.path}/new`, { state: { copyId: row.id } }) },
                  !cancelled && state !== 'paid' && can('payments.record') && { label: 'Create receipt', icon: 'plus', run: () => navigate('/receipts/new', { state: { settleInvoice: { id: row.id, client_id: row.client_id } } }) },
                  !cancelled && !settled && may.edit && { label: 'Cancel', icon: 'close', run: () => setOpen({ cancelling: [row] }) },
                  !settled && may.delete && { label: 'Delete', icon: 'trash', run: () => setOpen({ deleting: [row] }) },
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
