// Form pieces for a company we deal with: a phone with its country code, an
// address, further addresses as cards, an opening balance bill by bill, and
// documents. Used by the client and vendor forms (src/features/parties/PartyForm.jsx).
// Styles: ./crm.css.
import { useId, useMemo, useRef, useState } from 'react'
import { Country, State } from 'country-state-city'
import { useCitiesOfState } from '../../lib/useCities'
import { addressLine, billPending, cleanCode, openingFromBills } from '../../lib/partyRecord'
import { formatFileSize, formatRupees, signedRupees } from '../../lib/format'
import { isGstinChecksumValid, stateIsoFromGstin } from '../../lib/gstin'
import { indianStateName } from '../../lib/places'
import { Icon } from '../Icon'
import { SearchableSelect } from '../SearchableSelect'
import { Field } from './CrmUi'

const byName = (a, b) => a.name.localeCompare(b.name)
const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase()
const COUNTRIES = Country.getAllCountries().sort(byName)
const COUNTRY_OPTIONS = COUNTRIES.map((item) => ({ value: item.name, label: item.name }))

/* ── Phone ─────────────────────────────────────────────────────────────── */

// The countries most numbers are from, then every other code once.
const DIAL_CODES = (() => {
  const first = ['IN', 'AE', 'US', 'GB', 'SG']
  const seen = new Set()
  const codes = []
  for (const item of [...first.map((iso) => Country.getCountryByCode(iso)), ...COUNTRIES]) {
    const code = String(item.phonecode || '').replace(/^\+/, '').split(/[-,/ ]/)[0]
    if (!/^\d{1,4}$/.test(code) || seen.has(code)) continue
    seen.add(code)
    codes.push({ value: code, label: `+${code} ${item.isoCode}` })
  }
  return codes
})()

export function PhoneField({ label, id, dialCode, number, onDialCode, onNumber, problem }) {
  const known = DIAL_CODES.some((code) => code.value === dialCode)
  return (
    <Field label={label} htmlFor={id} hint={problem} hintTone="error">
      <div className="crm-input-group">
        <select className="crm-select is-addon" aria-label={`${label}: country code`} value={dialCode} onChange={(event) => onDialCode(event.target.value)}>
          {!known && <option value={dialCode}>+{dialCode}</option>}
          {DIAL_CODES.map((code) => <option key={code.value} value={code.value}>{code.label}</option>)}
        </select>
        <input id={id} type="tel" inputMode="numeric" className="crm-input crm-mono-input" value={number} aria-invalid={Boolean(problem)}
          onChange={(event) => onNumber(event.target.value.replace(/\D/g, '').slice(0, 15))} />
      </div>
    </Field>
  )
}

/* ── Address ───────────────────────────────────────────────────────────── */

/**
 * The place part of an address. `value` holds address_line1, address_line2,
 * city, state, pincode and country; `onChange` gets the fields that changed.
 * A city can always be typed: the list does not know every town.
 * `checkPin(pincode, city)`, when given, is asked on leaving the PIN code of an Indian
 * address and answers [words, tone]. It is only a hint: it never stops a save.
 */
