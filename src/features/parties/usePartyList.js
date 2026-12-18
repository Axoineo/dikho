import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { capital, formatCount } from '../../lib/format'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { errorText, exportedParties, fetchParty, listParties, setPartiesStatus } from './partyApi'

export const PAGE_SIZES = [25, 50, 100]

// How each list was left: its search, order, page and the row that was open. Coming back
// from a form finds it the same; opening it from the menu starts afresh.
const left = new Map()
const keep = (kind, changes) => left.set(kind.many, { ...left.get(kind.many), ...changes })
function useLeft(kind) {
  const { state } = useLocation()
  const type = useNavigationType()
  return useState(() => (state?.back || (type === 'POP' && !state?.open) ? left.get(kind.many) : null) || {})[0]
}

/**
 * What a list is narrowed by: { search, filters }, empty in `none`. `typed` is what the
 * boxes hold; `applied` follows a moment after the last change and is what the list shows.
 */
export function useCriteria(kind, none) {
  const { criteria = none } = useLeft(kind)
  const [typed, setTyped] = useState(criteria)
  const [applied, setApplied] = useState(criteria)
  useEffect(() => {
    keep(kind, { criteria: typed })
    const timer = setTimeout(() => setApplied(typed), 250)
    return () => clearTimeout(timer)
  }, [kind, typed])
  return {
    typed,
    applied,
    setSearch: (search) => setTyped((current) => ({ ...current, search })),
    setFilters: (changes) => setTyped((current) => ({ ...current, filters: { ...current.filters, ...changes } })),
    /** Without waiting: for a button, where nothing more will be typed. */
    set(criteria) { setTyped(criteria); setApplied(criteria) },
  }
}

/**
 * The list of one kind, and all that can be done to its rows, for ./PartyPage.jsx.
 * - `request`, kept the same while nothing changes: { columns, exported, narrow } as
 *   listParties() and exportedParties() take them, { nothing: true } when no row can
 *   match, or null while that is not known yet.
 * - `workbook(rows)` turns rows into what downloadXlsx() writes.
 * - `onChanged()`, when given, runs after something was imported or deleted.
 * The form (./PartyFormPage.jsx) comes back here with { back, open, notice } in the route's
 * state: the list as it was left, the row to open, and what to say.
 */
export function usePartyList({ kind, request, workbook, onChanged }) {
  const navigate = useNavigate()
  const { state: sent, pathname } = useLocation()
  const start = useLeft(kind)
  const { can } = useAccess()
  useSettings()
  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [sort, setSort] = useState(start.sort || null)
  // A page number belongs to the request it was chosen in: the next one starts at page 1.
  const [place, setPlace] = useState({ request, page: start.page || 1 })
  const page = place.request === request ? place.page : 1
  const [pageSize, setPageSize] = useState(() => preferredPageSize(PAGE_SIZES))
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [checked, setChecked] = useState(() => new Set())
  const [selected, setSelected] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const [importing, setImporting] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState(sent?.notice || '')
  const [toOpen] = useState(sent?.open || start.open)

  const may = Object.fromEntries(['create', 'edit', 'delete', 'export'].map((what) => [what, can(`${kind.many}.${what}`)]))
  const setPage = useCallback((next) => setPlace({ request, page: next }), [request])
  const reload = () => setReloadKey((key) => key + 1)
  const counted = (count) => (count === 1 ? kind.one : kind.many)

  useEffect(() => {
    if (!request) return undefined
    let cancelled = false
    setLoading(true)
    setError('')
    setChecked(new Set())
    const from = (page - 1) * pageSize
    Promise.resolve(request.nothing ? { rows: [], total: 0 } : listParties(kind, request, sort, from, from + pageSize - 1))
      .then((answer) => {
        if (cancelled) return
        setRows(answer.rows)
        setTotal(answer.total)
      })
      .catch((problem) => {
        if (cancelled) return
        console.error(problem)
        // The count stays, so that trying again comes back to the same page.
        setRows([])
        setError(errorText(problem))
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [kind, request, sort, page, pageSize, reloadKey])

  useEffect(() => {
    if (!toOpen) return undefined
    let stale = false
    // One that is gone by now is simply not opened.
    fetchParty(kind, toOpen).then((row) => { if (!stale) setSelected(row) }, (problem) => console.warn(problem))
    return () => { stale = true }
  }, [kind, toOpen])
  // Said once: not again when this page is reloaded.
  useEffect(() => { if (sent) navigate(pathname, { replace: true, state: null }) }, [sent, pathname, navigate])
  useEffect(() => { keep(kind, { sort, page, open: selected?.id }) }, [kind, sort, page, selected?.id])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // Deleting can shrink the list under the current page.
  useEffect(() => { if (!loading && page > totalPages) setPage(totalPages) }, [loading, page, totalPages, setPage])

  async function changeStatus(ids, active) {
    setActionError('')
    const word = active ? 'active' : 'inactive'
    const before = new Map(rows.map((row) => [row.id, row.status]))
    const put = (statusOf, which) => {
      const apply = (row) => (row && which.includes(row.id) ? { ...row, status: statusOf(row.id) } : row)
      setRows((current) => current.map(apply))
      setSelected(apply)
    }
    put(() => (active ? 1 : 0), ids)
    let changed = []
    try {
      changed = await setPartiesStatus(kind, ids, active ? 1 : 0)
      const refused = ids.length - changed.length
      if (refused) setActionError(`${refused === 1 ? `One ${kind.one}` : `${refused} ${kind.many}`} could not be changed. You may not have permission to edit ${refused === 1 ? 'it' : 'them'}.`)
      else setNotice(ids.length === 1 ? `${capital(kind.one)} is now ${word}` : `${formatCount(ids.length)} ${kind.many} are now ${word}`)
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    put((id) => before.get(id), ids.filter((id) => !changed.includes(id) && before.has(id)))
    setChecked(new Set())
  }

  function afterDeleted(ids) {
    if (!ids.length) return
    setSelected((current) => (ids.includes(current?.id) ? null : current))
    setNotice(ids.length === 1 ? `${capital(kind.one)} deleted` : `${formatCount(ids.length)} ${kind.many} deleted`)
    reload()
    onChanged?.()
  }

  /** The ticked rows, or with `ids` null everything the search and filters match. */
  async function exportList(ids) {
    setActionError('')
    setExporting(true)
    try {
      const [{ downloadXlsx }, found] = await Promise.all([import('../../lib/xlsx.js'), exportedParties(kind, request, sort, ids)])
      downloadXlsx(`${capital(kind.many)} ${new Date().toLocaleDateString('en-CA')}.xlsx`, await workbook(found))
      setNotice(`${formatCount(found.length)} ${counted(found.length)} exported`)
      setChecked(new Set())
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    setExporting(false)
  }

  return {
    kind, may, rows, total, loading, error, actionError, reload, notice, setNotice,
    sort, onSort: (next) => { setSort(next); setPage(1) },
    page, setPage, totalPages, pageSize, setPageSize: (size) => { setPageSize(size); setPage(1) },
    ticked: rows.filter((row) => checked.has(row.id)),
    isTicked: (row) => checked.has(row.id),
    tick: (ids, on) => setChecked((current) => {
      const next = new Set(current)
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
      return next
    }),
    clearTicks: () => setChecked(new Set()),
    selected, setSelected,
    startNew: () => navigate(`/${kind.many}/new`), openEdit: (row) => navigate(`/${kind.many}/${row.id}`),
    deleting, setDeleting, afterDeleted,
    importing, setImporting, afterImported: () => { reload(); onChanged?.() },
    exporting, exportList, changeStatus,
  }
}
