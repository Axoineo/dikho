import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { capital, formatDisplayDate, formatRupees } from '../../lib/format'
import { balanceText } from '../../lib/ledgerRecord'
import {
  blankLine, financialYear, formToVoucher, isSaved, nextNumber, PAYMENT_MODES, sideTotal, today, voucherPermission, voucherProblems, voucherToForm,
} from '../../lib/voucherRecord'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { Field, Toast } from '../../components/crm/CrmUi'
import { foldAdjustments, settledReceipt, settleProblems, settleRows } from '../../lib/invoiceRecord'
import { fetchOpenInvoices, fetchSettlements, saveReceipt } from '../invoices/invoiceApi'
import SettleInvoices from '../invoices/SettleInvoices'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import DeleteRows from '../ledgers/DeleteRows'
import { fetchBalances, fetchGroups, fetchLedgers } from '../ledgers/ledgerApi'
import QuickLedger from '../ledgers/QuickLedger'
import { errorText } from '../parties/partyApi'
import { deleteVouchers, fetchLock, fetchNumbers, fetchVoucher, saveVoucher } from './voucherApi'

const BANK = ['bank', 'cash']

/** Adding (/receipts/new) or opening (/receipts/:id) a receipt, payment or journal. */
export default function VoucherForm({ kind }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    // What a receipt settles; nothing before the database knows invoices.
    const settled = kind.kind === 'receipt' && id ? fetchSettlements(id).catch(() => []) : []
    Promise.all([id ? fetchVoucher(kind, id) : null, fetchGroups(), fetchLedgers(), fetchLock(), settled])
      .then(([voucher, groups, ledgers, lock, settlements]) => { if (!cancelled) setLoaded({ voucher: foldAdjustments(voucher, settlements), groups, ledgers, lock, settlements }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [kind, id, attempt])

  if (loaded) return <Form key={`${kind.kind}-${id || 'new'}`} kind={kind} {...loaded} />
  return <FormLoading title={id ? capital(kind.one) : `New ${kind.one}`} error={error} onRetry={() => setAttempt(attempt + 1)} onBack={() => navigate(kind.path)} />
}

function Form({ kind, voucher, groups, ledgers: loadedLedgers, lock, settlements }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const [ledgers, setLedgers] = useState(loadedLedgers)
  const [balances, setBalances] = useState(null)
  // "Create receipt" on an invoice: from its client, settling it.
  const [forInvoice] = useState(() => (!voucher && kind.kind === 'receipt' ? location.state?.settleInvoice || null : null))
  const [before, setBefore] = useState(() => {
    const fresh = voucherToForm(voucher, kind, today())
    const client = forInvoice && loadedLedgers.find((ledger) => ledger.client_id === forInvoice.client_id)
    if (client) fresh.lines[1].ledger_id = client.id
    return fresh
  })
  const [form, setForm] = useState(before)
  const [requestId, setRequestId] = useState(() => crypto.randomUUID())
  const [next, setNext] = useState('')
  const [saves, setSaves] = useState(0)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [addingTo, setAddingTo] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const dateRef = useRef(null)
  const { bankSide } = kind
  const receipt = kind.kind === 'receipt'
  const [settleOn, setSettleOn] = useState(settlements.length > 0 || Boolean(forInvoice))
  const [settle, setSettle] = useState({ rows: null, error: '', client: null })
  const [settleTouched, setSettleTouched] = useState(false)

  const year = /^\d{4}-\d{2}-\d{2}$/.test(form.voucher_date) ? financialYear(form.voucher_date) : null
  useEffect(() => {
    if (voucher || year === null) return undefined
    let cancelled = false
    // Only a hint: the database gives out the number when it saves.
    fetchNumbers(kind, `${year}-04-01`).then((numbers) => { if (!cancelled) setNext(nextNumber(numbers)) }).catch(() => { if (!cancelled) setNext('') })
    return () => { cancelled = true }
  }, [kind, voucher, year, saves])
  const seesBalances = can('ledgers.balances')
  useEffect(() => {
    if (!seesBalances) return undefined
    let cancelled = false
    fetchBalances('').then((found) => { if (!cancelled) setBalances(found) }).catch(() => { if (!cancelled) setBalances(null) })
    return () => { cancelled = true }
  }, [seesBalances, saves])

  const partyLedger = receipt ? ledgers.find((ledger) => ledger.id === form.lines[1]?.ledger_id) : null
  const clientId = partyLedger?.client_id ?? null
  const savedClient = voucher ? loadedLedgers.find((ledger) => ledger.id === before.lines[1]?.ledger_id)?.client_id ?? null : null
  useEffect(() => {
    if (!receipt || !settleOn || !clientId) return undefined
    let cancelled = false
    setSettle({ rows: null, error: '', client: clientId })
    fetchOpenInvoices(clientId, voucher?.id ?? null).then((open) => {
      if (cancelled) return
      let rows = settleRows(open, clientId === savedClient ? settlements : [])
      const wanted = forInvoice && rows.find((row) => row.invoice_id === forInvoice.id)
      if (wanted && !voucher) {
        rows = rows.map((row) => (row === wanted ? { ...row, received: String(row.due) } : row))
        setForm((current) => (current.lines[0].amount ? current : { ...current, lines: current.lines.map((line, index) => (index ? line : { ...line, amount: row2(wanted.due) })) }))
      }
      setSettle({ rows, error: '', client: clientId })
    }).catch((problem) => { console.error(problem); if (!cancelled) setSettle({ rows: null, error: errorText(problem), client: clientId }) })
    return () => { cancelled = true }
    // `settlements` and `forInvoice` are fixed for this form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [receipt, settleOn, clientId, voucher, savedClient])
  const settling = receipt && settleOn && Boolean(clientId) && settle.client === clientId && Array.isArray(settle.rows)

  const locked = Boolean(voucher && lock && voucher.voucher_date <= lock)
  // Made elsewhere with more lines than this form has room for.
  const tooMany = Boolean(bankSide) && form.lines.length !== 2
  const mayEdit = can(voucherPermission(kind, voucher ? 'edit' : 'create'))
  const readOnly = !mayEdit || locked || tooMany
  const problems = { ...voucherProblems(form, kind, lock), ...(settling ? settleProblems(settle.rows, form.lines[0].amount) : {}), ...(receipt && settleOn && clientId && settle.error ? { settle: settle.error } : {}) }
  const shown = tried ? problems : {}
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const putLine = (index, changes) => setForm((current) => ({ ...current, lines: current.lines.map((line, at) => (at === index ? { ...line, ...changes } : line)) }))
  const rootOf = (ledger) => groups.find((group) => group.id === ledger.group_id)?.root_code
  const had = new Set(before.lines.map((line) => line.ledger_id))

  function choices(onlyBank) {
    const open = ledgers.filter((ledger) => (ledger.active || had.has(ledger.id)) && (!onlyBank || BANK.includes(rootOf(ledger))))
      .map((ledger) => ({ value: ledger.id, label: `${ledger.name} (${groups.find((group) => group.id === ledger.group_id)?.name || 'no group'})` }))
      .sort((a, b) => a.label.localeCompare(b.label))
    // One this person may not open still has to be kept.
    const known = new Set(ledgers.map((ledger) => ledger.id))
    return [...open, ...[...had].filter((id) => id && !known.has(id)).map((id) => ({ value: id, label: 'Hidden ledger' }))]
  }
  const bankChoices = bankSide ? choices(true) : []
  const allChoices = choices(false)

  async function save(again) {
    setTried(true)
    setError('')
    if (Object.keys(problems).length) return
    setBusy(true)
    let sent = formToVoucher(form, kind, voucher ? null : requestId)
    // Settling invoices, or no longer settling those it did.
    let settled = null
    if (settling) {
      const made = settledReceipt(settle.rows, { bank: form.lines[0].ledger_id, party: form.lines[1].ledger_id, amount: form.lines[0].amount })
      sent = [sent[0], made.lines]
      settled = made.settlements
    } else if (receipt && settlements.length) {
      settled = []
    }
    try {
      const saved = settled === null ? await saveVoucher(voucher?.id ?? null, sent) : await saveReceipt(voucher?.id ?? null, sent, settled)
      if (!isSaved(sent, saved)) {
        setError(`An earlier try was already saved as ${kind.one} ${saved.number}. What you changed since is not in it. Open it from the list to change it.`)
        setBusy(false)
        return
      }
      const done = `${capital(kind.one)} ${saved.number} saved`
      if (!again) {
        navigate(kind.path, { state: { notice: done } })
        return
      }
      // The next one is often on the same day and from the same bank.
      const fresh = voucherToForm(null, kind, form.voucher_date)
      if (bankSide) fresh.lines[0].ledger_id = form.lines[0].ledger_id
      setBefore(fresh)
      setForm(fresh)
      setRequestId(crypto.randomUUID())
      setSettleOn(false)
      setSettle({ rows: null, error: '', client: null })
      setSettleTouched(false)
      setSaves(saves + 1)
      setTried(false)
      setNotice(done)
      dateRef.current?.focus()
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setBusy(false)
  }

  const ledgerField = (index, label, onlyBank = false) => {
    const { ledger_id: ledgerId } = form.lines[index]
    const balance = balances?.get(ledgerId)
    return (
      <Field key={`ledger${index}`} hint={shown[`ledger${index}`] || (balance === undefined ? null : `Current balance: ${balanceText(balance)}`)} hintTone={shown[`ledger${index}`] ? 'error' : undefined}>
        <div className="crm-with-add">
          <SearchableSelect label={label} required value={ledgerId} onChange={(ledger_id) => putLine(index, { ledger_id })} placeholder="Choose a ledger" searchPlaceholder="Search ledgers"
            hasError={Boolean(shown[`ledger${index}`])} options={onlyBank ? bankChoices : allChoices} />
          {!readOnly && can('ledgers.create') && (
            <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setAddingTo({ index, roots: onlyBank ? BANK : null })} aria-label={`Add a ledger for ${label.toLowerCase()}`} title="Add a ledger"><Icon name="plus" size={16} /></button>
          )}
        </div>
      </Field>
    )
  }
  const amountField = (index, label) => (
    <Field key={`amount${index}`} label={label} htmlFor={`voucher-amount-${index}`} required hint={shown[`amount${index}`]} hintTone="error">
      <input id={`voucher-amount-${index}`} className="crm-input" inputMode="decimal" value={form.lines[index].amount} maxLength={24} autoComplete="off" aria-invalid={Boolean(shown[`amount${index}`])} onChange={(event) => putLine(index, { amount: event.target.value })} />
    </Field>
  )

  const side = (which) => {
    const rows = form.lines.map((line, index) => ({ line, index })).filter(({ line }) => line.side === which)
    const name = capital(which)
    return (
      <FormCard title={name}>
        {rows.map(({ index }, at) => (
          <div className="crm-entry-line" key={index}>
            {ledgerField(index, rows.length > 1 ? `${name} ledger ${at + 1}` : `${name} ledger`)}
            {amountField(index, 'Amount')}
            {!readOnly && rows.length > 1 && (
              <button type="button" className="crm-icon-btn" onClick={() => put({ lines: form.lines.filter((_, i) => i !== index) })} aria-label={`Remove ${which} ledger ${at + 1}`} title="Remove"><Icon name="trash" size={16} /></button>
            )}
          </div>
        ))}
        <div className="crm-entry-foot">
          {!readOnly && form.lines.length < 200 && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={() => put({ lines: [...form.lines, blankLine(which)] })}><Icon name="plus" size={15} /> {name} ledger</button>}
          <span>Total {formatRupees(sideTotal(form.lines, which))}</span>
        </div>
      </FormCard>
    )
  }

  return (
    <>
      <FormPage title={voucher ? `${capital(kind.one)} ${voucher.number}` : `New ${kind.one}`} onBack={() => navigate(kind.path)} onSave={save} canRepeat={!voucher} readOnly={readOnly}
        onDelete={voucher && !locked && can(voucherPermission(kind, 'delete')) ? () => setDeleting(true) : null}
        dirty={!readOnly && (JSON.stringify(form) !== JSON.stringify(before) || settleTouched)} busy={busy} error={error} problems={Object.keys(shown).length}>
        {(locked || tooMany) && (
          <div className="crm-note" role="status"><Icon name="shield" size={17} /><div>{locked ? `Entries are locked up to ${formatDisplayDate(lock)}, so this one cannot be changed.` : 'This entry has more lines than this form can show, so it cannot be changed here.'}</div></div>
        )}
        <FormCard>
          <div className="crm-grid crm-grid--4">
            <Field label="Date" htmlFor="voucher-date" required hint={shown.voucher_date} hintTone="error">
              <input id="voucher-date" ref={dateRef} type="date" className="crm-input" value={form.voucher_date} aria-invalid={Boolean(shown.voucher_date)} onChange={(event) => put({ voucher_date: event.target.value })} />
            </Field>
            <Field label={`${capital(kind.one)} number`} htmlFor="voucher-number" hint={voucher ? null : 'Leave it empty to take the next number.'}>
              <input id="voucher-number" className="crm-input" value={form.number} placeholder={next} maxLength={40} autoComplete="off" onChange={(event) => put({ number: event.target.value })} />
            </Field>
            {bankSide && (
              <>
                <Field label="Payment mode" htmlFor="voucher-mode">
                  <select id="voucher-mode" className="crm-select" value={form.payment_mode} onChange={(event) => put({ payment_mode: event.target.value })}>
                    <option value="">Not set</option>
                    {[...new Set([...PAYMENT_MODES, form.payment_mode].filter(Boolean))].map((mode) => <option key={mode}>{mode}</option>)}
                  </select>
                </Field>
                <Field label="Reference number" htmlFor="voucher-reference">
                  <input id="voucher-reference" className="crm-input" value={form.reference_number} maxLength={60} autoComplete="off" onChange={(event) => put({ reference_number: event.target.value })} />
                </Field>
              </>
            )}
          </div>
          {bankSide && !tooMany && (
            <div className="crm-grid crm-grid--3">
              {ledgerField(0, kind.bankLabel, true)}
              {ledgerField(1, kind.partyLabel)}
              {amountField(0, 'Amount')}
            </div>
          )}
        </FormCard>
        {(!bankSide || tooMany) && <div className="crm-entry-sides">{side('debit')}{side('credit')}</div>}
        {receipt && !tooMany && (clientId || settlements.length > 0) && (
          <SettleInvoices on={settleOn} onToggle={(on) => { setSettleOn(on); setSettleTouched(true) }} rows={settle.client === clientId ? settle.rows : null}
            onRows={(rows) => { setSettle((old) => ({ ...old, rows })); setSettleTouched(true) }} amount={form.lines[0].amount} shown={shown} readOnly={readOnly}
            error={settle.client === clientId ? settle.error : ''}
            adjustLedgers={ledgers.filter((ledger) => ledger.active && !ledger.client_id && !ledger.vendor_id && !BANK.includes(rootOf(ledger))).sort((a, b) => a.name.localeCompare(b.name))} />
        )}
        {shown.total && <div className="crm-note crm-note--danger" role="alert"><Icon name="alert" size={17} /><div>{shown.total} The difference is {formatRupees(Math.abs(sideTotal(form.lines, 'debit') - sideTotal(form.lines, 'credit')))}.</div></div>}
        <FormCard>
          <Field label="Narration" htmlFor="voucher-narration">
            <textarea id="voucher-narration" className="crm-input crm-textarea" rows={3} value={form.narration} maxLength={1000} onChange={(event) => put({ narration: event.target.value })} />
          </Field>
        </FormCard>
      </FormPage>

      {addingTo && (
        <QuickLedger groups={groups} roots={addingTo.roots} onClose={() => setAddingTo(null)}
          onSaved={(saved) => { setLedgers([...ledgers, saved]); putLine(addingTo.index, { ledger_id: saved.id }); setAddingTo(null) }} />
      )}
      {deleting && (
        <DeleteRows noun={kind.one} rows={[voucher].map((row) => ({ ...row, name: row.number }))} remove={deleteVouchers} onClose={() => setDeleting(false)}
          onDeleted={(ids) => { if (ids.length) navigate(kind.path, { state: { notice: `${capital(kind.one)} deleted` } }) }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}

/** An amount as the form's field holds it. */
const row2 = (value) => (Math.round(Number(value) * 100) / 100).toFixed(2)
