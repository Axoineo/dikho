import { useState } from 'react'

/** Callers pass only available columns. Browser preferences can never add fields. */
export function useRecordColumns({ store, columns, standard, locked, setFilters, setSort }) {
  const [shown, setShown] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(store))
      if (Array.isArray(saved)) return columns.map(({ key }) => key).filter((key) => key === locked || saved.includes(key))
    } catch { /* Use the standard set when storage is unavailable. */ }
    return standard
  })

  function applyColumns(keys) {
    setShown(keys)
    try { localStorage.setItem(store, JSON.stringify(keys)) } catch { /* Keep the choice for this visit. */ }
    // Hidden fields should never keep filtering the displayed rows.
    setFilters((old) => ({ ...old, columns: Object.fromEntries(Object.entries(old.columns).filter(([key]) => keys.includes(key))) }))
    setSort((old) => old && !['state', 'active', ...keys].includes(old.column) ? null : old)
  }
  return { shown, applyColumns }
}
