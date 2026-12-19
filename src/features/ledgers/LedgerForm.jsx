import { useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import {
  ACCOUNT_TYPES, BANK_FIELDS, formToLedger, groupLabel, LEDGER_NAME_MAX, ledgerProblems, ledgerToForm, partyOf, usualSide,
} from '../../lib/ledgerRecord'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, Field, Segmented, Toast } from '../../components/crm/CrmUi'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import { errorText } from '../parties/partyApi'
import DeleteRows from './DeleteRows'
import GroupDialog from './GroupDialog'
import { deleteLedgers, fetchGroups, fetchLedger, saveLedger } from './ledgerApi'

const partyOfLedger = (ledger) => (ledger?.client_id ? `/clients/${ledger.client_id}` : ledger?.vendor_id ? `/vendors/${ledger.vendor_id}` : null)

/** /ledgers/new and /ledgers/:id. */
export default function LedgerForm() {
  const { id } = useParams()
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    Promise.all([fetchGroups(), id ? fetchLedger(id) : null])
      .then(([groups, ledger]) => { if (!cancelled) setLoaded({ groups, ledger }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [id, again])

  if (!loaded) return <FormLoading title={id ? 'Edit ledger' : 'New ledger'} error={error} onRetry={() => setAgain(again + 1)} onBack={() => navigate('/ledgers')} />
  // A client's or vendor's ledger is changed in their own form, where its group is too.
  const of = partyOfLedger(loaded.ledger)
  if (of) return <Navigate to={of} replace state={{ from: '/ledgers' }} />
  return <Form key={id || 'new'} {...loaded} />
}

function Form({ groups: loadedGroups, ledger }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  const [groups, setGroups] = useState(loadedGroups)
  const [before, setBefore] = useState(() => ({ ...ledgerToForm(ledger), ...(ledger ? null : { group_id: location.state?.groupId ?? null }) }))
  const [form, setForm] = useState(before)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const nameRef = useRef(null)
  useEffect(() => { nameRef.current?.focus() }, [])

  const group = groups.find((item) => item.id === form.group_id)
  const party = partyOf(group)
  const problems = ledgerProblems(form, group)
  const shown = tried ? problems : {}
  const side = form.side || usualSide(group)
  const isBank = group?.root_code === 'bank'
  const mayEdit = can(ledger ? 'ledgers.edit' : 'ledgers.create')
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const dirty = mayEdit && JSON.stringify(form) !== JSON.stringify(before)
  // No other ledger moves to the groups of clients and vendors.
  const choices = ledger ? groups.filter((item) => !partyOf(item)) : groups

  async function save(again) {
    setTried(true)
    setError('')
    if (Object.keys(problems).length || party) return
    setBusy(true)
    try {
      const saved = await saveLedger(ledger?.id ?? null, formToLedger(form, group))
      if (!again) {
        navigate('/ledgers', { state: { notice: ledger ? 'Ledger saved' : `${saved.name} added` } })
        return
      }
      // The next one is often in the same group.
      const next = { ...ledgerToForm(null), group_id: form.group_id }
      setBefore(next)
      setForm(next)
      setTried(false)
      setNotice(`${saved.name} added`)
      nameRef.current?.focus()
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setBusy(false)
  }

  const field = ([key, label, longest]) => (
    <Field key={key} label={label} htmlFor={`ledger-${key}`} hint={shown[key]} hintTone="error">
      <input id={`ledger-${key}`} className="crm-input" value={form[key]} maxLength={longest + 10} autoComplete="off" aria-invalid={Boolean(shown[key])} onChange={(event) => put({ [key]: event.target.value })} />
    </Field>
  )

  return (
    <>
      <FormPage className="record-editor ledger-editor" title={ledger ? (mayEdit ? 'Edit ledger' : 'Ledger') : 'New ledger'} subtitle={ledger?.name} onBack={() => navigate('/ledgers')} onSave={save}
        canRepeat={!ledger} dirty={dirty} busy={busy} readOnly={!mayEdit} onDelete={ledger && can('ledgers.delete') ? () => setDeleting(true) : null} error={error} problems={Object.keys(shown).length}>
        <FormCard title="Account details" icon="ledgers">
          <div className="crm-grid">
            <Field label="Ledger name" htmlFor="ledger-name" required hintTone={shown.name ? 'error' : undefined}
              hint={shown.name || (form.name.length > LEDGER_NAME_MAX - 20 ? `${form.name.length} of ${LEDGER_NAME_MAX} characters` : null)}>
              <input id="ledger-name" ref={nameRef} className="crm-input" value={form.name} maxLength={LEDGER_NAME_MAX} autoComplete="off"
                aria-invalid={Boolean(shown.name)} onChange={(event) => put({ name: event.target.value })} />
            </Field>
            <Field hint={shown.group_id} hintTone="error">
              <div className="crm-with-add">
                <SearchableSelect label="Group" required value={form.group_id} onChange={(group_id) => put({ group_id })} placeholder="Choose a group" hasError={Boolean(shown.group_id)}
                  options={choices.map((item) => ({ value: item.id, label: groupLabel(groups, item.id) }))} />
                {mayEdit && can('ledgers.create') && (
                  <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setAdding(true)} aria-label="Add a group" title="Add a group"><Icon name="plus" size={16} /></button>
                )}
              </div>
            </Field>
          </div>
          {!party && <div className="crm-grid"><CheckToggle checked={form.active} onChange={(active) => put({ active })}>Active</CheckToggle></div>}
        </FormCard>

        {party && (
          <div className="crm-note" role="status">
            <Icon name="alert" size={17} />
            <div>
              A ledger in this group is a {party}, with its own address and tax details.{' '}
              {can(`${party}s.create`)
                ? <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={() => navigate(`/${party}s/new`, { state: { from: '/ledgers', name: form.name, groupId: form.group_id } })}>Continue as a new {party}</button>
                : `You do not have permission to add ${party}s.`}
            </div>
          </div>
        )}

        {isBank && (
          <FormCard title="Bank account" icon="building">
            <div className="crm-grid crm-grid--4">
              {BANK_FIELDS.slice(0, 2).map(field)}
              <Field label="Account type" htmlFor="ledger-account_type">
                <select id="ledger-account_type" className="crm-select" value={form.account_type} onChange={(event) => put({ account_type: event.target.value })}>
                  <option value="">Not set</option>
                  {[...new Set([...ACCOUNT_TYPES, form.account_type].filter(Boolean))].map((type) => <option key={type}>{type}</option>)}
                </select>
              </Field>
              {BANK_FIELDS.slice(2).map(field)}
            </div>
          </FormCard>
        )}

        {group && !party && (
          <FormCard title="Opening balance" icon="wallet">
            <div className="crm-grid">
              <Field label="Amount" htmlFor="ledger-amount" hint={shown.amount} hintTone="error">
                <input id="ledger-amount" className="crm-input" inputMode="decimal" value={form.amount} maxLength={24} autoComplete="off" aria-invalid={Boolean(shown.amount)} onChange={(event) => put({ amount: event.target.value })} />
              </Field>
              <Field label="Side">
                <Segmented label="Side of the opening balance" value={side} onChange={(next) => put({ side: next })} options={[{ value: 'debit', label: 'Debit' }, { value: 'credit', label: 'Credit' }]} />
              </Field>
            </div>
          </FormCard>
        )}
      </FormPage>

      {adding && (
        <GroupDialog groups={groups} parentId={form.group_id} onClose={() => setAdding(false)}
          onSaved={(saved) => { setGroups([...groups, saved].sort((a, b) => a.name.localeCompare(b.name))); put({ group_id: saved.id }); setAdding(false) }} />
      )}
      {deleting && (
        <DeleteRows noun="ledger" rows={[{ ...ledger, kind: 'ledger' }]} remove={deleteLedgers} onClose={() => setDeleting(false)}
          onDeleted={(ids) => { if (ids.length) navigate('/ledgers', { state: { notice: 'Ledger deleted' } }) }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}
