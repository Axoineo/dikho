import { useState } from 'react'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { isPurchase, ROUND_METHODS, TERMS_MAX, TITLE_MAX } from '../../lib/orderRecord'
import { errorText } from '../parties/partyApi'
import { saveOrderSettings } from './orderApi'

/** What every new order of this kind starts with. */
export default function OrderSettings({ kind, settings, banks, onClose, onSaved }) {
  const [form, setForm] = useState({ title: settings.title, terms: settings.terms, contact_line: settings.contact_line, round_method: settings.round_method, bank_ledger_id: settings.bank_ledger_id })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  async function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    if (!form.title.trim()) { setError('Enter the title.'); return }
    setBusy(true)
    setError('')
    try {
      onSaved(await saveOrderSettings(kind, { ...form, title: form.title.trim(), terms: form.terms.trim(), contact_line: form.contact_line.trim() }))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }
  return (
    <FormModal title={`${kind.title}: settings`} subtitle={`New ${kind.many} start with this. Those that exist stay as they are.`} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <div className="crm-form-section">
        <div className="crm-grid">
          <Field label="Title on the PDF" htmlFor="order-settings-title" required><input id="order-settings-title" className="crm-input" maxLength={TITLE_MAX} value={form.title} onChange={(event) => put({ title: event.target.value })} /></Field>
          <Field label="Rounding" htmlFor="order-settings-round">
            <select id="order-settings-round" className="crm-select" value={form.round_method} onChange={(event) => put({ round_method: event.target.value })}>
              {ROUND_METHODS.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}
            </select>
          </Field>
          <Field label="Phone and email on the PDF" htmlFor="order-settings-contact" className="crm-span-2"><input id="order-settings-contact" className="crm-input" maxLength={200} value={form.contact_line} onChange={(event) => put({ contact_line: event.target.value })} /></Field>
          {!isPurchase(kind) && (
            <Field label="Bank account on the PDF" htmlFor="order-settings-bank" className="crm-span-2" hint={banks.length ? null : 'Add a bank account on the Ledgers page first.'}>
              <select id="order-settings-bank" className="crm-select" value={form.bank_ledger_id ?? ''} onChange={(event) => put({ bank_ledger_id: event.target.value ? Number(event.target.value) : null })}>
                <option value="">None</option>
                {banks.filter((bank) => bank.active || bank.id === form.bank_ledger_id).map((bank) => <option key={bank.id} value={bank.id}>{bank.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Terms and conditions" htmlFor="order-settings-terms" className="crm-span-2"><textarea id="order-settings-terms" className="crm-input crm-textarea" rows={8} maxLength={TERMS_MAX} value={form.terms} onChange={(event) => put({ terms: event.target.value })} /></Field>
        </div>
      </div>
    </FormModal>
  )
}