export function AddressFields({ value, onChange, problems = {}, id, checkPin }) {
  const listId = useId()
  const country = COUNTRIES.find((item) => same(item.name, value.country))
  const isoCode = country?.isoCode || ''
  const states = useMemo(() => State.getStatesOfCountry(isoCode).sort(byName), [isoCode])
  const state = states.find((item) => same(item.name, value.state))
  // The city list is 8 MB, so it waits until someone reaches the field.
  const [wantCities, setWantCities] = useState(false)
  const cities = useCitiesOfState(wantCities ? isoCode : '', state?.isoCode)
  // What was said about one PIN code and city. It goes when either changes.
  const [pinNote, setPinNote] = useState(null)
  const place = `${value.pincode} ${value.city}`
  async function askAboutPin() {
    if (!checkPin || isoCode !== 'IN' || !/^\d{6}$/.test(value.pincode) || !value.city.trim()) return
    setPinNote({ place, words: 'Checking the PIN code…' })
    const [words, tone] = await checkPin(value.pincode, value.city)
    setPinNote((current) => (current?.place === place ? { place, words, tone } : current))
  }
  const pinHint = !problems.pincode && pinNote?.place === place ? { hint: pinNote.words, hintTone: pinNote.tone } : {}
  const text = (name) => ({
    id: `${id}-${name}`,
    className: 'crm-input',
    value: value[name],
    onChange: (event) => onChange({ [name]: event.target.value }),
    'aria-invalid': Boolean(problems[name]),
  })
  const label = (name, words) => ({ label: words, htmlFor: `${id}-${name}`, hint: problems[name], hintTone: 'error' })

  return (
    <div className="crm-grid crm-grid--4">
      <Field {...label('address_line1', 'Address')} className="crm-span-2">
        <input {...text('address_line1')} maxLength={300} />
      </Field>
      <Field {...label('address_line2', 'Address line 2')} className="crm-span-2">
        <input {...text('address_line2')} maxLength={300} />
      </Field>
      <SearchableSelect label="Country" value={country?.name || value.country} options={COUNTRY_OPTIONS} placeholder="Choose"
        onChange={(name) => onChange(same(name, value.country) ? { country: name } : { country: name, state: '', city: '', pincode: '' })} />
      {states.length > 0 ? (
        <SearchableSelect label="State" value={state?.name || value.state} options={states.map((item) => ({ value: item.name, label: item.name }))} placeholder="Choose"
          onChange={(name) => onChange(same(name, value.state) ? { state: name } : { state: name, city: '' })} />
      ) : (
        <Field {...label('state', 'State')}><input {...text('state')} maxLength={100} /></Field>
      )}
      <Field {...label('city', 'City')}>
        <input {...text('city')} maxLength={100} list={listId} autoComplete="off" onFocus={() => setWantCities(true)} />
        <datalist id={listId}>{cities.map((city) => <option key={`${city.name}-${city.latitude}`} value={city.name} />)}</datalist>
      </Field>
      <Field {...label('pincode', isoCode === 'IN' || !country ? 'PIN code' : 'Postal code')} {...pinHint}>
        <input {...text('pincode')} className="crm-input crm-mono-input" inputMode={isoCode === 'IN' ? 'numeric' : 'text'} onBlur={askAboutPin}
          onChange={(event) => onChange({ pincode: isoCode === 'IN' ? event.target.value.replace(/\D/g, '').slice(0, 6) : event.target.value.slice(0, 12) })} />
      </Field>
    </div>
  )
}

/**
 * One further address, closed to a line until it is needed. `lead` sits before
 * the title (which one is in use), `action` after it.
 */
