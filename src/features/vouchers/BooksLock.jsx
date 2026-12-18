import { useState } from 'react'
import { useAccess } from '../../lib/access'
import { formatDisplayDate } from '../../lib/format'
import { Icon } from '../../components/Icon'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { errorText } from '../parties/partyApi'
import { setLock } from './voucherApi'

/** Says up to when entries are locked, and lets those who may change it do so. */
export default function BooksLock({ until, onChanged }) {
  const { can } = useAccess()
  const [open, setOpen] = useState(false)
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const mayLock = can('books.lock')
  if (!until && !mayLock) return null

  async function submit(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await setLock(date)
      setOpen(false)
      onChanged(date || null)
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setBusy(false)
  }

  return (
    <div className="crm-books-lock">
      <Icon name="shield" size={15} />
      <span>{until ? `Entries are locked up to ${formatDisplayDate(until)}.` : 'No entries are locked.'}</span>
      {mayLock && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={() => { setDate(until || ''); setError(''); setOpen(true) }}>Change lock</button>}
      {open && (
        <FormModal title="Lock entries" subtitle="Nothing dated on or before this day can be added, changed or deleted." onClose={() => setOpen(false)} onSubmit={submit} busy={busy} error={error} submitLabel={date ? 'Lock' : 'Remove the lock'}>
          <div className="crm-form-section">
            <Field label="Locked up to" htmlFor="books-lock" hint="Leave it empty to lock nothing.">
              <input id="books-lock" type="date" className="crm-input" value={date} onChange={(event) => setDate(event.target.value)} />
            </Field>
          </div>
        </FormModal>
      )}
    </div>
  )
}
