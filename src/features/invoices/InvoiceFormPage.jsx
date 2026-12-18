import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { ConfirmDialog, Field, StatusPill, Toast } from '../../components/crm/CrmUi'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import { DocumentsField } from '../../components/crm/PartyFields'
import { useAccess } from '../../lib/access'
import { capital, formatDisplayDate, formatRupees } from '../../lib/format'
import { SO_ITEM_TYPE_OPTIONS } from '../../lib/gst'
import {
  blankPayment, copyInvoice, dueOf, formToInvoice, INVOICE, invoiceFromOrder, invoiceProblems, invoiceToForm, MAX_PAYMENTS, newInvoice, paidOnForm, panOf,
  PAYMENT_MODES, PAYMENT_TONES, paymentLabel, paymentState,
} from '../../lib/invoiceRecord'
import { balanceText } from '../../lib/ledgerRecord'
import { addressOf, amendOrder, formTotals, gstTypeFor, orderToForm, partyAddresses, pickParty, SALES, TERMS_MAX, TITLE_MAX, withEmptyLine } from '../../lib/orderRecord'
import { addressLine } from '../../lib/partyRecord'
import { invoiceFromQuote, QUOTE, quoteToForm } from '../../lib/quoteRecord'
import { listValues, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import QuickLedger from '../ledgers/QuickLedger'
import { fetchGroups } from '../ledgers/ledgerApi'
import OrderNumber from '../numbering/OrderNumber'
import { useOrderNumber } from '../numbering/useOrderNumber'
import AddressDialog from '../orders/AddressDialog'
import OrderLines from '../orders/OrderLines'
import OrderSettings from '../orders/OrderSettings'
import OrderTotals from '../orders/OrderTotals'
import QuickParty from '../orders/QuickParty'
import { fetchCatalogue, fetchOrder, fetchPartyBalance } from '../orders/orderApi'
import { errorText } from '../parties/partyApi'
import { documentLink } from '../parties/partyDocuments'
import { fetchQuote } from '../quotes/quoteApi'
import {
  fetchInvoice, fetchInvoiceChoices, fetchInvoiceClients, fetchInvoiceNeighbours, fetchOrdersToInvoice, INVOICE_FILES, saveInvoice, saveInvoiceFiles,
} from './invoiceApi'

const firstType = () => listValues('item_type', SO_ITEM_TYPE_OPTIONS)[0]

/**
 * Adding (/invoices/new) or opening (/invoices/:id) an invoice. A new one can start as a
 * copy (state.copyId), for a sales order (state.fromOrder), for a quote (state.fromQuote) or
 * for a client (state.newFor).
 */
export default function InvoiceFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [round, setRound] = useState({ count: 0, notice: location.state?.notice || '', date: null })
  const copyId = id ? null : location.state?.copyId
  const fromOrder = id || copyId ? null : location.state?.fromOrder
  const fromQuote = id || copyId || fromOrder ? null : location.state?.fromQuote

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    Promise.all([
      id ? fetchInvoice(id) : copyId ? fetchInvoice(copyId) : null, fromOrder ? fetchOrder(SALES, fromOrder) : null, fromQuote ? fetchQuote(fromQuote) : null,
      fetchInvoiceChoices(), fetchCatalogue(), fetchInvoiceClients(), fetchOrdersToInvoice().catch(() => []),
      fetchInvoiceNeighbours(id ? Number(id) : null).catch(() => ({})),
    ])
      .then(([invoice, order, quote, choices, catalogue, parties, orders, neighbours]) => {
        if (!cancelled) setLoaded({ invoice, order, quote, choices, catalogue, parties, orders, neighbours })
      })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [id, copyId, fromOrder, fromQuote, attempt])

  const title = id ? 'Invoice' : 'New invoice'
  if (!loaded) return <FormLoading title={title} error={error} onRetry={() => setAttempt(attempt + 1)} onBack={() => navigate(INVOICE.path)} />
  const copied = !id && loaded.invoice
  return (
    <Form key={`${id || 'new'}-${round.count}`} {...loaded} invoice={copied ? null : loaded.invoice} copyOf={copied ? loaded.invoice : null}
      startDate={round.date} startNotice={round.notice} fileErrors={location.state?.fileErrors}
      onAgain={(notice, date) => setRound((old) => ({ count: old.count + 1, notice, date }))} onReload={() => setAttempt(attempt + 1)} />
  )
}

