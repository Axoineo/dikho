import { useState } from 'react'
import { SearchableSelect } from '../../components/SearchableSelect'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { groupLabel, isWithin } from '../../lib/ledgerRecord'
import { errorText } from '../parties/partyApi'
import { LEDGER_GROUPS } from './ledgerApi'

/** Adds a group, or changes `group`. `parentId` is the parent to start with. */
export default function GroupDialog({ of = LEDGER_GROUPS, groups, group, parentId = null, onClose, onSaved }) {
  const [name, setName] = useState(group?.name || '')
  const [parent, setParent] = useState(group?.parent_id ?? parentId)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // Not itself, and nothing below it.
  const parents = groups.filter((item) => !group || !isWithin(groups, item.id, group.id))

  async function submit(event) {
    event.preventDefault()
    // Opened from a form: the form under it must not be sent too.
    event.stopPropagation()
    setTried(true)
    if (!name.trim() || !parent) return
    setBusy(true)
    setError('')
    try {
      onSaved(await of.save(group?.id ?? null, { name: name.trim(), parent_id: parent }))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }

  return (
    <FormModal title={group ? 'Edit group' : 'New group'} onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel={group ? 'Save changes' : 'Add group'}>
      <div className="crm-form-section">
        <div className="crm-grid">
          <Field label="Group name" htmlFor="group-name" required hint={tried && !name.trim() ? 'Enter the group name.' : null} hintTone="error">
            <input id="group-name" className="crm-input" value={name} maxLength={100} onChange={(event) => setName(event.target.value)} aria-invalid={tried && !name.trim()} autoComplete="off" />
          </Field>
          <Field hint={tried && !parent ? 'Choose the parent group.' : null} hintTone="error">
            <SearchableSelect label="Parent group" required value={parent} onChange={setParent} placeholder="Choose a group" hasError={tried && !parent}
              options={parents.map((item) => ({ value: item.id, label: groupLabel(groups, item.id) }))} />
          </Field>
        </div>
      </div>
    </FormModal>
  )
}
