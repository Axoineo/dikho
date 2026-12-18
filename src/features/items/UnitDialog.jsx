import { useState } from 'react'
import { SearchableSelect } from '../../components/SearchableSelect'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { standardUnits, unitLabel, unitProblems } from '../../lib/itemRecord'
import { errorText } from '../parties/partyApi'
import { saveUnit } from './itemApi'

/** Adds a unit, or changes `unit`. */
export default function UnitDialog({ units, unit, onClose, onSaved }) {
  const [form, setForm] = useState({ name: unit?.name || '', code: unit?.code || '', gst_unit_id: unit?.gst_unit_id ?? null })
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const problems = unitProblems(form)
  const shown = tried ? problems : {}

  async function submit(event) {
    event.preventDefault()
    // Opened from the item form, which must not be sent too.
    event.stopPropagation()
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError('')
    try {
      onSaved(await saveUnit(unit?.id ?? null, { name: form.name.trim(), code: form.code.trim(), gst_unit_id: form.gst_unit_id }))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }

  const input = (key, label, longest, hint) => (
    <Field label={label} htmlFor={`unit-${key}`} required hint={shown[key] || hint} hintTone={shown[key] ? 'error' : undefined}>
      <input id={`unit-${key}`} className="crm-input" value={form[key]} maxLength={longest} autoComplete="off" aria-invalid={Boolean(shown[key])} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
    </Field>
  )

  return (
    <FormModal title={unit ? 'Edit unit' : 'New unit'} onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel={unit ? 'Save changes' : 'Add unit'}>
      <div className="crm-form-section">
        <div className="crm-grid">
          {input('name', 'Unit name', 100)}
          {input('code', 'Unit code', 20, 'Short, as it is printed: PCS')}
          <Field hint={shown.gst_unit_id || 'What GST returns call it'} hintTone={shown.gst_unit_id ? 'error' : undefined}>
            <SearchableSelect label="For GST" required value={form.gst_unit_id} onChange={(gst_unit_id) => setForm({ ...form, gst_unit_id })} placeholder="Choose a standard unit" hasError={Boolean(shown.gst_unit_id)}
              options={standardUnits(units).map((item) => ({ value: item.id, label: unitLabel(item) }))} />
          </Field>
        </div>
      </div>
    </FormModal>
  )
}