function Form({ invoice, copyOf, order: forOrder, quote: forQuote, choices: loadedChoices, catalogue: loadedCatalogue, parties: loadedParties, orders, neighbours, startDate, startNotice, fileErrors, onAgain, onReload }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const [choices, setChoices] = useState(loadedChoices)
  const [catalogue, setCatalogue] = useState({ ...loadedCatalogue, ledgers: loadedChoices.ledgers })
  const [parties, setParties] = useState(loadedParties)
  const { company } = choices
  const locked = choices.locked_until || null

  const fill = (form, row) => {
    const next = pickParty(form, row, INVOICE, company)
    return { ...next, party_pan: panOf(next.party_gstin) || row.pan_number || '', place_of_supply: next.billing?.state || '' }
  }
  const [before] = useState(() => {
    const date = startDate || today()
    if (invoice) {
      const form = invoiceToForm(invoice)
      return { ...form, lines: withEmptyLine(form.lines, firstType()) }
    }
    if (copyOf) {
      const form = copyInvoice(invoiceToForm(copyOf), date)
      return { ...form, lines: withEmptyLine(form.lines, firstType()) }
    }
    if (forOrder) {
      const form = invoiceFromOrder(orderToForm(forOrder), forOrder, date)
      return { ...form, title: loadedChoices.settings?.title || '', terms: form.terms || loadedChoices.settings?.terms || '', bank_ledger_id: form.bank_ledger_id ?? loadedChoices.settings?.bank_ledger_id ?? null, lines: withEmptyLine(form.lines, firstType()) }
    }
    if (forQuote) {
      const form = invoiceFromQuote(quoteToForm(forQuote), forQuote, date)
      return { ...form, title: loadedChoices.settings?.title || '', terms: form.terms || loadedChoices.settings?.terms || '', bank_ledger_id: form.bank_ledger_id ?? loadedChoices.settings?.bank_ledger_id ?? null, lines: withEmptyLine(form.lines, firstType()) }
    }
    const form = newInvoice(date, loadedChoices.settings)
    const wanted = location.state?.newFor
    const row = wanted && loadedParties.find((item) => item.id === wanted)
    return row ? fill(form, row) : form
  })
  const [form, setForm] = useState(before)
  const [files, setFiles] = useState([])
  const [removedFiles, setRemovedFiles] = useState([])
  const [requestId] = useState(() => crypto.randomUUID())
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(fileErrors ? `The invoice was saved, but these files were not: ${fileErrors}.` : '')
  const [notice, setNotice] = useState(startNotice || '')
  // 'party', 'billing', 'shipping', 'settings', { ledger }, { confirm: () => {} }.
  const [open, setOpen] = useState(null)
  const [groups, setGroups] = useState(null)
  const [balance, setBalance] = useState(null)
  const opened = useRef(false)

  const number = useOrderNumber({ document: INVOICE.key, order: invoice, form })
  const cancelled = Boolean(invoice?.cancelled_at)
  const inLockedBooks = Boolean(invoice && locked && invoice.invoice_date <= locked)
  const mayEdit = can(invoice ? 'invoices.edit' : 'invoices.create')
  const readOnly = !mayEdit || cancelled || inLockedBooks
  const amend = (change) => setForm((current) => amendOrder(current, change(current)))
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const totals = useMemo(() => formTotals(form), [form])
  // What receipts other than those of this form settle.
  const settledElsewhere = invoice ? Math.round((Number(invoice.settled) - (invoice.payments || []).reduce((sum, row) => sum + Number(row.amount), 0)) * 100) / 100 : 0
  const problems = invoiceProblems(form, number.problem(), { settledElsewhere, locked })
  const shown = tried ? problems : {}
  const paymentsChanged = JSON.stringify(form.payments) !== JSON.stringify(before.payments)
  const dirty = !readOnly && (JSON.stringify(form) !== JSON.stringify(before) || files.length > 0 || removedFiles.length > 0)
  const mayRecord = can('payments.record')
  const mayChangePayments = can('payments.edit')

  useEffect(() => {
    function back() {
      if (!opened.current || document.visibilityState !== 'visible') return
      opened.current = false
      Promise.all([fetchCatalogue(), fetchInvoiceClients()]).then(([fresh, rows]) => { setCatalogue((old) => ({ ...old, ...fresh })); setParties(rows) }).catch(() => {})
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  const partyId = form.client_id
  const seesBalances = can('ledgers.balances')
  useEffect(() => {
    let cancelledFetch = false
    const ask = partyId && seesBalances ? fetchPartyBalance(INVOICE, partyId).catch(() => null) : Promise.resolve(null)
    ask.then((found) => { if (!cancelledFetch) setBalance(found) })
    return () => { cancelledFetch = true }
  }, [partyId, seesBalances])

  const partyRow = parties.find((row) => row.id === partyId)
  const addresses = partyAddresses(partyRow, INVOICE)
  const partyOptions = useMemo(() => {
    const rows = parties.filter((row) => row.status !== 0 || row.id === partyId).map((row) => ({ value: row.id, label: row.company_name }))
    return partyId && !rows.some((row) => row.value === partyId) ? [{ value: partyId, label: form.company }, ...rows] : rows
  }, [parties, partyId, form.company])
  const orderOptions = useMemo(() => orders.filter((row) => (!row.cancelled_at && (!partyId || row.client_id === partyId)) || row.id === form.sales_order_id)
    .map((row) => ({ value: row.id, label: [row.order_number, row.company].filter(Boolean).join(', ') || `Sales order ${row.id}` })), [orders, partyId, form.sales_order_id])
  // The bank and cash ledgers money can come into.
  const moneyChoices = choices.ledgers.filter((row) => ['bank', 'cash'].includes(row.root) && (row.active || form.payments.some((payment) => payment.ledger_id === row.id)))
  const firstMoney = moneyChoices.find((row) => row.root === 'bank')?.id ?? moneyChoices[0]?.id ?? null

  function choose(id) {
    const row = parties.find((item) => item.id === id)
    if (row) setForm((current) => fill(current, row))
  }
  async function chooseOrder(id) {
    if (!id) { put({ sales_order_id: null, lines: form.lines.map((line) => ({ ...line, so_item_id: null })) }); return }
    try {
      const row = await fetchOrder(SALES, id)
      const from = invoiceFromOrder(orderToForm(row), row, form.order_date)
      // Its client and lines; the rest of the form stays as it is. An older order may not hold
      // the client's GSTIN or address: those then come from the client, as when it is chosen.
      const client = parties.find((item) => item.id === from.client_id)
      setForm((current) => {
        const base = !current.client_id && client ? fill(current, client) : current
        const mine = (value, fallback) => (value && (typeof value !== 'object' || Object.values(value).some(Boolean)) ? value : fallback)
        return amendOrder(base, {
          sales_order_id: id, lines: withEmptyLine(from.lines, firstType()), layout: from.layout, price_with_tax: from.price_with_tax, charges: from.charges, adjustments: from.adjustments,
          ...(current.client_id || !from.client_id ? {} : {
            client_id: from.client_id, company: from.company, party_gstin: mine(from.party_gstin, base.party_gstin), party_pan: mine(from.party_pan, base.party_pan),
            billing: mine(from.billing, base.billing), shipping: mine(from.shipping, base.shipping), order_client_fullname: mine(from.order_client_fullname, base.order_client_fullname),
            place_of_supply: mine(from.place_of_supply, base.place_of_supply), gst_type: from.party_gstin || from.billing?.state ? from.gst_type : base.gst_type,
          }),
        })
      })
    } catch (problem) {
      setError(errorText(problem))
    }
  }
  async function addLedger(onSaved, roots = ['income', 'expense']) {
    try {
      setOpen({ ledger: onSaved, roots, groups: groups || await fetchGroups().then((rows) => { setGroups(rows); return rows }) })
    } catch (problem) {
      setError(errorText(problem))
    }
  }
  const putPayment = (key, changes) => setForm((current) => ({ ...current, payments: current.payments.map((row) => (row.key === key ? { ...row, ...changes } : row)) }))

  function save(again, print = false) {
    setTried(true)
    setError('')
    if (Object.keys(problems).length) {
      setTimeout(() => document.querySelector('.crm-sheet [aria-invalid="true"], .crm-sheet .has-error button')?.focus(), 0)
      return
    }
    // HisabKitab's warning for a changed invoice total.
    if (invoice && Math.abs(Number(invoice.total) - totals.total) >= 0.005) {
      setOpen({ confirm: () => send(again, print) })
      return
    }
    send(again, print)
  }
  async function send(again, print) {
    setOpen(null)
    setBusy(true)
    const sent = formToInvoice(form, { number: number.columns(), requestId: invoice ? null : requestId, updatedAt: invoice?.updated_at, payments: !invoice || paymentsChanged })
    try {
      const saved = await saveInvoice(invoice?.id ?? null, sent)
      if (saved.repeated && Math.abs(Number(saved.total) - totals.total) >= 0.005) {
        setError(`An earlier try was already saved as invoice ${saved.invoice_number}. What you changed since is not in it. Open it from the list to change it.`)
        setBusy(false)
        return
      }
      const failed = await saveInvoiceFiles(saved.id, files, removedFiles)
      const done = `Invoice ${saved.invoice_number} saved`
      if (failed.length) {
        navigate(`${INVOICE.path}/${saved.id}`, { replace: !invoice, state: { notice: done, fileErrors: failed.map((item) => `${item.name} (${errorText(item.error)})`).join(', ') } })
        if (invoice) onReload()
        return
      }
      if (print) navigate(`${INVOICE.path}/${saved.id}/print`, { state: { notice: done } })
      else if (again) onAgain(done, form.order_date)
      else navigate(INVOICE.path, { state: { notice: done } })
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }

  const text = (name, length) => ({ id: `invoice-${name}`, className: 'crm-input', value: form[name], maxLength: length, autoComplete: 'off', 'aria-invalid': Boolean(shown[name]), onChange: (event) => put({ [name]: event.target.value }) })
  const label = (name, words, required) => ({ label: words, htmlFor: `invoice-${name}`, required, hint: shown[name], hintTone: 'error' })
  const addressBox = (which, words, empty) => {
    const value = form[which]
    return (
      <div className="crm-field">
        <label id={`invoice-${which}-label`}>{words}</label>
        <div className="crm-address-box" aria-labelledby={`invoice-${which}-label`}>
          <span className={value ? '' : 'is-empty'}>{value ? addressLine(value) : empty}</span>
          {!readOnly && <button type="button" className="crm-icon-btn" onClick={() => setOpen(which)} aria-label={`Change the ${words.toLowerCase()}`} title="Change"><Icon name="edit" size={15} /></button>}
        </div>
      </div>
    )
  }
  const arrow = (to, icon, words) => (to
    ? <Link className="crm-icon-btn crm-icon-btn--outline" to={`${INVOICE.path}/${to}`} aria-label={words} title={words}><Icon name={icon} size={16} /></Link>
    : <span className="crm-icon-btn crm-icon-btn--outline" aria-disabled="true" title={words}><Icon name={icon} size={16} /></span>)
  const banks = choices.banks || []
  const savedFiles = (invoice?.files || []).filter((row) => !removedFiles.includes(row))
  const state = invoice ? paymentState(invoice) : null
  const paid = paidOnForm(form)
  const due = Math.max(0, Math.round((totals.total - paid - settledElsewhere) * 100) / 100)

  return (
    <>
      <FormPage
        title={invoice ? `Invoice ${invoice.invoice_number}` : 'New invoice'}
        subtitle={invoice ? form.company : null}
        onBack={() => navigate(INVOICE.path)} onSave={save} canRepeat={!invoice} readOnly={readOnly} dirty={dirty} busy={busy} error={error}
        problems={Object.keys(shown).length}
        headerActions={<>
          {state && <StatusPill tone={PAYMENT_TONES[state]}>{paymentLabel(state)}</StatusPill>}
          <span className="crm-flip">{arrow(neighbours.previous, 'chevron', 'Previous invoice')}</span>
          {arrow(neighbours.next, 'chevron', 'Next invoice')}
          {invoice && <Link className="crm-btn crm-btn--secondary" to={`${INVOICE.path}/${invoice.id}/print`}><Icon name="file" size={16} /> PDF</Link>}
          {can('settings.manage') && choices.settings && (
            <button type="button" className="crm-icon-btn crm-icon-btn--outline" onClick={() => setOpen('settings')} aria-label="Settings of invoices" title="Settings"><Icon name="sliders" size={16} /></button>
          )}
        </>}
        barActions={!readOnly && <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={() => save(false, true)}>Save and print</button>}
      >
        {cancelled && (
          <div className="crm-note" role="status">
            <Icon name="shield" size={17} />
            <div>This invoice was cancelled on {formatDisplayDate(invoice.cancelled_at)}{invoice.cancel_reason ? `: ${invoice.cancel_reason}` : ''}. It keeps its number, is out of the books and cannot be changed.</div>
          </div>
        )}
        {inLockedBooks && !cancelled && (
          <div className="crm-note" role="status"><Icon name="shield" size={17} /><div>The books are locked until {formatDisplayDate(locked)}, so this invoice cannot be changed.</div></div>
        )}
        {invoice && invoice.changes > 0 && !cancelled && (
          <p className="crm-hint">Changed {invoice.changes === 1 ? 'once' : `${invoice.changes} times`} since it was first saved. Every earlier version is kept.</p>
        )}
        {copyOf && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>A copy of invoice {copyOf.invoice_number}. It gets a number of its own when you save it.</div></div>}
        {forQuote && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>For {QUOTE.one} {forQuote.quote_number}: its client, charges and what is left to bill of each line. Check them before you save.</div></div>}
        {invoice?.quote_id && <p className="crm-hint">Made from a quote. {can('quotes.view') && <Link to={`${QUOTE.path}/${invoice.quote_id}`}>Open the quote</Link>}</p>}
        {forOrder && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>For sales order {forOrder.order_number || forOrder.id}: its client, lines and charges. Check them before you save.</div></div>}

        <FormCard>
          <div className="crm-grid crm-grid--4">
            <Field {...label('title', 'Title')}><input {...text('title', TITLE_MAX)} placeholder={choices.settings?.title || 'Tax Invoice'} /></Field>
            <OrderNumber number={number} document={INVOICE.key} label="Invoice number" id="invoice-number" form={form} problem={shown.order_number} onType={(value) => put({ order_number: value })} />
            <Field {...label('order_date', 'Invoice date', true)}><input type="date" {...text('order_date')} /></Field>
            <SearchableSelect label="For sales order" value={form.sales_order_id} options={orderOptions} onChange={chooseOrder} placeholder="Not for a sales order" searchPlaceholder="Search sales orders" disabled={readOnly} />
          </div>
        </FormCard>

        <FormCard title="Client">
          <div className="crm-grid crm-grid--4">
            <Field className="crm-span-2" hint={shown.party || (balance === null ? null : `Current balance: ${balanceText(balance)}`)} hintTone={shown.party ? 'error' : undefined}>
              <div className="crm-with-add">
                <SearchableSelect label="Client" required value={partyId} options={partyOptions} onChange={choose} placeholder="Choose a client" searchPlaceholder="Search clients" hasError={Boolean(shown.party)} />
                {partyRow && can('clients.edit') && (
                  <a className="crm-btn crm-btn--secondary" href={`/clients/${partyRow.id}`} target="_blank" rel="noreferrer" onClick={() => { opened.current = true }} aria-label="Open this client in a new tab" title="Open this client in a new tab"><Icon name="edit" size={16} /></a>
                )}
                {!readOnly && can('clients.create') && (
                  <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen('party')} aria-label="Add a client" title="Add a client"><Icon name="plus" size={16} /></button>
                )}
              </div>
            </Field>
            <Field {...label('party_gstin', 'GSTIN')}><input {...text('party_gstin', 15)} className="crm-input crm-mono-input" onChange={(event) => { const gstin = event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, ''); put({ party_gstin: gstin, ...(panOf(gstin) ? { party_pan: panOf(gstin) } : {}) }) }} /></Field>
            <Field {...label('party_pan', 'PAN')}><input {...text('party_pan', 10)} className="crm-input crm-mono-input" onChange={(event) => put({ party_pan: event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') })} /></Field>
            <div className="crm-span-2">{addressBox('billing', 'Bill to', 'No address yet')}</div>
            <div className="crm-span-2">{addressBox('shipping', 'Deliver to', 'Same as the billing address')}</div>
            <Field {...label('order_client_fullname', 'Contact person')}><input {...text('order_client_fullname', 150)} /></Field>
            <Field {...label('place_of_supply', 'Place of supply')}><input {...text('place_of_supply', 60)} /></Field>
            <Field {...label('po_number', 'PO number')}><input {...text('po_number', 60)} /></Field>
            <Field {...label('po_date', 'PO date')}><input type="date" {...text('po_date')} /></Field>
          </div>
        </FormCard>

        <OrderLines kind={INVOICE} form={form} amend={amend} totals={totals} shown={shown} catalogue={catalogue} salesLines={[]} readOnly={readOnly}
          onAddLedger={addLedger} onOpened={() => { opened.current = true }} onItemAdded={(item) => setCatalogue((old) => ({ ...old, items: [...old.items, item] }))} />

        <div className="crm-order-end">
          <div>
            <FormCard title="Notes">
              <Field {...label('terms', 'Terms and conditions')}><textarea {...text('terms', TERMS_MAX)} className="crm-input crm-textarea" rows={6} /></Field>
              <Field {...label('bank_ledger_id', 'Bank account on the PDF')} hint={banks.length ? null : 'Add a bank account on the Ledgers page to print it here.'}>
                <select id="invoice-bank_ledger_id" className="crm-select" value={form.bank_ledger_id ?? ''} onChange={(event) => put({ bank_ledger_id: event.target.value ? Number(event.target.value) : null })}>
                  <option value="">None</option>
                  {form.bank_ledger_id && !banks.some((bank) => bank.id === form.bank_ledger_id) && <option value={form.bank_ledger_id}>As saved</option>}
                  {banks.filter((bank) => bank.active || bank.id === form.bank_ledger_id).map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
                </select>
              </Field>
              <div className="crm-field">
                <label>Documents</label>
                <DocumentsField kind={INVOICE} {...INVOICE_FILES} saved={savedFiles} files={files}
                  onAdd={(chosen) => setFiles((old) => [...old, ...chosen.map((file) => ({ key: crypto.randomUUID(), file }))])}
                  onRemoveFile={(key) => setFiles((old) => old.filter((item) => item.key !== key))}
                  onRemoveSaved={(row) => setRemovedFiles((old) => [...old, row])}
                  onOpen={async (row) => { try { window.open(await documentLink(row), '_blank', 'noopener') } catch (problem) { setError(errorText(problem)) } }} />
              </div>
            </FormCard>

            <FormCard title="Payment received">
              {form.payments.map((row, index) => {
                const at = `payment ${index + 1}`
                const wrong = (name) => shown[`payment:${row.key}:${name}`]
                const saved = Boolean(row.id)
                const frozen = readOnly || (saved ? !mayChangePayments : !mayRecord)
                return (
                  <div className="crm-payment" key={row.key} role="group" aria-label={capital(at)}>
                    <Field label="Received in" htmlFor={`invoice-pay-${row.key}-ledger`} hint={wrong('ledger_id')} hintTone="error">
                      <select id={`invoice-pay-${row.key}-ledger`} className="crm-select" value={row.ledger_id ?? ''} disabled={frozen} aria-invalid={Boolean(wrong('ledger_id'))} onChange={(event) => putPayment(row.key, { ledger_id: event.target.value ? Number(event.target.value) : null })}>
                        <option value="" disabled>Choose</option>
                        {moneyChoices.map((ledger) => <option key={ledger.id} value={ledger.id}>{ledger.name}</option>)}
                      </select>
                    </Field>
                    <Field label="Date" htmlFor={`invoice-pay-${row.key}-date`} hint={wrong('voucher_date')} hintTone="error">
                      <input type="date" id={`invoice-pay-${row.key}-date`} className="crm-input" value={row.voucher_date} disabled={frozen} aria-invalid={Boolean(wrong('voucher_date'))} onChange={(event) => putPayment(row.key, { voucher_date: event.target.value })} />
                    </Field>
                    <Field label="Amount" htmlFor={`invoice-pay-${row.key}-amount`} hint={wrong('amount')} hintTone="error">
                      <input id={`invoice-pay-${row.key}-amount`} className="crm-input" inputMode="decimal" maxLength={16} autoComplete="off" value={row.amount} disabled={frozen} aria-invalid={Boolean(wrong('amount'))} onChange={(event) => putPayment(row.key, { amount: event.target.value })} />
                    </Field>
                    <Field label="Mode" htmlFor={`invoice-pay-${row.key}-mode`}>
                      <select id={`invoice-pay-${row.key}-mode`} className="crm-select" value={row.payment_mode} disabled={frozen} onChange={(event) => putPayment(row.key, { payment_mode: event.target.value })}>
                        <option value="">Not set</option>
                        {[...PAYMENT_MODES, ...(row.payment_mode && !PAYMENT_MODES.includes(row.payment_mode) ? [row.payment_mode] : [])].map((mode) => <option key={mode}>{mode}</option>)}
                      </select>
                    </Field>
                    <Field label="Reference" htmlFor={`invoice-pay-${row.key}-ref`}>
                      <input id={`invoice-pay-${row.key}-ref`} className="crm-input" maxLength={60} autoComplete="off" value={row.reference_number} disabled={frozen} onChange={(event) => putPayment(row.key, { reference_number: event.target.value })} />
                    </Field>
                    {!frozen && (saved ? can('payments.delete') : true) && (
                      <button type="button" className="crm-icon-btn" onClick={() => setForm((current) => ({ ...current, payments: current.payments.filter((other) => other.key !== row.key) }))} aria-label={`Remove ${at}`} title="Remove"><Icon name="trash" size={16} /></button>
                    )}
                  </div>
                )
              })}
              {!readOnly && mayRecord && form.payments.length < MAX_PAYMENTS && (
                <p className="crm-sum-sub">
                  <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" disabled={!moneyChoices.length}
                    onClick={() => setForm((current) => ({ ...current, payments: [...current.payments, { ...blankPayment(current.order_date || today(), firstMoney), amount: current.payments.length ? '' : String(Math.max(0, Math.round((totals.total - settledElsewhere) * 100) / 100)) }] }))}>
                    <Icon name="plus" size={15} /> Add a payment
                  </button>
                  {!moneyChoices.length && ' Add a bank or cash ledger first.'}
                </p>
              )}
              {!form.payments.length && !settledElsewhere && <p className="crm-sum-sub">Money received with the invoice becomes a receipt. Later payments go on the Receipts page.</p>}
              <div className="crm-sum-list">
                {settledElsewhere > 0 && <div><span>Settled by other receipts</span><strong>{formatRupees(settledElsewhere)}</strong></div>}
                <div><span>Received here</span><strong>{formatRupees(paid)}</strong></div>
                <div className="is-grand"><span>Due</span><strong>{formatRupees(invoice?.cancelled_at ? dueOf(invoice) : due)}</strong></div>
                {shown.payments && <span className="crm-hint is-error" role="alert">{shown.payments}</span>}
              </div>
            </FormCard>
          </div>
          <OrderTotals form={form} amend={amend} totals={totals} shown={shown} ledgers={catalogue.ledgers} readOnly={readOnly} onAddLedger={addLedger} assessable />
        </div>
      </FormPage>

      {open === 'party' && createPortal(
        <QuickParty party="client" onClose={() => setOpen(null)} onSaved={(row) => {
          setOpen(null)
          fetchInvoiceClients().then((rows) => {
            setParties(rows)
            const fresh = rows.find((item) => item.id === row.id)
            if (fresh) setForm((current) => fill(current, fresh))
          }).catch((problem) => setError(errorText(problem)))
        }} />, document.body)}
      {(open === 'billing' || open === 'shipping') && createPortal(
        <AddressDialog title={open === 'billing' ? 'Bill to' : 'Deliver to'} address={form[open] || (open === 'shipping' ? form.billing : null)} saved={addresses}
          same={open === 'shipping' ? 'Same as billing' : null} onClose={() => setOpen(null)}
          onApply={(address, from) => {
            const which = open
            setOpen(null)
            setForm((current) => {
              const next = { ...current, [which]: address }
              if (which !== 'billing') return next
              const gstin = from?.gstin || current.party_gstin
              return { ...next, party_gstin: gstin, party_pan: panOf(gstin) || current.party_pan, place_of_supply: address?.state || current.place_of_supply, gst_type: gstTypeFor(company, { gstin, address: addressOf(address) }) || current.gst_type }
            })
          }} />, document.body)}
      {open?.ledger && createPortal(
        <QuickLedger groups={open.groups} roots={open.roots} onClose={() => setOpen(null)} onSaved={(saved) => {
          const nature = open.groups.find((group) => group.id === saved.group_id)?.nature
          const ledger = { id: saved.id, name: saved.name, nature, active: saved.active }
          setCatalogue((old) => ({ ...old, ledgers: [...old.ledgers, ledger] }))
          open.ledger(ledger)
          setOpen(null)
        }} />, document.body)}
      {open === 'settings' && createPortal(
        <OrderSettings kind={INVOICE} settings={choices.settings} banks={banks} onClose={() => setOpen(null)}
          onSaved={(settings) => { setChoices((old) => ({ ...old, settings })); setOpen(null); setNotice('Settings saved. New invoices start with them.') }} />, document.body)}
      {open?.confirm && createPortal(
        <ConfirmDialog title="Change the invoice total?" confirmLabel="Save" cancelLabel="Keep editing" onConfirm={open.confirm} onClose={() => setOpen(null)}>
          <p>The total changes from {formatRupees(invoice.total)} to {formatRupees(totals.total)}. The books change with it, and the earlier version is kept.</p>
        </ConfirmDialog>, document.body)}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}
