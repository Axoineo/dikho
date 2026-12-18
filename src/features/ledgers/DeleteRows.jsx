import { useState } from 'react'
import { ConfirmDialog } from '../../components/crm/CrmUi'
import { formatCount } from '../../lib/format'
import { errorText } from '../parties/partyApi'

/** Asks, deletes with `remove(rows)`, and then says which ones stayed and why. */
export default function DeleteRows({ noun, rows, remove, onClose, onDeleted }) {
  const [busy, setBusy] = useState(false)
  const [kept, setKept] = useState(null)
  const what = rows.length === 1 ? /^\d/.test(rows[0].name) ? `${noun} ${rows[0].name}` : `"${rows[0].name}"` : `${formatCount(rows.length)} ${noun}s`

  async function confirm() {
    setBusy(true)
    let answer
    try {
      answer = await remove(rows)
    } catch (problem) {
      console.error(problem)
      answer = { deleted: [], kept: rows.map(({ id, name }) => ({ id, name, reason: errorText(problem) })) }
    }
    setBusy(false)
    onDeleted(answer.deleted)
    if (answer.kept.length) setKept(answer.kept)
    else onClose()
  }

  if (kept) {
    return (
      <ConfirmDialog title={kept.length === 1 ? `One ${noun} was not deleted` : `${formatCount(kept.length)} ${noun}s were not deleted`} cancelLabel="Close" onClose={onClose}>
        {kept.slice(0, 10).map((item) => <p key={item.id}><strong>{item.name}</strong>: {item.reason}</p>)}
        {kept.length > 10 && <p>And {formatCount(kept.length - 10)} more.</p>}
      </ConfirmDialog>
    )
  }
  return (
    <ConfirmDialog title={`Delete ${what}?`} danger busy={busy} busyLabel="Deleting…" confirmLabel="Delete" onConfirm={confirm} onClose={onClose}>
      <p>This cannot be undone. Anything already in use stays.</p>
    </ConfirmDialog>
  )
}
