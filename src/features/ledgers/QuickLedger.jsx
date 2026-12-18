import { useState } from 'react'
import { SearchableSelect } from '../../components/SearchableSelect'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { formToLedger, groupLabel, LEDGER_NAME_MAX, ledgerProblems, ledgerToForm, partyOf } from '../../lib/ledgerRecord'
import { errorText } from '../parties/partyApi'
import { saveLedger } from './ledgerApi'

/** A new ledger with only its name and group, without leaving the form one is in. */
export default function QuickLedger({ groups, roots, onClose, onSaved }) {
  // Clients and vendors have pages of their own.
  const choices = groups.filter((group) => !partyOf(group) && (!roots || roots.includes(group.root_code)))
  const [form, setForm] = useState({ ...ledgerToForm(null), group_id: roots ? choices[0]?.id ?? null : null })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const group = groups.find((item) => item.id === form.group_id)
  const problems = ledgerProblems(form, group)
  const shown = tried ? problems : {}

  async function submit(event) {
    event.preventDefault()
    // A dialog inside a form: the form under it must not be sent too.
    event.stopPropagation()
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError('')
    try {
      onSaved(await saveLedger(null, formToLedger(form, group)))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }

  return (
    <FormModal title="New ledger" subtitle={roots ? null : 'Add a client or vendor on their own page.'} onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel="Add ledger">
      <div className="crm-form-section">
        <div className="crm-grid">
          <Field label="Ledger name" htmlFor="quick-ledger-name" required hint={shown.name} hintTone="error">
            <input id="quick-ledger-name" className="crm-input" value={form.name} maxLength={LEDGER_NAME_MAX} autoComplete="off" aria-invalid={Boolean(shown.name)} onChange={(event) => setForm({ ...form, name: event.target.value })} />
          </Field>
          <Field hint={shown.group_id} hintTone="error">
            <SearchableSelect label="Group" required value={form.group_id} onChange={(group_id) => setForm({ ...form, group_id })} placeholder="Choose a group" hasError={Boolean(shown.group_id)}
              options={choices.map((item) => ({ value: item.id, label: groupLabel(groups, item.id) }))} />
          </Field>
        </div>
      </div>
    </FormModal>
  )
}
