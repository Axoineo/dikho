import { useState } from 'react'
import { CheckToggle, FormModal, FormSection, SearchField } from '../../components/crm/CrmUi'

/** Which columns the list shows. `locked` is the one that always stays. */
export default function ColumnsDialog({ columns, shown, standard, locked, onClose, onApply }) {
  const [chosen, setChosen] = useState(() => new Set(shown))
  const [search, setSearch] = useState('')
  const free = columns.filter((column) => column.key !== locked)
  const found = free.filter((column) => column.head.toLowerCase().includes(search.trim().toLowerCase()))
  const every = free.every((column) => chosen.has(column.key))
  const toggle = (key, on) => setChosen((old) => {
    const next = new Set(old)
    if (on) next.add(key)
    else next.delete(key)
    return next
  })
  return (
    <FormModal title="Columns" onClose={onClose} submitLabel="Apply"
      onSubmit={(event) => { event.preventDefault(); onApply(columns.filter((column) => column.key === locked || chosen.has(column.key)).map((column) => column.key)) }}
      footerActions={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => setChosen(new Set(standard))}>Standard columns</button>}>
      <FormSection>
        <SearchField value={search} onChange={setSearch} placeholder="Search columns" label="Search columns" />
        <div className="crm-columns">
          {!search.trim() && <CheckToggle checked={every} onChange={(on) => setChosen(new Set(on ? columns.map((column) => column.key) : [locked]))}>Select all</CheckToggle>}
          {found.map((column) => <CheckToggle key={column.key} checked={chosen.has(column.key)} onChange={(on) => toggle(column.key, on)}>{column.head}</CheckToggle>)}
          {!found.length && <p className="crm-section-note">No column has that name.</p>}
        </div>
      </FormSection>
    </FormModal>
  )
}
