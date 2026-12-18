import { useState } from 'react'
import { FormModal } from '../../components/crm/CrmUi'
import { AddressFields } from '../../components/crm/PartyFields'
import { addressOf, orderAddressProblems } from '../../lib/orderRecord'

const EMPTY = { address_line1: '', address_line2: '', city: '', state: '', pincode: '', country: 'India' }

/** One address of an order, for this order only. `saved` are those of the client or vendor; `same` empties it. */
export default function AddressDialog({ title, address, saved, same, onClose, onApply }) {
  const [value, setValue] = useState({ ...EMPTY, ...address })
  const [from, setFrom] = useState(null)
  const [tried, setTried] = useState(false)
  const problems = orderAddressProblems(value)
  const apply = (event) => {
    event.preventDefault()
    event.stopPropagation()
    setTried(true)
    if (!Object.keys(problems).length) onApply(addressOf(value), from)
  }
  return (
    <FormModal title={title} subtitle="For this order only." wide onClose={onClose} onSubmit={apply} submitLabel="Use this address"
      footerActions={same && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => onApply(null, null)}>{same}</button>}>
      <div className="crm-form-section">
        {saved.length > 1 && (
          <div className="crm-field">
            <label htmlFor="order-address-saved">Saved addresses</label>
            <select id="order-address-saved" className="crm-select" value={from?.id ?? ''} onChange={(event) => { const chosen = saved.find((item) => String(item.id) === event.target.value); setFrom(chosen); setValue({ ...EMPTY, ...chosen.address }) }}>
              <option value="" disabled>Choose one to fill in</option>
              {saved.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
          </div>
        )}
        <AddressFields id="order-address" value={value} problems={tried ? problems : {}} onChange={(changes) => setValue((current) => ({ ...current, ...changes }))} />
      </div>
    </FormModal>
  )
}
