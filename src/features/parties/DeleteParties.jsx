import { useState } from 'react'
import { isActiveStatus } from '../../lib/status'
import { ConfirmDialog } from '../../components/crm/CrmUi'
import { deleteParties, errorText } from './partyApi'

/**
 * Asks, deletes, then says which rows were kept and why. `onDeleted(ids)` runs for
 * those that are gone; `onMakeInactive(ids)`, when given, is offered for the ones
 * that were kept.
 */
export default function DeleteParties({ kind, rows, onDeleted, onMakeInactive, onClose }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [kept, setKept] = useState(null)
  const single = rows.length === 1

  async function confirm() {
    setBusy(true)
    setError('')
    try {
      const result = await deleteParties(kind, rows.map((row) => row.id))
      onDeleted(result.deleted)
      if (result.kept.length) setKept(result.kept)
      else onClose()
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
    }
    setBusy(false)
  }

  if (kept) {
    const active = kept.filter(({ id }) => isActiveStatus(rows.find((row) => row.id === id)?.status)).map(({ id }) => id)
    return (
      <ConfirmDialog
        title={kept.length === 1 ? `${kept[0].name} was not deleted` : `${kept.length} ${kind.many} were not deleted`}
        cancelLabel="Close"
        confirmLabel="Make inactive"
        onConfirm={onMakeInactive && active.length ? () => { onMakeInactive(active); onClose() } : null}
        onClose={onClose}
      >
        {kept.length === 1 ? <p>{kept[0].reason}</p> : <ul>{kept.map((item) => <li key={item.id}><strong>{item.name}:</strong> {item.reason}</li>)}</ul>}
      </ConfirmDialog>
    )
  }

  return (
    <ConfirmDialog
      danger
      title={single ? `Delete ${rows[0].company_name || `this ${kind.one}`}?` : `Delete ${rows.length} ${kind.many}?`}
      confirmLabel={single ? `Delete ${kind.one}` : `Delete ${rows.length} ${kind.many}`}
      busy={busy}
      busyLabel="Deleting…"
      error={error}
      onConfirm={confirm}
      onClose={onClose}
    >
      <p>{single ? 'Its' : 'Their'} addresses, opening balance and documents are deleted too. This cannot be undone.</p>
      <p>A {kind.one} with {kind.orders} is kept.</p>
    </ConfirmDialog>
  )
}
