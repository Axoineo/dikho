import { CheckToggle } from '../../components/crm/CrmUi'
import { FormCard } from '../../components/crm/FormPage'
import { formatDisplayDate, formatRupees } from '../../lib/format'
import { autoSettle, settleSums } from '../../lib/invoiceRecord'

/**
 * HisabKitab's "Settle invoices?" on a receipt: which invoices of the client it pays and
 * how much, with part of it adjusted to another ledger, such as TDS the client kept.
 * `rows` as settleRows() makes them, null while loading.
 */
export default function SettleInvoices({ on, onToggle, rows, onRows, amount, adjustLedgers, shown, readOnly, error }) {
  const put = (id, changes) => onRows(rows.map((row) => (row.invoice_id === id ? { ...row, ...changes } : row)))
  const sums = rows ? settleSums(rows, amount) : null
  return (
    <FormCard title="Invoices">
      <div className="crm-entry-foot">
        <CheckToggle checked={on} disabled={readOnly} onChange={onToggle}>Settle invoices of this client</CheckToggle>
        {on && rows?.length > 0 && !readOnly && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={() => onRows(autoSettle(rows, amount))}>Settle oldest first</button>}
      </div>
      {on && error && <p className="crm-hint is-error" role="alert">{error}</p>}
      {on && !error && rows === null && <p className="crm-hint" role="status">Loading the invoices of this client…</p>}
      {on && rows?.length === 0 && <p className="crm-hint">This client owes nothing on any invoice.</p>}
      {on && rows?.length > 0 && (
        <div className="crm-settle" role="table" aria-label="Invoices this receipt settles">
          <div className="crm-settle-row is-head" role="row">
            <span role="columnheader">Invoice</span><span role="columnheader">Date</span><span role="columnheader" className="is-end">Total</span><span role="columnheader" className="is-end">Due</span>
            <span role="columnheader">Received for it</span><span role="columnheader">Adjusted to</span><span role="columnheader">Adjusted</span>
          </div>
          {rows.map((row) => {
            const wrong = (name) => shown[`settle:${row.invoice_id}:${name}`]
            return (
              <div className="crm-settle-row" role="row" key={row.invoice_id}>
                <span role="cell" className="crm-mono">{row.invoice_number}</span>
                <span role="cell">{formatDisplayDate(row.invoice_date)}</span>
                <span role="cell" className="is-end" data-label="Total">{formatRupees(row.total)}</span>
                <span role="cell" className="is-end" data-label="Due">{formatRupees(row.due)}</span>
                <span role="cell" data-label="Received for it">
                  <input className="crm-input" inputMode="decimal" maxLength={16} autoComplete="off" aria-label={`Received for ${row.invoice_number}`} value={row.received} disabled={readOnly}
                    aria-invalid={Boolean(wrong('received'))} title={wrong('received') || undefined} onChange={(event) => put(row.invoice_id, { received: event.target.value })} />
                </span>
                <span role="cell" data-label="Adjusted to">
                  <select className="crm-select" aria-label={`Ledger adjusted on ${row.invoice_number}`} value={row.adjust_ledger_id ?? ''} disabled={readOnly}
                    aria-invalid={Boolean(wrong('adjust_ledger_id'))} onChange={(event) => put(row.invoice_id, { adjust_ledger_id: event.target.value ? Number(event.target.value) : null })}>
                    <option value="">Nothing adjusted</option>
                    {adjustLedgers.map((ledger) => <option key={ledger.id} value={ledger.id}>{ledger.name}</option>)}
                  </select>
                </span>
                <span role="cell" data-label="Adjusted">
                  <input className="crm-input" inputMode="decimal" maxLength={16} autoComplete="off" aria-label={`Adjusted on ${row.invoice_number}`} value={row.adjust} disabled={readOnly}
                    aria-invalid={Boolean(wrong('adjust'))} onChange={(event) => put(row.invoice_id, { adjust: event.target.value })} />
                </span>
                {(wrong('received') || wrong('adjust_ledger_id') || wrong('adjust')) && <span className="crm-hint is-error crm-span-all">{wrong('received') || wrong('adjust_ledger_id') || wrong('adjust')}</span>}
              </div>
            )
          })}
          <div className="crm-entry-foot">
            <span>Settled {formatRupees(sums.received)}</span>
            <span className={sums.unsettled < 0 ? 'crm-hint is-error' : undefined}>Not for an invoice {formatRupees(sums.unsettled)}</span>
          </div>
          {shown.settle && <p className="crm-hint is-error" role="alert">{shown.settle}</p>}
        </div>
      )}
    </FormCard>
  )
}
