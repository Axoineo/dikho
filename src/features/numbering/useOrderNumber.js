import { useEffect, useState } from 'react'
import { isGiven, numberProblem } from '../../lib/numberSeries'
import { errorText, isOldDatabase } from '../parties/partyApi'
import { fetchSeries, nextNumber } from './numberingApi'

/**
 * The number of an order in its form. `order` is the saved order, or null for a new one;
 * `form` holds order_number, which is what people typed before there were series and
 * still type when an order has none.
 */
export function useOrderNumber({ document, order, form }) {
  const isNew = !order
  // null while loading; [] when the database does not know series yet.
  const [all, setAll] = useState(null)
  const [error, setError] = useState('')
  const [chosen, setChosen] = useState(null)
  const [typed, setTyped] = useState('')
  const [next, setNext] = useState(null)
  const [round, setRound] = useState(0)

  useEffect(() => {
    let cancelled = false
    fetchSeries()
      .then((rows) => { if (!cancelled) { setAll(rows); setError('') } })
      .catch((problem) => {
        if (cancelled) return
        if (isOldDatabase(problem)) { setAll([]); return }
        console.error(problem)
        setError(errorText(problem))
      })
    return () => { cancelled = true }
  }, [round])

  const own = (all || []).filter((row) => row.document === document)
  const active = own.filter((row) => row.active)
  const series = isNew ? active.find((row) => row.id === chosen) || active.find((row) => row.is_default) || null : own.find((row) => row.id === order.number_series_id) || null
  // A change of these gives another number; `updated_at` changes when the series is edited.
  const ask = isNew && series ? `${series.id} ${series.updated_at} ${form.order_date}` : ''

  useEffect(() => {
    if (!ask) return undefined
    let cancelled = false
    setNext(null)
    const [id] = ask.split(' ')
    nextNumber(Number(id), form.order_date)
      .then((found) => { if (!cancelled) setNext(found) })
      // Only the preview is missing: the database still gives the number when the order is saved.
      .catch((problem) => { console.error(problem); if (!cancelled) setNext({ failed: true }) })
    return () => { cancelled = true }
    // `ask` stands for the series and the date.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ask])

  return {
    isNew, all: all || [], active, series, next, typed, setTyped, error,
    loading: all === null && !error,
    retry: () => setRound((value) => value + 1),
    choose(id) { setChosen(id); setTyped('') },
    /** Takes in a series that was added or changed from the form. */
    adopt(row) { setAll((rows) => [...(rows || []).filter((item) => item.id !== row.id), row]); if (row.active) setChosen(row.id) },
    locked: !isNew && (isGiven(series) || Boolean(order.number_series_id && all === null)),
    problem() {
      if (isNew && error) return 'The number series could not be loaded. Try again.'
      if (isNew && all === null) return 'Wait until the number series is loaded.'
      if (isNew && series) return numberProblem(series, typed)
      return form.order_number.trim() ? '' : 'Enter the number.'
    },
    /** The columns of the order that hold its number. */
    columns() {
      if (!isNew || !series) return { order_number: form.order_number.trim() }
      return { number_series_id: series.id, number_body: isGiven(series) ? null : typed.trim() || null, order_number: null }
    },
  }
}
