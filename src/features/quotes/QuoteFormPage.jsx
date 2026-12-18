import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { ConfirmDialog, Field, StatusPill, Toast } from '../../components/crm/CrmUi'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import { DocumentsField } from '../../components/crm/PartyFields'
import { useAccess } from '../../lib/access'
import { formatCount, formatDisplayDate, formatRupees } from '../../lib/format'
import { SO_ITEM_TYPE_OPTIONS } from '../../lib/gst'
import { INVOICE, panOf } from '../../lib/invoiceRecord'
import { balanceText } from '../../lib/ledgerRecord'
import { addressOf, amendOrder, formTotals, gstTypeFor, partyAddresses, pickParty, SALES, TERMS_MAX, TITLE_MAX, VALID_UNITS, withEmptyLine } from '../../lib/orderRecord'
import { addressLine } from '../../lib/partyRecord'
import {
  copyQuote, formToQuote, newQuote, QUOTE, QUOTE_TITLES, QUOTE_TONES, quoteProblems, quoteQuantities, quoteState, quoteStateLabel, quoteToForm,
} from '../../lib/quoteRecord'
import { listValues, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import QuickLedger from '../ledgers/QuickLedger'
import { fetchGroups } from '../ledgers/ledgerApi'
import { fetchInvoiceClients } from '../invoices/invoiceApi'
import OrderNumber from '../numbering/OrderNumber'
import { useOrderNumber } from '../numbering/useOrderNumber'
import AddressDialog from '../orders/AddressDialog'
import OrderLines from '../orders/OrderLines'
import OrderSettings from '../orders/OrderSettings'
import OrderTotals from '../orders/OrderTotals'
import QuickParty from '../orders/QuickParty'
import { fetchCatalogue, fetchPartyBalance } from '../orders/orderApi'
import { errorText } from '../parties/partyApi'
import { documentLink } from '../parties/partyDocuments'
import { fetchQuote, fetchQuoteChoices, fetchQuoteNeighbours, QUOTE_FILES, saveQuote, saveQuoteFiles, setQuoteState } from './quoteApi'

const firstType = () => listValues('item_type', SO_ITEM_TYPE_OPTIONS)[0]

/**
 * Adding (/quotes/new) or opening (/quotes/:id) an estimate or quote. A new one can start as
 * a copy (state.copyId) or for a client (state.newFor).
 */
export default function QuoteFormPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [round, setRound] = useState({ count: 0, notice: location.state?.notice || '', date: null })
  const copyId = id ? null : location.state?.copyId

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    Promise.all([
      id ? fetchQuote(id) : copyId ? fetchQuote(copyId) : null,
      fetchQuoteChoices(), fetchCatalogue(), fetchInvoiceClients(), fetchQuoteNeighbours(id ? Number(id) : null).catch(() => ({})),
    ])
      .then(([quote, choices, catalogue, parties, neighbours]) => { if (!cancelled) setLoaded({ quote, choices, catalogue, parties, neighbours }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [id, copyId, attempt])

  const title = id ? 'Quote' : 'New quote'
  if (!loaded) return <FormLoading title={title} error={error} onRetry={() => setAttempt(attempt + 1)} onBack={() => navigate(QUOTE.path)} />
  const copied = !id && loaded.quote
  return (
    <Form key={`${id || 'new'}-${round.count}`} {...loaded} quote={copied ? null : loaded.quote} copyOf={copied ? loaded.quote : null}
      startDate={round.date} startNotice={round.notice} fileErrors={location.state?.fileErrors}
      onAgain={(notice, date) => setRound((old) => ({ count: old.count + 1, notice, date }))} onReload={() => setAttempt(attempt + 1)} />
  )
}

function Form({ quote, copyOf, choices: loadedChoices, catalogue: loadedCatalogue, parties: loadedParties, neighbours, startDate, startNotice, fileErrors, onAgain, onReload }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const [choices, setChoices] = useState(loadedChoices)
  const [catalogue, setCatalogue] = useState({ ...loadedCatalogue, ledgers: loadedChoices.ledgers })
  const [parties, setParties] = useState(loadedParties)
  const { company } = choices

  const fill = (form, row) => {
    const next = pickParty(form, row, QUOTE, company)
    return { ...next, party_pan: panOf(next.party_gstin) || row.pan_number || '', place_of_supply: next.billing?.state || '' }
  }
  const [before] = useState(() => {
    const date = startDate || today()
    if (quote) {
      const form = quoteToForm(quote)
      return { ...form, lines: withEmptyLine(form.lines, firstType()) }
    }
    if (copyOf) {
      const form = copyQuote(quoteToForm(copyOf), date)
      return { ...form, lines: withEmptyLine(form.lines, firstType()) }
    }
    const form = newQuote(date, loadedChoices.settings)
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
  const [error, setError] = useState(fileErrors ? `The quote was saved, but these files were not: ${fileErrors}.` : '')
  const [notice, setNotice] = useState(startNotice || '')
  // 'party', 'billing', 'shipping', 'settings', 'reopen', { ledger }.
  const [open, setOpen] = useState(null)
  const [groups, setGroups] = useState(null)
  const [balance, setBalance] = useState(null)
  const opened = useRef(false)

  const number = useOrderNumber({ document: QUOTE.key, order: quote, form })
  const cancelled = Boolean(quote?.cancelled_at)
  const closed = Boolean(quote?.closed_at)
  const mayEdit = can(quote ? 'quotes.edit' : 'quotes.create')
  const readOnly = !mayEdit || cancelled || closed
  const amend = (change) => setForm((current) => amendOrder(current, change(current)))
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const totals = useMemo(() => formTotals(form), [form])
  const problems = quoteProblems(form, number.problem())
  const shown = tried ? problems : {}
  const dirty = !readOnly && (JSON.stringify(form) !== JSON.stringify(before) || files.length > 0 || removedFiles.length > 0)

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
    let stale = false
    const ask = partyId && seesBalances ? fetchPartyBalance(QUOTE, partyId).catch(() => null) : Promise.resolve(null)
    ask.then((found) => { if (!stale) setBalance(found) })
    return () => { stale = true }
  }, [partyId, seesBalances])

  const partyRow = parties.find((row) => row.id === partyId)
  const addresses = partyAddresses(partyRow, QUOTE)
  const partyOptions = useMemo(() => {
    const rows = parties.filter((row) => row.status !== 0 || row.id === partyId).map((row) => ({ value: row.id, label: row.company_name }))
    return partyId && !rows.some((row) => row.value === partyId) ? [{ value: partyId, label: form.company }, ...rows] : rows
  }, [parties, partyId, form.company])
  // Its client stays once invoices were made from it.
  const clientFixed = Boolean(quote?.invoiced)

  function choose(id) {
    const row = parties.find((item) => item.id === id)
    if (row) setForm((current) => fill(current, row))
  }
  async function addLedger(onSaved, roots = ['income', 'expense']) {
    try {
      setOpen({ ledger: onSaved, roots, groups: groups || await fetchGroups().then((rows) => { setGroups(rows); return rows }) })
    } catch (problem) {
      setError(errorText(problem))
    }
  }

  async function save(again, print = false) {
    setTried(true)
    setError('')
    if (Object.keys(problems).length) {
      setTimeout(() => document.querySelector('.crm-sheet [aria-invalid="true"], .crm-sheet .has-error button')?.focus(), 0)
      return
    }
    setBusy(true)
    const sent = formToQuote(form, { number: number.columns(), requestId: quote ? null : requestId, updatedAt: quote?.updated_at })
    try {
      const saved = await saveQuote(quote?.id ?? null, sent)
      if (saved.repeated && Math.abs(Number(saved.total) - totals.total) >= 0.005) {
        setError(`An earlier try was already saved as quote ${saved.quote_number}. What you changed since is not in it. Open it from the list to change it.`)
        setBusy(false)
        return
      }
      const failed = await saveQuoteFiles(saved.id, files, removedFiles)
      const done = `Quote ${saved.quote_number} saved`
      if (failed.length) {
        navigate(`${QUOTE.path}/${saved.id}`, { replace: !quote, state: { notice: done, fileErrors: failed.map((item) => `${item.name} (${errorText(item.error)})`).join(', ') } })
        if (quote) onReload()
        return
      }
      if (print) navigate(`${QUOTE.path}/${saved.id}/print`, { state: { notice: done } })
      else if (again) onAgain(done, form.order_date)
      else navigate(QUOTE.path, { state: { notice: done } })
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }
  async function reopen() {
    setOpen(null)
    try {
      const answer = await setQuoteState([quote.id], 'reopen')
      if (answer.kept.length) setError(answer.kept[0].reason)
      else { onReload(); setNotice(`Quote ${quote.quote_number} reopened`) }
    } catch (problem) {
      setError(errorText(problem))
    }
  }

  const text = (name, length) => ({ id: `quote-${name}`, className: 'crm-input', value: form[name], maxLength: length, autoComplete: 'off', 'aria-invalid': Boolean(shown[name]), onChange: (event) => put({ [name]: event.target.value }) })
  const label = (name, words, required) => ({ label: words, htmlFor: `quote-${name}`, required, hint: shown[name], hintTone: 'error' })
  const addressBox = (which, words, empty) => {
    const value = form[which]
    return (
      <div className="crm-field">
        <label id={`quote-${which}-label`}>{words}</label>
        <div className="crm-address-box" aria-labelledby={`quote-${which}-label`}>
          <span className={value ? '' : 'is-empty'}>{value ? addressLine(value) : empty}</span>
          {!readOnly && <button type="button" className="crm-icon-btn" onClick={() => setOpen(which)} aria-label={`Change the ${words.toLowerCase()}`} title="Change"><Icon name="edit" size={15} /></button>}
        </div>
      </div>
    )
  }
  const arrow = (to, icon, words) => (to
    ? <Link className="crm-icon-btn crm-icon-btn--outline" to={`${QUOTE.path}/${to}`} aria-label={words} title={words}><Icon name={icon} size={16} /></Link>
    : <span className="crm-icon-btn crm-icon-btn--outline" aria-disabled="true" title={words}><Icon name={icon} size={16} /></span>)
  const banks = choices.banks || []
  const savedFiles = (quote?.files || []).filter((row) => !removedFiles.includes(row))
  const progress = quote && {
    quantity: quote.lines.reduce((sum, line) => sum + (Number(line.quantity) || 1), 0),
    billed: quote.lines.reduce((sum, line) => sum + Math.min(Number(line.quantity) || 1, Number(line.billed) || 0), 0),
    invoices: (quote.invoices || []).filter((row) => !row.cancelled_at).length || (quote.invoiced ? 1 : 0),
  }
  const state = quote ? quoteState(quote, progress, today()) : null
  const amounts = progress ? quoteQuantities(progress) : null
  const mayInvoice = quote && !cancelled && !closed && can('invoices.create') && amounts.pending > 0

  return (
    <>
      <FormPage
        title={quote ? `Quote ${quote.quote_number}` : 'New quote'}
        subtitle={quote ? form.company : null}
        onBack={() => navigate(QUOTE.path)} onSave={save} canRepeat={!quote} readOnly={readOnly} dirty={dirty} busy={busy} error={error}
        problems={Object.keys(shown).length}
        headerActions={<>
          {state && <StatusPill tone={QUOTE_TONES[state]}>{quoteStateLabel(state)}</StatusPill>}
          <span className="crm-flip">{arrow(neighbours.previous, 'chevron', 'Previous quote')}</span>
          {arrow(neighbours.next, 'chevron', 'Next quote')}
          {quote && <Link className="crm-btn crm-btn--secondary" to={`${QUOTE.path}/${quote.id}/print`}><Icon name="file" size={16} /> PDF</Link>}
          {can('settings.manage') && choices.settings && (
            <button type="button" className="crm-icon-btn crm-icon-btn--outline" onClick={() => setOpen('settings')} aria-label="Settings of quotes" title="Settings"><Icon name="sliders" size={16} /></button>
          )}
        </>}
        barActions={!readOnly && <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={() => save(false, true)}>Save and print</button>}
      >
        {cancelled && <div className="crm-note" role="status"><Icon name="shield" size={17} /><div>This quote was cancelled on {formatDisplayDate(quote.cancelled_at)}. It stays to be looked up and can only be deleted.</div></div>}
        {closed && (
          <div className="crm-note" role="status">
            <Icon name="shield" size={17} />
            <div>
              This quote was closed on {formatDisplayDate(quote.closed_at)}, so it cannot be changed or invoiced.
              {can('quotes.edit') && <> <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => setOpen('reopen')}>Reopen it</button></>}
            </div>
          </div>
        )}
        {copyOf && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>A copy of quote {copyOf.quote_number}. It gets a number of its own when you save it.</div></div>}

        {quote && !cancelled && (
          <FormCard title="Invoiced">
            <div className="crm-sum-list">
              <div><span>Quantity</span><strong>{formatCount(amounts.quantity)}</strong></div>
              <div><span>Billed</span><strong>{formatCount(amounts.billed)}</strong></div>
              <div className="is-grand"><span>Pending</span><strong>{formatCount(amounts.pending)}</strong></div>
            </div>
            {(quote.invoices || []).length > 0 && (
              <p className="crm-sum-sub">
                Invoices: {quote.invoices.map((row, index) => (
                  <span key={row.id}>{index ? ', ' : ''}<Link to={`${INVOICE.path}/${row.id}`}>{row.invoice_number}</Link>{row.cancelled_at ? ' (cancelled)' : ` (${formatRupees(row.total)})`}</span>
                ))}
              </p>
            )}
            {(mayInvoice || (can('sales_orders.create') && !closed)) && (
              <p className="crm-sum-sub">
                {mayInvoice && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" disabled={dirty} onClick={() => navigate(`${INVOICE.path}/new`, { state: { fromQuote: quote.id } })}><Icon name="invoice" size={15} /> Make an invoice</button>}
                {' '}
                {can('sales_orders.create') && !closed && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" disabled={dirty} onClick={() => navigate(`${SALES.path}/new`, { state: { fromQuote: quote.id } })}><Icon name="plus" size={15} /> Make a sales order</button>}
                {dirty && ' Save your changes first.'}
              </p>
            )}
          </FormCard>
        )}

        <FormCard>
          <div className="crm-grid crm-grid--4">
            <Field {...label('title', 'Title')}>
              <input {...text('title', TITLE_MAX)} list="quote-titles" placeholder={choices.settings?.title || 'Quotation'} />
              <datalist id="quote-titles">{QUOTE_TITLES.map((item) => <option key={item} value={item} />)}</datalist>
            </Field>
            <OrderNumber number={number} document={QUOTE.key} label="Quote number" id="quote-number" form={form} problem={shown.order_number} onType={(value) => put({ order_number: value })} />
            <Field {...label('order_date', 'Date', true)}><input type="date" {...text('order_date')} /></Field>
            <Field {...label('valid_for', 'Valid for')}>
              <div className="crm-affix-edit">
                <input {...text('valid_for', 3)} inputMode="numeric" placeholder="Not set" />
                <select id="quote-valid_unit" className="crm-select" aria-label="Days or months" value={form.valid_unit} onChange={(event) => put({ valid_unit: event.target.value })}>
                  {VALID_UNITS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
              </div>
            </Field>
          </div>
        </FormCard>

        <FormCard title="Client">
          <div className="crm-grid crm-grid--4">
            <Field className="crm-span-2" hint={shown.party || (clientFixed ? 'Invoices were made from this quote, so its client stays.' : balance === null ? null : `Current balance: ${balanceText(balance)}`)} hintTone={shown.party ? 'error' : undefined}>
              <div className="crm-with-add">
                <SearchableSelect label="Client" required value={partyId} options={partyOptions} onChange={choose} placeholder="Choose a client" searchPlaceholder="Search clients" hasError={Boolean(shown.party)} disabled={readOnly || clientFixed} />
                {partyRow && can('clients.edit') && (
                  <a className="crm-btn crm-btn--secondary" href={`/clients/${partyRow.id}`} target="_blank" rel="noreferrer" onClick={() => { opened.current = true }} aria-label="Open this client in a new tab" title="Open this client in a new tab"><Icon name="edit" size={16} /></a>
                )}
                {!readOnly && !clientFixed && can('clients.create') && (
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
          </div>
        </FormCard>

        <OrderLines kind={QUOTE} form={form} amend={amend} totals={totals} shown={shown} catalogue={catalogue} salesLines={[]} readOnly={readOnly}
          onAddLedger={addLedger} onOpened={() => { opened.current = true }} onItemAdded={(item) => setCatalogue((old) => ({ ...old, items: [...old.items, item] }))} />

        <div className="crm-order-end">
          <div>
            <FormCard title="Notes">
              <Field {...label('terms', 'Terms and conditions')}><textarea {...text('terms', TERMS_MAX)} className="crm-input crm-textarea" rows={6} /></Field>
              <Field {...label('bank_ledger_id', 'Bank account on the PDF')} hint={banks.length ? null : 'Add a bank account on the Ledgers page to print it here.'}>
                <select id="quote-bank_ledger_id" className="crm-select" value={form.bank_ledger_id ?? ''} disabled={readOnly} onChange={(event) => put({ bank_ledger_id: event.target.value ? Number(event.target.value) : null })}>
                  <option value="">None</option>
                  {form.bank_ledger_id && !banks.some((bank) => bank.id === form.bank_ledger_id) && <option value={form.bank_ledger_id}>As saved</option>}
                  {banks.filter((bank) => bank.active || bank.id === form.bank_ledger_id).map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
                </select>
              </Field>
              <div className="crm-field">
                <label>Documents</label>
                <DocumentsField kind={QUOTE} {...QUOTE_FILES} saved={savedFiles} files={files}
                  onAdd={(chosen) => setFiles((old) => [...old, ...chosen.map((file) => ({ key: crypto.randomUUID(), file }))])}
                  onRemoveFile={(key) => setFiles((old) => old.filter((item) => item.key !== key))}
                  onRemoveSaved={(row) => setRemovedFiles((old) => [...old, row])}
                  onOpen={async (row) => { try { window.open(await documentLink(row), '_blank', 'noopener') } catch (problem) { setError(errorText(problem)) } }} />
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
        <OrderSettings kind={QUOTE} settings={choices.settings} banks={banks} onClose={() => setOpen(null)}
          onSaved={(settings) => { setChoices((old) => ({ ...old, settings })); setOpen(null); setNotice('Settings saved. New quotes start with them.') }} />, document.body)}
      {open === 'reopen' && createPortal(
        <ConfirmDialog title={`Reopen quote ${quote.quote_number}?`} confirmLabel="Reopen" onConfirm={reopen} onClose={() => setOpen(null)}>
          <p>It can then be changed and invoiced again.</p>
        </ConfirmDialog>, document.body)}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}
