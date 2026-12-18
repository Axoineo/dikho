import { useState } from 'react'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, Field, FormModal, Segmented } from '../../components/crm/CrmUi'
import { formToItem, GST_RATES, ITEM_NAME_MAX, itemProblems, itemToForm, KINDS, newItem, unitLabel } from '../../lib/itemRecord'
import { saveItem } from '../items/itemApi'
import { errorText } from '../parties/partyApi'

/** A new item with what an order needs of it, without leaving the order. */
export default function QuickItem({ kind, catalogue, onClose, onSaved }) {
  const { ledgers, units, itemGroups } = catalogue
  const [form, setForm] = useState(() => ({ ...itemToForm(null), ...newItem({ groups: itemGroups, units, ledgers }), kind: 'service' }))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const problems = itemProblems(form)
  const shown = tried ? problems : {}
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const byNature = (nature) => ledgers.filter((ledger) => ledger.active && ledger.nature === nature).map((ledger) => ({ value: ledger.id, label: ledger.name }))
  const priceLabel = kind.price === 'sale_price' ? 'Sale price' : 'Purchase price'

  async function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError('')
    try {
      onSaved(await saveItem(null, formToItem(form)))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }
  const text = (name) => ({ id: `quick-item-${name}`, className: 'crm-input', value: form[name], autoComplete: 'off', 'aria-invalid': Boolean(shown[name]), onChange: (event) => put({ [name]: event.target.value }) })
  const ledger = (name, label, nature) => (
    <Field hint={shown[name]} hintTone="error">
      <SearchableSelect label={label} required value={form[name]} options={byNature(nature)} placeholder="Choose a ledger" hasError={Boolean(shown[name])} onChange={(id) => put({ [name]: id })} />
    </Field>
  )

  return (
    <FormModal title="New item" subtitle="Add stock, more prices and images on the Items page." onClose={onClose} onSubmit={submit} busy={busy} error={error} submitLabel="Add item">
      <div className="crm-form-section">
        <div className="crm-grid">
          <Field label="Type"><Segmented label="Type" value={form.kind} options={KINDS} onChange={(value) => put({ kind: value })} /></Field>
          <Field label="Name" htmlFor="quick-item-name" required hint={shown.name} hintTone="error"><input {...text('name')} maxLength={ITEM_NAME_MAX} /></Field>
          <Field hint={shown.unit_id} hintTone="error">
            <SearchableSelect label="Unit" required value={form.unit_id} options={units.map((unit) => ({ value: unit.id, label: unitLabel(unit) }))} placeholder="Choose a unit" hasError={Boolean(shown.unit_id)} onChange={(id) => put({ unit_id: id })} />
          </Field>
          <Field label="GST rate" htmlFor="quick-item-gst" required hint={shown.gst} hintTone="error">
            <select id="quick-item-gst" className="crm-select" value={form.gst} aria-invalid={Boolean(shown.gst)} onChange={(event) => put({ gst: event.target.value })}>
              <option value="" disabled>Choose</option>
              {GST_RATES.map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
            </select>
          </Field>
          <Field label="HSN/SAC code" htmlFor="quick-item-hsn_code" hint={shown.hsn_code} hintTone="error"><input {...text('hsn_code')} inputMode="numeric" maxLength={8} /></Field>
          <Field label={priceLabel} htmlFor="quick-item-price" hint={shown[`0.${kind.price}`]} hintTone="error">
            <input id="quick-item-price" className="crm-input" inputMode="decimal" maxLength={20} autoComplete="off" value={form.prices[0][kind.price]} onChange={(event) => put({ prices: [{ ...form.prices[0], [kind.price]: event.target.value }, form.prices[1]] })} />
          </Field>
          <Field label="Price"><CheckToggle checked={form[kind.withGst]} onChange={(on) => put({ [kind.withGst]: on })}>Has GST in it</CheckToggle></Field>
          {ledger('income_ledger_id', 'Income ledger', 'income')}
          {ledger('expense_ledger_id', 'Expense ledger', 'expense')}
        </div>
      </div>
    </FormModal>
  )
}
