import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, ConfirmDialog, Disclosure, Field, StatusPill, Toast } from '../../components/crm/CrmUi'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import { DocumentsField } from '../../components/crm/PartyFields'
import { useAccess } from '../../lib/access'
import { capital, formatDisplayDate, formatRupees } from '../../lib/format'
import { ORDER_STATUS_OPTIONS, ORDER_TYPE_OPTIONS, PURCHASE_STATUS_OPTIONS, SO_ITEM_TYPE_OPTIONS } from '../../lib/gst'
import { balanceText } from '../../lib/ledgerRecord'
import {
  addressOf, amendOrder, copyOrder, formTotals, formToOrder, gstTypeFor, isPurchase, marginOf, newOrder, orderProblems, orderState, orderToForm, partyAddresses, pickParty,
  stateLabel, STATE_TONES, TERMS_MAX, TITLE_MAX, VALID_UNITS, withEmptyLine,
} from '../../lib/orderRecord'
import { addressLine } from '../../lib/partyRecord'
import { listOptions, listValues, useSettings } from '../../lib/settings'
import { today } from '../../lib/voucherRecord'
import QuickLedger from '../ledgers/QuickLedger'
import { fetchGroups } from '../ledgers/ledgerApi'
import OrderNumber from '../numbering/OrderNumber'
import { useOrderNumber } from '../numbering/useOrderNumber'
import { errorText } from '../parties/partyApi'
import { orderFromQuote, quoteToForm } from '../../lib/quoteRecord'
import { fetchQuote } from '../quotes/quoteApi'
import { documentLink } from '../parties/partyDocuments'
import AddressDialog from './AddressDialog'
import OrderLines from './OrderLines'
import OrderSettings from './OrderSettings'
import OrderTotals from './OrderTotals'
import QuickParty from './QuickParty'
import {
  fetchCatalogue, fetchNeighbours, fetchOrder, fetchOrderChoices, fetchOrderParties, fetchPartyBalance, fetchSalesOrderNames, ORDER_FILES, saveOrder, saveOrderFiles, setOrderState,
} from './orderApi'
import { salesOrderLines } from '../../lib/salesOrderLines'
import { supabase } from '../../lib/supabase'

const firstOf = () => ({
  item_type: listValues('item_type', SO_ITEM_TYPE_OPTIONS)[0], order_type: listValues('order_type', ORDER_TYPE_OPTIONS)[0],
  order_status: listValues('order_status', ORDER_STATUS_OPTIONS)[0], purchase_status: listValues('purchase_status', PURCHASE_STATUS_OPTIONS)[0],
})

/**
 * Adding (/sales-orders/new) or opening (/sales-orders/:id) an order. A new one can start
 * as a copy (state.copyId), for a quote (state.fromQuote) or for a client or vendor
 * (state.newOrderFor, state.newPoVendor).
 */
