import { useMemo } from 'react'
import { countViews } from '../../components/crm/countViews'
import { narrowOrders, sortOrders } from '../../lib/orderRecord'

// Presentation only. The original full column definitions still drive exports.
const WIDTHS = { order_number: 132, company: 146, order_date: 104, sub_total: 116, tax_total: 100, total: 118, settled: 102, due: 106, valid_until: 102 }
export function documentColumns(columns, standard) {
  return columns.map((column) => ({
    ...column,
    width: WIDTHS[column.key] || column.width,
    standard: standard ? standard.includes(column.key) : column.standard,
  }))
}

export const defaultPeriod = { value: 'year', from: '', to: '' }

export function useDocumentRows({ rows, allColumns, shown, filters, day, states, stateOf, sort }) {
  const columns = useMemo(() => allColumns.filter((column) => shown.includes(column.key)), [allColumns, shown])
  // Keep GSTIN and title searchable when the compact defaults omit their columns.
  const candidates = useMemo(() => narrowOrders(rows, { ...filters, state: '' }, allColumns, day), [rows, filters, allColumns, day])
  const counts = useMemo(() => countViews(candidates, (row) => stateOf(row, day)), [candidates, stateOf, day])
  const matching = useMemo(() => {
    const found = filters.state ? candidates.filter((row) => stateOf(row, day) === filters.state) : candidates
    if (sort?.column !== 'state') return sortOrders(found, sort, columns, day)
    const order = states.map((item) => item.value)
    const rank = (row) => order.indexOf(stateOf(row, day))
    return sortOrders(found, null, columns, day).sort((a, b) => (rank(a) - rank(b)) * (sort.ascending ? 1 : -1))
  }, [candidates, columns, day, filters.state, sort, states, stateOf])
  return { columns, counts, matching }
}