export function AddressCard({ address, kind, fallback, lead, action, startOpen, problems = {}, id, onChange, onRemove }) {
  const [openState, setOpen] = useState(startOpen)
  // A card with a mistake in it cannot be closed over it.
  const open = openState || Object.keys(problems).length > 0
  const title = address.address_name.trim() || address.party_name.trim() || fallback
  const text = (name) => ({
    id: `${id}-${name}`,
    className: 'crm-input',
    value: address[name],
    onChange: (event) => onChange({ [name]: event.target.value }),
    'aria-invalid': Boolean(problems[name]),
  })
  const label = (name, words) => ({ label: words, htmlFor: `${id}-${name}`, hint: problems[name], hintTone: 'error' })
  const shipping = kind === 'shipping'
  function changeGstin(value) {
    const gstin = cleanCode(value, 15)
    // A GSTIN names its state; a state someone chose stays.
    const state = !address.state && isGstinChecksumValid(gstin) ? indianStateName(stateIsoFromGstin(gstin)) : ''
    onChange(state ? { gstin, state } : { gstin })
  }

  return (
    <div className="crm-item">
      <div className="crm-item-head">
        {lead}
        <div className="crm-address-head">
          <span className={`crm-item-title${address.address_name.trim() || address.party_name.trim() ? '' : ' is-placeholder'}`}>{title}</span>
          {!open && <span className="crm-address-line" title={addressLine(address)}>{addressLine(address) || 'No address yet'}</span>}
        </div>
        {action}
        <button type="button" className="crm-icon-btn" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? `Close ${title}` : `Edit ${title}`} title={open ? 'Close' : 'Edit'}>
          <Icon name={open ? 'chevronDown' : 'edit'} size={16} />
        </button>
        <button type="button" className="crm-icon-btn" onClick={onRemove} aria-label={`Remove ${title}`} title="Remove">
          <Icon name="trash" size={16} />
        </button>
      </div>
      {open && (
        <div className="crm-item-body">
          <div className="crm-grid crm-grid--3">
            <Field {...label('address_name', 'Address name')}><input {...text('address_name')} maxLength={100} /></Field>
            {shipping && (
              <Field {...label('party_name', 'Company name there')} hint={problems.party_name || 'Leave empty if it is the same.'} hintTone={problems.party_name ? 'error' : undefined}>
                <input {...text('party_name')} maxLength={150} />
              </Field>
            )}
            <Field {...label('gstin', 'GSTIN')} hint={problems.gstin || 'Only if it has its own.'} hintTone={problems.gstin ? 'error' : undefined}>
              <input {...text('gstin')} className="crm-input crm-mono-input" onChange={(event) => changeGstin(event.target.value)} />
            </Field>
          </div>
          <AddressFields value={address} onChange={onChange} problems={problems} id={id} />
          {shipping && (
            <div className="crm-grid crm-grid--3">
              <Field {...label('contact_person', 'Contact person')}><input {...text('contact_person')} maxLength={100} /></Field>
              <PhoneField label="Phone" id={`${id}-contact`} dialCode={address.country_dialcode} number={address.contact} problem={problems.contact}
                onDialCode={(country_dialcode) => onChange({ country_dialcode })} onNumber={(contact) => onChange({ contact })} />
              <Field {...label('email', 'Email')}><input {...text('email')} type="email" maxLength={254} /></Field>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

/* ── Opening balance, bill by bill ─────────────────────────────────────── */

export function BillRows({ kind, bills, problems, idFor, onChange, onAdd, onRemove }) {
  const total = openingFromBills(bills, kind)
  return (
    <div className="crm-bills">
      {bills.map((bill, index) => {
        const problem = (name) => problems[`bill:${bill.key}:${name}`]
        const cell = (name, words, input) => (
          <Field label={words} htmlFor={idFor(bill.key, name)} hint={problem(name)} hintTone="error">{input}</Field>
        )
        const text = (name) => ({
          id: idFor(bill.key, name),
          className: 'crm-input',
          value: bill[name],
          onChange: (event) => onChange(bill.key, { [name]: event.target.value }),
          'aria-invalid': Boolean(problem(name)),
        })
        return (
          <div className="crm-bill" key={bill.key} role="group" aria-label={`Bill ${index + 1}`}>
            {cell('bill_number', 'Bill number', <input {...text('bill_number')} maxLength={60} />)}
            {cell('bill_type', 'Type', (
              <select {...text('bill_type')} className="crm-select">
                {kind.billTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </select>
            ))}
            {cell('bill_date', 'Bill date', <input {...text('bill_date')} type="date" />)}
            {cell('due_date', 'Due date', <input {...text('due_date')} type="date" />)}
            {cell('total_amount', 'Amount', <input {...text('total_amount')} inputMode="decimal" />)}
            {cell('received_amount', kind.settled, <input {...text('received_amount')} inputMode="decimal" />)}
            <Field label="Pending"><span className="crm-readout">{signedRupees(billPending(bill, kind).amount)}</span></Field>
            <button type="button" className="crm-icon-btn" onClick={() => onRemove(bill.key)} aria-label={`Remove bill ${index + 1}`} title="Remove">
              <Icon name="trash" size={16} />
            </button>
          </div>
        )
      })}
      <div className="crm-bills-foot">
        <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={onAdd}><Icon name="plus" size={15} /> Add bill</button>
        <span>Opening balance <strong>{formatRupees(total.amount)} {total.amount ? (total.type === 'credit' ? 'credit' : 'debit') : ''}</strong></span>
      </div>
    </div>
  )
}

/* ── Documents ─────────────────────────────────────────────────────────── */

// What the Storage bucket takes (20261006160000_vendor_document_storage.sql).
const DOCUMENT_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

/** Files already kept (`saved`) and files to send when the form is saved (`files`: [{ key, file }]). At most `most`, of up to `megabytes` each. */
export function DocumentsField({ kind, saved, files, most = 20, megabytes = 10, onAdd, onRemoveFile, onRemoveSaved, onOpen }) {
  const input = useRef(null)
  const [dragging, setDragging] = useState(false)
  const [problem, setProblem] = useState('')

  function add(list) {
    const chosen = [...(list || [])]
    const refused = chosen.filter((file) => !DOCUMENT_TYPES.includes(file.type) || file.size > megabytes * 1024 * 1024 || file.size === 0)
    const room = most - saved.length - files.length
    const good = chosen.filter((file) => !refused.includes(file))
    setProblem(refused.length
      ? `${refused.map((file) => file.name).join(', ')}: use a PDF, JPG, PNG or WEBP file of up to ${megabytes} MB.`
      : good.length > room ? `A ${kind.one} can have ${most} documents.` : '')
    if (good.length && room > 0) onAdd(good.slice(0, room))
  }

  return (
    <>
      {saved.map((item) => (
        <div className="crm-file" key={item.id}>
          <span className="crm-file-icon"><Icon name="file" size={18} /></span>
          <div className="crm-file-main">
            <div className="crm-file-name" title={item.file_name}>{item.file_name}</div>
            <div className="crm-file-title">{formatFileSize(item.file_size)}</div>
          </div>
          <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => onOpen(item)}>Open</button>
          <button type="button" className="crm-icon-btn" onClick={() => onRemoveSaved(item)} aria-label={`Remove ${item.file_name}`} title="Remove"><Icon name="trash" size={16} /></button>
        </div>
      ))}
      {files.map(({ key, file }) => (
        <div className="crm-file" key={key}>
          <span className="crm-file-icon"><Icon name="upload" size={18} /></span>
          <div className="crm-file-main">
            <div className="crm-file-name" title={file.name}>{file.name}</div>
            <div className="crm-file-title">{formatFileSize(file.size)}, added when you save</div>
          </div>
          <button type="button" className="crm-icon-btn" onClick={() => onRemoveFile(key)} aria-label={`Remove ${file.name}`} title="Remove"><Icon name="trash" size={16} /></button>
        </div>
      ))}
      <input ref={input} type="file" multiple accept=".pdf,.jpg,.jpeg,.png,.webp" hidden aria-label="Documents" onChange={(event) => { add(event.target.files); event.target.value = '' }} />
      <div
        className={`crm-drop crm-drop--after${dragging ? ' is-dragging' : ''}`}
        role="button"
        tabIndex={0}
        onClick={() => input.current?.click()}
        onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); input.current?.click() } }}
        onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => { event.preventDefault(); setDragging(false); add(event.dataTransfer?.files) }}
      >
        <span className="crm-file-icon"><Icon name="upload" size={18} /></span>
        <div className="crm-drop-main">
          <div className="crm-drop-title">Drop files here or click to choose</div>
          <div className="crm-drop-copy">PDF, JPG, PNG or WEBP, up to {megabytes} MB each</div>
        </div>
      </div>
      {problem && <span className="crm-hint is-error" role="alert">{problem}</span>}
    </>
  )
}
