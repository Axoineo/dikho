import { useState } from 'react'
import { Field, FormModal } from '../../components/crm/CrmUi'
import { AddressFields } from '../../components/crm/PartyFields'
import { CLIENT } from '../../lib/clientRecord'
import { cleanCode, NAME_MAX, partyProblems, partyToForm } from '../../lib/partyRecord'
import { VENDOR } from '../../lib/vendorRecord'
import { errorText, saveParty } from '../parties/partyApi'

/** A new client or vendor with what an order needs, without leaving the order. */
export default function QuickParty({ party, onClose, onSaved }) {
  const kind = party === 'client' ? CLIENT : VENDOR
  const [form, setForm] = useState(() => partyToForm(null, kind))
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const gstin = cleanCode(form.gstin, 15)
  const sent = { ...form, registration: gstin ? 'Registered' : 'Unregistered' }
  const problems = partyProblems(sent, null, kind)
  // A purchase order points at an address, so a vendor needs one.
  if (party === 'vendor' && !form.address_line1.trim() && !form.city.trim() && !form.state) problems.address_line1 = 'Enter the address.'
  const shown = tried ? problems : {}
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))

  async function submit(event) {
    event.preventDefault()
    event.stopPropagation()
    setTried(true)
    if (Object.keys(problems).length) return
    setBusy(true)
    setError('')
    try {
      onSaved(await saveParty(kind, sent, null))
    } catch (problem) {
      console.error(problem)
      setError(errorText(problem))
      setBusy(false)
    }
  }
  const text = (name, length) => ({ id: `quick-party-${name}`, className: 'crm-input', value: form[name], maxLength: length, autoComplete: 'off', 'aria-invalid': Boolean(shown[name]), onChange: (event) => put({ [name]: name === 'gstin' ? cleanCode(event.target.value, 15) : event.target.value }) })
  const label = (name, words) => ({ label: words, htmlFor: `quick-party-${name}`, hint: shown[name], hintTone: 'error' })
  const other = Object.entries(shown).find(([name]) => !['company_name', 'gstin', 'contact_person', 'contact', 'address_line1', 'address_line2', 'city', 'state', 'pincode', 'country'].includes(name))

  return (
    <FormModal title={`New ${party}`} subtitle={`Everything else can be added on the ${kind.many} page.`} wide onClose={onClose} onSubmit={submit} busy={busy} error={error || (other ? other[1] : '')} submitLabel={`Add ${party}`}>
      <div className="crm-form-section">
        <div className="crm-grid crm-grid--4" style={{ marginBottom: 14 }}>
          <Field {...label('company_name', 'Company name')} required className="crm-span-2"><input {...text('company_name', NAME_MAX)} /></Field>
          <Field {...label('gstin', 'GSTIN')}><input {...text('gstin', 18)} /></Field>
          <Field {...label('contact_person', 'Contact person')}><input {...text('contact_person', 100)} /></Field>
        </div>
        <AddressFields id="quick-party-address" value={form} problems={shown} onChange={put} />
      </div>
    </FormModal>
  )
}
