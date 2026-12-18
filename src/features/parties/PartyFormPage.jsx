// /clients/new, /clients/:id, /vendors/new and /vendors/:id.
import { useEffect, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { capital } from '../../lib/format'
import { Toast } from '../../components/crm/CrmUi'
import { FormLoading } from '../../components/crm/FormPage'
import { partyOf } from '../../lib/ledgerRecord'
import { fetchGroups, fetchPartyGroup } from '../ledgers/ledgerApi'
import DeleteParties from './DeleteParties'
import { errorText, fetchParty, isOldDatabase } from './partyApi'
import { PartyForm } from './PartyForm'
import { usePartyForm } from './usePartyForm'

/** The groups this kind can be in, and the one it is in. Null before the ledgers migration. */
async function fetchBooks(kind, id) {
  try {
    const [all, groupId] = await Promise.all([fetchGroups(), id ? fetchPartyGroup(kind, id) : null])
    const groups = all.filter((group) => partyOf(group) === kind.one)
    return { groups, groupId: groupId ?? groups.find((group) => !group.parent_id)?.id }
  } catch (problem) {
    if (isOldDatabase(problem)) return null
    throw problem
  }
}

/**
 * `Cards` are the cards of this kind's form; they get what usePartyForm() returns.
 * Whoever sends someone here may say in the route's state where Back leads (`from`), and
 * what a new one starts with (`name`, `groupId`).
 */
export default function PartyFormPage({ kind, Cards }) {
  const { id } = useParams()
  const { can } = useAccess()
  const navigate = useNavigate()
  const { state } = useLocation()
  const list = `/${kind.many}`
  const back = state?.from || list
  const may = can(`${kind.many}.${id ? 'edit' : 'create'}`)
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // Each "Save and new" starts a fresh form.
  const [round, setRound] = useState({ key: 0, start: state })
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!may) return undefined
    let cancelled = false
    setLoaded(null)
    setError('')
    // Always from the database: saving replaces the whole record, so the form must start
    // from what is there now, not from what a list loaded a while ago.
    Promise.all([id ? fetchParty(kind, id) : null, fetchBooks(kind, id)])
      .then(([row, books]) => { if (!cancelled) setLoaded({ row, books }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [kind, id, may, attempt])

  // Whoever may only look gets the list, with this one opened beside it.
  if (!may) return <Navigate to={list} replace state={id ? { open: Number(id) } : null} />
  if (!loaded) return <FormLoading title={id ? `Edit ${kind.one}` : `New ${kind.one}`} error={error} onRetry={() => setAttempt(attempt + 1)} onBack={() => navigate(back)} />

  function afterSaved(saved, again, groupId) {
    if (again) {
      // The next one is often in the same group.
      setRound({ key: round.key + 1, start: { groupId } })
      setNotice(`${saved.company_name} added`)
      return
    }
    navigate(back, { state: id ? { back: true, notice: `${capital(kind.one)} saved` } : { open: saved.id, notice: `${saved.company_name} added` } })
  }

  return (
    <>
      <Form key={`${id || 'new'}-${round.key}`} kind={kind} Cards={Cards} row={loaded.row} books={loaded.books} start={round.start}
        onBack={() => navigate(back, { state: { back: true } })} onSaved={afterSaved}
        onDeleted={() => navigate(back, { state: { back: true, notice: `${capital(kind.one)} deleted` } })}
        onGroupAdded={(group) => setLoaded({ ...loaded, books: { ...loaded.books, groups: [...loaded.books.groups, group].sort((a, b) => a.name.localeCompare(b.name)) } })} />
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )
}

function Form({ kind, Cards, row, books, start, onBack, onSaved, onDeleted, onGroupAdded }) {
  const { can } = useAccess()
  const party = usePartyForm({ kind, row, books, start, onSaved })
  const [deleting, setDeleting] = useState(false)
  return (
    <>
      <PartyForm party={party} onBack={onBack} onGroupAdded={onGroupAdded} onDelete={row && can(`${kind.many}.delete`) ? () => setDeleting(true) : null}>
        <Cards party={party} />
      </PartyForm>
      {deleting && <DeleteParties kind={kind} rows={[row]} onClose={() => setDeleting(false)} onDeleted={(ids) => { if (ids.length) onDeleted() }} />}
    </>
  )
}