export default function OrderFormPage({ kind }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // A new form after "Save and new".
  const [round, setRound] = useState({ count: 0, notice: location.state?.notice || '', date: null })
  const copyId = id ? null : location.state?.copyId
  const fromQuote = id || copyId || isPurchase(kind) ? null : location.state?.fromQuote

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    Promise.all([
      id ? fetchOrder(kind, id) : copyId ? fetchOrder(kind, copyId) : null, fetchOrderChoices(kind), fetchCatalogue(), fetchOrderParties(kind),
      isPurchase(kind) ? fetchSalesOrderNames().catch(() => []) : [], fetchNeighbours(kind, id ? Number(id) : null).catch(() => ({})),
      fromQuote ? fetchQuote(fromQuote) : null,
    ])
      .then(([order, choices, catalogue, parties, salesOrders, neighbours, quote]) => { if (!cancelled) setLoaded({ order, choices, catalogue, parties, salesOrders, neighbours, quote }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [kind, id, copyId, fromQuote, attempt])

  const title = id ? capital(kind.one) : `New ${kind.one}`
  if (!loaded) return <FormLoading title={title} error={error} onRetry={() => setAttempt(attempt + 1)} onBack={() => navigate(kind.path)} />
  const copied = !id && loaded.order
  return (
    <Form key={`${kind.key}-${id || 'new'}-${round.count}`} kind={kind} {...loaded} order={copied ? null : loaded.order} copyOf={copied ? loaded.order : null}
      startDate={round.date} startNotice={round.notice} fileErrors={location.state?.fileErrors}
      onAgain={(notice, date) => setRound((old) => ({ count: old.count + 1, notice, date }))} onReload={() => setAttempt(attempt + 1)} />
  )
}

function Form({ kind, order, copyOf, quote: forQuote, choices: loadedChoices, catalogue: loadedCatalogue, parties: loadedParties, salesOrders, neighbours, startDate, startNotice, fileErrors, onAgain, onReload }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const purchase = isPurchase(kind)
  const [choices, setChoices] = useState(loadedChoices)
  const [catalogue, setCatalogue] = useState({ ...loadedCatalogue, ledgers: loadedChoices.ledgers })
  const [parties, setParties] = useState(loadedParties)
  const { company } = choices

  const [before] = useState(() => {
    if (order) {
      const form = orderToForm(order)
      const vendor = purchase && loadedParties.find((row) => row.vendor_addresses?.some((address) => address.id === form.vendor_address_id))
      return { ...form, vendor_id: vendor?.id ?? null, lines: withEmptyLine(form.lines, firstOf().item_type) }
    }
    const date = startDate || today()
    if (copyOf) {
      const form = copyOrder(orderToForm(copyOf), date, firstOf())
      const vendor = purchase && loadedParties.find((row) => row.vendor_addresses?.some((address) => address.id === form.vendor_address_id))
      return { ...form, vendor_id: vendor?.id ?? null, lines: withEmptyLine(form.lines, firstOf().item_type) }
    }
    if (forQuote) {
      const form = orderFromQuote(quoteToForm(forQuote), date, loadedChoices.settings, firstOf())
      return { ...form, lines: withEmptyLine(form.lines, firstOf().item_type) }
    }
    let form = newOrder(date, loadedChoices.settings, firstOf())
    if (!purchase && !loadedChoices.settings?.bank_ledger_id) form.bank_ledger_id = null
    // Started from a client's or vendor's panel.
    const wanted = purchase ? location.state?.newPoVendor?.id : location.state?.newOrderFor
    const row = purchase ? loadedParties.find((item) => item.id === wanted) : loadedParties.find((item) => wanted && (item.id === wanted.id || item.company_name === wanted.company))
    if (row) form = pickParty(form, row, kind, company)
    return form
  })
  const [form, setForm] = useState(before)
  const [files, setFiles] = useState([])
  const [removedFiles, setRemovedFiles] = useState([])
  const [requestId] = useState(() => crypto.randomUUID())
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(fileErrors ? `The order was saved, but these files were not: ${fileErrors}.` : '')
  const [notice, setNotice] = useState(startNotice || '')
  // 'party', 'billing', 'shipping', 'settings', { ledger: onSaved }, 'reopen'.
  const [open, setOpen] = useState(null)
  const [groups, setGroups] = useState(null)
  const [balance, setBalance] = useState(null)
  const [salesLines, setSalesLines] = useState([])
  const opened = useRef(false)

  const number = useOrderNumber({ document: kind.key, order, form })
  const state = order ? orderState(order, today()) : null
  const ended = state === 'closed' || state === 'cancelled'
  const mayEdit = can(`${kind.module}.${order ? 'edit' : 'create'}`)
  const readOnly = !mayEdit || ended
  const amend = (change) => setForm((current) => amendOrder(current, change(current)))
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const totals = useMemo(() => formTotals(form), [form])
  const problems = orderProblems(form, kind, number.problem())
  const shown = tried ? problems : {}
  const dirty = !readOnly && (JSON.stringify(form) !== JSON.stringify(before) || files.length > 0 || removedFiles.length > 0)

  // A record opened in another tab from here may have changed meanwhile.
  useEffect(() => {
    function back() {
      if (!opened.current || document.visibilityState !== 'visible') return
      opened.current = false
      Promise.all([fetchCatalogue(), fetchOrderParties(kind)]).then(([fresh, rows]) => { setCatalogue((old) => ({ ...old, ...fresh })); setParties(rows) }).catch(() => {})
    }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [kind])
  const partyId = purchase ? form.vendor_id : form.client_id
  const seesBalances = can('ledgers.balances')
  useEffect(() => {
    if (!partyId || !seesBalances) { setBalance(null); return undefined }
    let cancelled = false
    fetchPartyBalance(kind, partyId).then((found) => { if (!cancelled) setBalance(found) }).catch(() => { if (!cancelled) setBalance(null) })
    return () => { cancelled = true }
  }, [kind, partyId, seesBalances])
  useEffect(() => {
    if (!form.sales_order_id) { setSalesLines([]); return undefined }
    let cancelled = false
    salesOrderLines(supabase, form.sales_order_id).then(({ data }) => { if (!cancelled) setSalesLines(data || []) })
    return () => { cancelled = true }
  }, [form.sales_order_id])

  const partyRow = parties.find((row) => row.id === partyId)
  const addresses = partyAddresses(partyRow, kind)
  const partyOptions = useMemo(() => {
    const rows = parties.filter((row) => row.status !== 0 || row.id === partyId)
      .map((row) => ({ value: row.id, label: row.alias ? `${row.company_name} (${row.alias})` : row.company_name }))
    // One this person may not see, or an order whose client is not in the list.
    return partyId && !rows.some((row) => row.value === partyId) ? [{ value: partyId, label: form.company }, ...rows]
      : !partyId && form.company ? [{ value: 'kept', label: form.company }, ...rows] : rows
  }, [parties, partyId, form.company])
  const salesOptions = useMemo(() => salesOrders.filter((row) => !row.cancelled_at || row.id === form.sales_order_id)
    .map((row) => ({ value: row.id, label: [row.order_number, row.company].filter(Boolean).join(', ') })), [salesOrders, form.sales_order_id])
  const margin = purchase ? marginOf(form, totals, salesLines) : null

  // The money of an order from before this form is worked out anew.
  const oldTotal = order && !order.layout ? Number(order.total) : null
  const changesTotal = oldTotal !== null && Math.abs(oldTotal - totals.total) >= 0.005

  function choose(id) {
    if (id === 'kept') return
    const row = parties.find((item) => item.id === id)
    if (row) setForm((current) => pickParty(current, row, kind, company))
  }
  function chooseVendorAddress(id) {
    const chosen = addresses.find((item) => item.id === id)
    setForm((current) => ({ ...current, vendor_address_id: id, billing: chosen?.address || current.billing, party_gstin: chosen?.gstin || current.party_gstin,
      gst_type: gstTypeFor(company, { gstin: chosen?.gstin, address: chosen?.address }) || current.gst_type }))
  }
  function chooseSalesOrder(id) {
    const row = salesOrders.find((item) => item.id === id)
    setForm((current) => ({
      ...current, sales_order_id: id, lines: current.lines.map((line) => ({ ...line, so_item_id: null })),
      crm_reference_id: current.crm_reference_id || row?.crm_reference_id || '', brand_name: current.brand_name || row?.brand_name || '',
      campaign_start_date: current.campaign_start_date || (row?.campaign_start_date || '').slice(0, 10), campaign_end_date: current.campaign_end_date || (row?.campaign_end_date || '').slice(0, 10),
    }))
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
    const sent = formToOrder(form, kind, { number: number.columns(), requestId: order ? null : requestId, updatedAt: order?.updated_at, createdBy: null })
    try {
      const saved = await saveOrder(order?.id ?? null, sent)
      if (saved.repeated && Math.abs(Number(saved.total) - totals.total) >= 0.005) {
        setError(`An earlier try was already saved as ${kind.one} ${saved.order_number}. What you changed since is not in it. Open it from the list to change it.`)
        setBusy(false)
        return
      }
      const failed = await saveOrderFiles(saved.id, files, removedFiles)
      const done = `${capital(kind.one)} ${saved.order_number || ''} saved`.replace('  ', ' ')
      if (failed.length) {
        navigate(`${kind.path}/${saved.id}`, { replace: !order, state: { notice: done, fileErrors: failed.map((item) => `${item.name} (${errorText(item.error)})`).join(', ') } })
        if (order) onReload()
        return
      }
      if (print) navigate(`${kind.path}/${saved.id}/print`, { state: { notice: done } })
      else if (again) onAgain(done, form.order_date)
      else navigate(kind.path, { state: { notice: done } })
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }
  async function reopen() {
    setOpen(null)
    try {
      const changed = await setOrderState([order.id], 'reopen')
      if (!changed.length) throw new Error('You may not change it, or it is not closed any more.')
      onReload()
    } catch (problem) {
      setError(errorText(problem))
    }
  }

  const text = (name, length) => ({ id: `order-${name}`, className: 'crm-input', value: form[name], maxLength: length, autoComplete: 'off', 'aria-invalid': Boolean(shown[name]), onChange: (event) => put({ [name]: event.target.value }) })
  const label = (name, words, required) => ({ label: words, htmlFor: `order-${name}`, required, hint: shown[name], hintTone: 'error' })
  const select = (name, words, values) => (
    <Field {...label(name, words)}>
      <select id={`order-${name}`} className="crm-select" value={form[name]} onChange={(event) => put({ [name]: event.target.value })}>
        <option value="">Not set</option>
        {values.map((value) => (typeof value === 'string' ? <option key={value}>{value}</option> : <option key={value.value} value={value.value}>{value.label}</option>))}
      </select>
    </Field>
  )
  const addressBox = (which, words, empty) => {
    const value = form[which]
    return (
      <div className="crm-field">
        <label id={`order-${which}-label`}>{words}</label>
        <div className="crm-address-box" aria-labelledby={`order-${which}-label`}>
          <span className={value ? '' : 'is-empty'}>{value ? addressLine(value) : empty}</span>
          {!readOnly && <button type="button" className="crm-icon-btn" onClick={() => setOpen(which)} aria-label={`Change the ${words.toLowerCase()}`} title="Change"><Icon name="edit" size={15} /></button>}
        </div>
      </div>
    )
  }
  const arrow = (to, icon, words) => (to
    ? <Link className="crm-icon-btn crm-icon-btn--outline" to={`${kind.path}/${to}`} aria-label={words} title={words}><Icon name={icon} size={16} /></Link>
    : <span className="crm-icon-btn crm-icon-btn--outline" aria-disabled="true" title={words}><Icon name={icon} size={16} /></span>)
  const banks = choices.banks || []
  const savedFiles = (order?.files || []).filter((row) => !removedFiles.includes(row))

  return (
    <>
      <FormPage
        title={order ? `${capital(kind.one)} ${order.order_number || ''}`.trim() : `New ${kind.one}`}
        subtitle={order ? form.company : null}
        onBack={() => navigate(kind.path)} onSave={save} canRepeat={!order} readOnly={readOnly} dirty={dirty} busy={busy} error={error}
        problems={Object.keys(shown).length}
        headerActions={<>
          {state && <StatusPill tone={STATE_TONES[state]}>{stateLabel(state)}</StatusPill>}
          <span className="crm-flip">{arrow(neighbours.previous, 'chevron', `Previous ${kind.one}`)}</span>
          {arrow(neighbours.next, 'chevron', `Next ${kind.one}`)}
          {order && <Link className="crm-btn crm-btn--secondary" to={`${kind.path}/${order.id}/print`}><Icon name="file" size={16} /> PDF</Link>}
          {can('settings.manage') && choices.settings && (
            <button type="button" className="crm-icon-btn crm-icon-btn--outline" onClick={() => setOpen('settings')} aria-label={`Settings of ${kind.many}`} title="Settings"><Icon name="sliders" size={16} /></button>
          )}
        </>}
        barActions={!readOnly && <button type="button" className="crm-btn crm-btn--secondary" disabled={busy} onClick={() => save(false, true)}>Save and print</button>}
      >
        {ended && (
          <div className="crm-note" role="status">
            <Icon name="shield" size={17} />
            <div>
              {state === 'cancelled' ? `This ${kind.one} was cancelled on ${formatDisplayDate(order.cancelled_at)}. It stays to be looked up and can only be deleted.` : `This ${kind.one} was closed on ${formatDisplayDate(order.closed_at)}, so it cannot be changed.`}
              {state === 'closed' && can(`${kind.module}.edit`) && <> <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => setOpen('reopen')}>Reopen it</button></>}
            </div>
          </div>
        )}
        {oldTotal !== null && !readOnly && (
          <div className="crm-note crm-note--info" role="status">
            <Icon name="alert" size={17} />
            <div>This {kind.one} was made before lines had a quantity and a price, so each line shows as one at its amount. Saving it works out GST and the total again{changesTotal ? `: ${formatRupees(totals.total)} instead of ${formatRupees(oldTotal)}` : ''}.</div>
          </div>
        )}
        {forQuote && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>From quote {forQuote.quote_number}: its client, lines and charges. A discount on a line of the quote is taken off its price here. Check them before you save.</div></div>}
        {copyOf && <div className="crm-note crm-note--info" role="status"><Icon name="copy" size={17} /><div>A copy of {kind.one} {copyOf.order_number}. It gets a number of its own when you save it.{form.layout === 'item' && form.lines.some((line) => line.name && !line.item_id) ? ' Lines from before there were items need an item chosen: a copy makes new lines.' : ''}</div></div>}

        <FormCard>
          <div className="crm-grid crm-grid--4">
            <Field {...label('title', 'Title')}><input {...text('title', TITLE_MAX)} placeholder={choices.settings?.title || capital(kind.one)} /></Field>
            <OrderNumber number={number} document={kind.key} label={kind.number} id="order-number" form={form} problem={shown.order_number} onType={(value) => put({ order_number: value })} />
            <Field {...label('order_date', 'Date', true)}><input type="date" {...text('order_date')} /></Field>
            <Field {...label('valid_for', 'Valid for')}>
              <div className="crm-affix-edit">
                <input {...text('valid_for', 3)} inputMode="numeric" />
                <select className="crm-select" aria-label="Days or months" value={form.valid_unit} onChange={(event) => put({ valid_unit: event.target.value })}>
                  {VALID_UNITS.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}
                </select>
              </div>
            </Field>
          </div>
        </FormCard>

        <FormCard title={purchase ? 'Vendor' : 'Client'}>
          <div className="crm-grid crm-grid--4">
            <Field className="crm-span-2" hint={shown.party || (balance === null ? null : `Current balance: ${balanceText(balance)}`)} hintTone={shown.party ? 'error' : undefined}>
              <div className="crm-with-add">
                <SearchableSelect label={purchase ? 'Vendor' : 'Client'} required value={partyId ?? (form.company ? 'kept' : null)} options={partyOptions} onChange={choose}
                  placeholder={`Choose a ${kind.party}`} searchPlaceholder={`Search ${kind.party}s`} hasError={Boolean(shown.party)} />
                {partyRow && can(`${kind.partyTable}.edit`) && (
                  <a className="crm-btn crm-btn--secondary" href={`/${kind.partyTable}/${partyRow.id}`} target="_blank" rel="noreferrer" onClick={() => { opened.current = true }} aria-label={`Open this ${kind.party} in a new tab`} title={`Open this ${kind.party} in a new tab`}><Icon name="edit" size={16} /></a>
                )}
                {!readOnly && can(`${kind.partyTable}.create`) && (
                  <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen('party')} aria-label={`Add a ${kind.party}`} title={`Add a ${kind.party}`}><Icon name="plus" size={16} /></button>
                )}
              </div>
            </Field>
            <Field {...label('party_gstin', 'GSTIN')}><input {...text('party_gstin', 15)} className="crm-input crm-mono-input" onChange={(event) => put({ party_gstin: event.target.value.toUpperCase().replace(/[^0-9A-Z]/g, '') })} /></Field>
            {purchase ? (
              <Field {...label('vendor_address_id', 'Address of the vendor', true)}>
                <select id="order-vendor_address_id" className="crm-select" value={form.vendor_address_id ?? ''} aria-invalid={Boolean(shown.vendor_address_id)} onChange={(event) => chooseVendorAddress(Number(event.target.value))} disabled={!addresses.length && !form.vendor_address_id}>
                  {!form.vendor_address_id && <option value="" disabled>{form.vendor_id ? 'This vendor has no address yet' : 'Choose the vendor first'}</option>}
                  {form.vendor_address_id && !addresses.some((item) => item.id === form.vendor_address_id) && <option value={form.vendor_address_id}>As saved</option>}
                  {addresses.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </Field>
            ) : (
              <Field {...label('order_client_fullname', 'Contact person')}><input {...text('order_client_fullname', 150)} /></Field>
            )}
            <div className="crm-span-2">{addressBox('billing', purchase ? 'Purchase from' : 'Bill to', 'No address yet')}</div>
            {!purchase && <div className="crm-span-2">{addressBox('shipping', 'Deliver to', 'Same as the billing address')}</div>}
            {purchase && (
              <div className="crm-span-2">
                <SearchableSelect label="For sales order" value={form.sales_order_id} options={salesOptions} onChange={chooseSalesOrder} placeholder="Not for a sales order" searchPlaceholder="Search sales orders" />
              </div>
            )}
          </div>
          {purchase && form.vendor_id && !addresses.length && !form.vendor_address_id && (
            <p className="crm-hint is-error">A purchase order goes to an address of the vendor. <a href={`/vendors/${form.vendor_id}`} target="_blank" rel="noreferrer" onClick={() => { opened.current = true }}>Add one to this vendor</a>, then come back.</p>
          )}
        </FormCard>

        <OrderLines kind={kind} form={form} amend={amend} totals={totals} shown={shown} catalogue={catalogue} salesLines={salesLines} readOnly={readOnly}
          onAddLedger={addLedger} onOpened={() => { opened.current = true }} onItemAdded={(item) => setCatalogue((old) => ({ ...old, items: [...old.items, item] }))} />

        <div className="crm-order-end">
          <div>
            <FormCard title="Notes">
              <Field {...label('terms', 'Terms and conditions')}><textarea {...text('terms', TERMS_MAX)} className="crm-input crm-textarea" rows={6} /></Field>
              {!purchase && (
                <Field {...label('bank_ledger_id', 'Bank account on the PDF')} hint={banks.length ? null : 'Add a bank account on the Ledgers page to print it here.'}>
                  <select id="order-bank_ledger_id" className="crm-select" value={form.bank_ledger_id ?? ''} onChange={(event) => put({ bank_ledger_id: event.target.value ? Number(event.target.value) : null })}>
                    <option value="">None</option>
                    {form.bank_ledger_id && !banks.some((bank) => bank.id === form.bank_ledger_id) && <option value={form.bank_ledger_id}>As saved</option>}
                    {banks.filter((bank) => bank.active || bank.id === form.bank_ledger_id).map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
                  </select>
                </Field>
              )}
              <div className="crm-field">
                <label>Documents</label>
                <DocumentsField kind={kind} {...ORDER_FILES} saved={savedFiles} files={files}
                  onAdd={(chosen) => setFiles((old) => [...old, ...chosen.map((file) => ({ key: crypto.randomUUID(), file }))])}
                  onRemoveFile={(key) => setFiles((old) => old.filter((item) => item.key !== key))}
                  onRemoveSaved={(row) => setRemovedFiles((old) => [...old, row])}
                  onOpen={async (row) => { try { window.open(await documentLink(row), '_blank', 'noopener') } catch (problem) { setError(errorText(problem)) } }} />
              </div>
            </FormCard>
            {margin && (
              <FormCard title="Margin">
                <div className="crm-sum-list">
                  <div><span>Sold for, before tax</span><strong>{formatRupees(margin.sold)}</strong></div>
                  <div><span>Bought for, before tax</span><strong>{formatRupees(margin.bought)}</strong></div>
                  <div className="is-grand"><span>Margin</span><strong>{formatRupees(margin.margin)}</strong></div>
                </div>
                <p className="crm-sum-sub">Of the lines linked to a line of the sales order.</p>
              </FormCard>
            )}
          </div>
          <OrderTotals form={form} amend={amend} totals={totals} shown={shown} ledgers={catalogue.ledgers} readOnly={readOnly} onAddLedger={addLedger} />
        </div>

        <FormCard>
          <Disclosure label={`${capital(kind.one)} details for the team`} count="campaign, stage and more">
            <div className="crm-grid crm-grid--4">
              {select('order_status', 'Stage', listValues('order_status', ORDER_STATUS_OPTIONS, form.order_status))}
              {!purchase && select('purchase_status', 'Purchase status', listValues('purchase_status', PURCHASE_STATUS_OPTIONS, form.purchase_status))}
              {select('order_type', 'Type', listValues('order_type', ORDER_TYPE_OPTIONS, form.order_type))}
              <Field {...label('brand_name', 'Brand')}><input {...text('brand_name', 200)} /></Field>
              <Field {...label('campaign_start_date', 'Campaign start')}><input type="date" {...text('campaign_start_date')} /></Field>
              <Field {...label('campaign_end_date', 'Campaign end')}><input type="date" {...text('campaign_end_date')} /></Field>
              <Field {...label('crm_reference_id', 'CRM reference')}><input {...text('crm_reference_id', 100)} /></Field>
              <Field {...label('unique_id', 'Unique ID')}><input {...text('unique_id', 100)} /></Field>
              {!purchase && <Field {...label('invoice_date', 'Invoice date')}><input type="date" {...text('invoice_date')} /></Field>}
              {!purchase && <Field {...label('invoice_courier', 'Invoice courier')}><input {...text('invoice_courier', 200)} /></Field>}
              <Field {...label('payment_receipt_amount', purchase ? 'Paid' : 'Received')}><input {...text('payment_receipt_amount', 20)} inputMode="decimal" /></Field>
              {select('order_color', 'Colour', listOptions('row_color', [], form.order_color))}
              <Field {...label('approved_by', 'Approved by')}><input {...text('approved_by', 150)} /></Field>
              <Field {...label('approved_date', 'Approved on')}><input type="date" {...text('approved_date')} /></Field>
              <Field {...label('complete_date', 'Completed on')}><input type="date" {...text('complete_date')} /></Field>
              {!purchase && <Field label="Use"><CheckToggle checked={form.multi_purpose_so} onChange={(on) => put({ multi_purpose_so: on })}>Multi-purpose order</CheckToggle></Field>}
            </div>
          </Disclosure>
        </FormCard>
      </FormPage>

      {open === 'party' && createPortal(
        <QuickParty party={kind.party} onClose={() => setOpen(null)} onSaved={(row) => {
          setOpen(null)
          fetchOrderParties(kind).then((rows) => {
            setParties(rows)
            const fresh = rows.find((item) => item.id === row.id)
            if (fresh) setForm((current) => pickParty(current, fresh, kind, company))
          }).catch((problem) => setError(errorText(problem)))
        }} />, document.body)}
      {(open === 'billing' || open === 'shipping') && createPortal(
        <AddressDialog title={open === 'billing' ? (purchase ? 'Purchase from' : 'Bill to') : 'Deliver to'} address={form[open] || (open === 'shipping' ? form.billing : null)} saved={addresses}
          same={open === 'shipping' ? 'Same as billing' : null} onClose={() => setOpen(null)}
          onApply={(address, from) => {
            const which = open
            setOpen(null)
            setForm((current) => {
              const next = { ...current, [which]: address }
              if (which !== 'billing') return next
              const gstin = from?.gstin || current.party_gstin
              return { ...next, party_gstin: gstin, gst_type: gstTypeFor(company, { gstin, address: addressOf(address) }) || current.gst_type }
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
        <OrderSettings kind={kind} settings={choices.settings} banks={banks} onClose={() => setOpen(null)}
          onSaved={(settings) => { setChoices((old) => ({ ...old, settings })); setOpen(null); setNotice('Settings saved. New orders start with them.') }} />, document.body)}
      {open === 'reopen' && createPortal(
        <ConfirmDialog title={`Reopen ${kind.one} ${order.order_number}?`} confirmLabel="Reopen" onConfirm={reopen} onClose={() => setOpen(null)}>
          <p>It can be changed again until someone closes it.</p>
        </ConfirmDialog>, document.body)}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}
