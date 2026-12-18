// The form of a client or vendor: its page, and the cards both have, in the order
// HisabKitab has them. ClientForm.jsx and VendorForm.jsx add their own fields. `party` is
// what usePartyForm() returns.
import { useRef } from 'react'
import { useAccess } from '../../lib/access'
import { listValues } from '../../lib/settings'
import { groupLabel } from '../../lib/ledgerRecord'
import { blankAddress, blankBill, cleanCode, ENTITY_TYPES, isCompany, NAME_MAX, REGISTRATIONS, swapMainBilling } from '../../lib/partyRecord'
import { capital } from '../../lib/format'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, Field, FormSection, Segmented } from '../../components/crm/CrmUi'
import FormPage, { FormCard } from '../../components/crm/FormPage'
import { AddressCard, AddressFields, BillRows, DocumentsField, PhoneField } from '../../components/crm/PartyFields'
import GroupDialog from '../ledgers/GroupDialog'

/** `onBack` and `onDelete`: see FormPage. `onGroupAdded(group)` adds one to the choices. */
export function PartyForm({ party, onBack, onDelete, onGroupAdded, children }) {
  const { kind, isEdit, record, shown, formRef, save, saving, error, dirty, groups, groupId, setGroupId, addingGroup, setAddingGroup } = party
  return (
    <>
      <FormPage formRef={formRef} title={isEdit ? `Edit ${kind.one}` : `New ${kind.one}`}
        subtitle={isEdit ? record.company_name : 'Only the company name is required. Everything else can be added later.'}
        onBack={onBack} onSave={save} onDelete={onDelete} canRepeat={!isEdit} dirty={dirty} busy={saving}
        error={error.text} errorTitle={error.title} problems={Object.keys(shown).length}>
        {children}
      </FormPage>
      {addingGroup && (
        <GroupDialog groups={groups} parentId={groupId} onClose={() => setAddingGroup(false)}
          onSaved={(group) => { onGroupAdded(group); setGroupId(group.id); setAddingGroup(false) }} />
      )}
    </>
  )
}

function GroupField({ party: { kind, groups, groupId, setGroupId, setAddingGroup } }) {
  const { can } = useAccess()
  // Only who may edit can move it; a new one starts in the main group.
  const mayMove = can(`${kind.many}.edit`)
  return (
    <div className="crm-with-add">
      <SearchableSelect label="Group" required value={groupId} onChange={setGroupId} disabled={!mayMove} placeholder="Choose a group"
        options={groups.map((group) => ({ value: group.id, label: groupLabel(groups, group.id) }))} />
      {mayMove && can('ledgers.create') && (
        <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setAddingGroup(true)} aria-label="Add a group" title="Add a group"><Icon name="plus" size={16} /></button>
      )}
    </div>
  )
}

/** The first card. `nameNote` is a warning about the new name; `children` are fields only this kind has. */
export function NameCard({ party, nameNote, children }) {
  const { kind, isEdit, form, before, shown, update, input, label, nameOwner, groups } = party
  const nameHint = nameOwner ? `${nameOwner} is already a ${kind.one}.`
    : nameNote || (form.company_name.length > NAME_MAX - 20 ? `${form.company_name.length} of ${NAME_MAX} characters` : null)
  const nameTone = shown.company_name || nameOwner ? 'error' : nameNote ? 'warn' : undefined
  return (
    <FormCard>
      <div className="crm-grid crm-grid--4">
        <Field {...label('company_name', 'Company name', nameHint)} hintTone={nameTone} required className="crm-span-2">
          <input {...input('company_name')} autoFocus={!isEdit} autoComplete="off" aria-invalid={Boolean(shown.company_name || nameOwner)} maxLength={Math.max(NAME_MAX, before.company_name.length)} />
        </Field>
        {groups && <GroupField party={party} />}
        <Field label="Status">
          <Segmented label="Status" value={form.status} onChange={(status) => update({ status })}
            options={[{ value: '1', label: 'Active' }, { value: '0', label: 'Inactive' }]} />
        </Field>
        {children}
      </div>
    </FormCard>
  )
}

/** GSTIN, contact and addresses. `contact`: fields after the contact person. `checkPin`: see AddressFields. */
export function PartyCard({ party, contact, checkPin }) {
  const { form, shown, update, input, label, idOf, changeGstin, lookup, gstinOwner } = party
  const inactive = lookup.taxpayer?.status && !/^active$/i.test(lookup.taxpayer.status)
  const gstinNote = shown.gstin ? [shown.gstin, 'error']
    : lookup.status === 'malformed' ? [lookup.message, 'error']
      : gstinOwner ? [`${gstinOwner} already has this GSTIN.`, 'warn']
        : lookup.message ? [lookup.message, lookup.status === 'filled' ? (inactive ? 'warn' : 'ok') : undefined]
          : [null]
  return (
    <FormCard title="Party details">
      <div className="crm-grid crm-grid--4">
        <Field label="GSTIN" htmlFor={idOf('gstin')} hint={gstinNote[0]} hintTone={gstinNote[1]}>
          <input {...input('gstin')} className="crm-input crm-mono-input" autoComplete="off" onChange={(event) => changeGstin(event.target.value)} />
        </Field>
        <Field {...label('contact_person', 'Contact person')}><input {...input('contact_person')} maxLength={100} /></Field>
        {contact}
        <Field {...label('email', 'Email')}><input {...input('email')} type="email" maxLength={254} /></Field>
        <PhoneField label="Phone" id={idOf('contact')} dialCode={form.country_dialcode} number={form.contact} problem={shown.contact}
          onDialCode={(country_dialcode) => update({ country_dialcode })} onNumber={(contact) => update({ contact })} />
        <PhoneField label="Second phone" id={idOf('alternate_contact')} dialCode={form.alternate_dialcode} number={form.alternate_contact} problem={shown.alternate_contact}
          onDialCode={(alternate_dialcode) => update({ alternate_dialcode })} onNumber={(alternate_contact) => update({ alternate_contact })} />
      </div>
      <BillingSection party={party} checkPin={checkPin} />
      <ShippingSection party={party} />
    </FormCard>
  )
}

/** The main billing address and any others. */
function BillingSection({ party, checkPin }) {
  const { kind, form, shown, problemsOf, setForm, update, updateRow, removeRow, input, label, idOf } = party
  const add = () => update({ other_billing: [...form.other_billing, blankAddress(form.country || 'India')] })
  return (
    <FormSection title="Billing address">
      {(form.other_billing.length > 0 || form.billing_address_name) && (
        <div className="crm-grid crm-grid--4">
          <Field {...label('billing_address_name', 'Address name')}><input {...input('billing_address_name')} maxLength={100} /></Field>
        </div>
      )}
      <AddressFields value={form} onChange={update} problems={shown} id={kind.one} checkPin={checkPin} />
      {form.other_billing.length > 0 && (
        <div className="crm-items">
          {form.other_billing.map((address, index) => (
            <AddressCard
              key={address.key} kind="billing" address={address} fallback={`Billing address ${index + 2}`} startOpen={!address.id}
              id={idOf(`address:${address.key}`)} problems={problemsOf(`address:${address.key}:`)}
              onChange={(changes) => updateRow('other_billing', address.key, changes)}
              onRemove={() => removeRow('other_billing', address.key)}
              action={<button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => setForm((current) => swapMainBilling(current, address.key))}>Use as main</button>}
            />
          ))}
        </div>
      )}
      <div className="crm-form-add">
        <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={add}><Icon name="plus" size={15} /> Add billing address</button>
      </div>
    </FormSection>
  )
}

/** Where a client's goods go, or where a vendor sends them from. */
function ShippingSection({ party }) {
  const { kind, form, shown, problemsOf, setForm, update, updateRow, removeRow, idOf } = party
  const { noun, use, here } = kind.shipping
  function add() {
    const address = blankAddress(form.country || 'India')
    setForm((current) => ({ ...current, shipping: [...current.shipping, address], shipping_in_use: current.shipping_in_use || address.key }))
  }
  function setSame(same) {
    update({ shipping_same_as_billing: same })
    if (!same && !form.shipping.length) add()
  }
  return (
    <FormSection title={`${capital(noun)} address`}>
      <CheckToggle checked={form.shipping_same_as_billing} onChange={setSame}>Same as the billing address</CheckToggle>
      {!form.shipping_same_as_billing && (
        <>
          {form.shipping.length > 0 && (
            <div className="crm-items" role="radiogroup" aria-label={`${capital(noun)} address in use`}>
              {form.shipping.map((address, index) => {
                const inUse = address.key === form.shipping_in_use
                return (
                  <AddressCard
                    key={address.key} kind="shipping" address={address} fallback={`${capital(noun)} address ${index + 1}`} startOpen={!address.id}
                    id={idOf(`address:${address.key}`)} problems={problemsOf(`address:${address.key}:`)}
                    onChange={(changes) => updateRow('shipping', address.key, changes)}
                    onRemove={() => removeRow('shipping', address.key)}
                    lead={form.shipping.length > 1 && (
                      <label className="crm-radio" title={here}>
                        <input type="radio" name={idOf('shipping-in-use')} checked={inUse} onChange={() => update({ shipping_in_use: address.key })} aria-label={`${capital(use)} ${address.address_name.trim() || `${noun} address ${index + 1}`}`} />
                      </label>
                    )}
                    action={form.shipping.length > 1 && inUse && <span className="crm-tag">In use</span>}
                  />
                )
              })}
            </div>
          )}
          {shown.shipping && <p className="crm-hint is-error">{shown.shipping}</p>}
          <div className="crm-form-add">
            <button type="button" id={idOf('shipping')} className="crm-btn crm-btn--secondary crm-btn--sm" onClick={add}><Icon name="plus" size={15} /> Add {noun} address</button>
          </div>
        </>
      )}
    </FormSection>
  )
}

export function TaxCard({ party }) {
  const { isEdit, form, before, update, input, label } = party
  return (
    <FormCard title="Tax details">
      <div className="crm-grid crm-grid--4">
        <Field {...label('pan_number', 'PAN')}>
          <input {...input('pan_number')} className="crm-input crm-mono-input" onChange={(event) => update({ pan_number: cleanCode(event.target.value, 10) })} />
        </Field>
        <Field {...label('entity_type', 'Type of business')}>
          <select {...input('entity_type')} className="crm-select">
            <option value="">Not set</option>
            {ENTITY_TYPES.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        {isCompany(form.entity_type) && (
          <Field {...label('cin', 'CIN')}>
            <input {...input('cin')} className="crm-input crm-mono-input" onChange={(event) => update({ cin: cleanCode(event.target.value, 21) })} />
          </Field>
        )}
        <Field {...label('registration', 'GST registration')}>
          <select {...input('registration')} className="crm-select">
            {(!form.registration || (isEdit && !before.registration)) && <option value="">Not set</option>}
            {listValues('registration', REGISTRATIONS, form.registration).map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </Field>
        <Field {...label('gstin_date', 'GSTIN date')}><input {...input('gstin_date')} type="date" /></Field>
        <Field {...label('tds_percentage', 'TDS')}>
          <div className="crm-input-group">
            <input {...input('tds_percentage')} inputMode="decimal" />
            <span className="crm-addon">%</span>
          </div>
        </Field>
        <Field {...label('tds_section', 'TDS section')}><input {...input('tds_section')} maxLength={30} /></Field>
      </div>
    </FormCard>
  )
}

/**
 * Payment and documents. `creditWords` is what this kind calls the time to pay,
 * `creditFields` more about it, `children` go between the two.
 */
export function OtherCard({ party, creditWords, creditFields, children }) {
  const { form, update, input, label } = party
  return (
    <FormCard title="Other details">
      <div className="crm-grid crm-grid--4">
        <Field {...label('credit_period', creditWords)}>
          <div className="crm-input-group">
            <input {...input('credit_period')} inputMode="numeric" />
            <select className="crm-select is-addon" aria-label={`${creditWords}: days or months`} value={form.credit_period_unit} onChange={(event) => update({ credit_period_unit: event.target.value })}>
              <option value="days">days</option>
              <option value="months">months</option>
            </select>
          </div>
        </Field>
        {creditFields}
        <Field {...label('late_interest_rate', 'Interest on late payment')}>
          <div className="crm-input-group">
            <input {...input('late_interest_rate')} inputMode="decimal" />
            <span className="crm-addon">%</span>
          </div>
        </Field>
      </div>
      {children}
      <DocumentsSection party={party} />
    </FormCard>
  )
}

export function OpeningCard({ party: { kind, form, shown, update, updateRow, removeRow, idOf, input, label } }) {
  return (
    <FormCard title="Opening balance">
      <div className="crm-form-add">
        <CheckToggle checked={form.bill_wise} onChange={(billWise) => update({ bill_wise: billWise, bills: billWise && !form.bills.length ? [blankBill(kind)] : form.bills })}>
          Enter it bill by bill
        </CheckToggle>
      </div>
      {form.bill_wise ? (
        <BillRows kind={kind} bills={form.bills} problems={shown} idFor={(key, field) => idOf(`bill:${key}:${field}`)}
          onChange={(key, changes) => updateRow('bills', key, changes)}
          onRemove={(key) => removeRow('bills', key)}
          onAdd={() => update({ bills: [...form.bills, blankBill(kind)] })} />
      ) : (
        <div className="crm-grid crm-grid--4">
          <Field {...label('opening_balance', 'Amount', form.opening_balance_type === 'credit' ? `You owe the ${kind.one}.` : `The ${kind.one} owes you.`)}>
            <div className="crm-input-group">
              <span className="crm-addon">₹</span>
              <input {...input('opening_balance')} inputMode="decimal" />
            </div>
          </Field>
          <Field label="Side">
            <Segmented label="Side of the opening balance" value={form.opening_balance_type} onChange={(side) => update({ opening_balance_type: side })}
              options={[{ value: 'debit', label: 'Debit' }, { value: 'credit', label: 'Credit' }]} />
          </Field>
        </div>
      )}
    </FormCard>
  )
}

function DocumentsSection({ party }) {
  const { kind, record, files, setFiles, removed, setRemoved, openDocument } = party
  const fileCount = useRef(0)
  const saved = ((record && kind.read(record).documents) || []).filter((row) => !removed.some((gone) => gone.id === row.id))
  return (
    <FormSection title="Documents">
      <DocumentsField kind={kind} saved={saved} files={files} onOpen={openDocument}
        onAdd={(list) => setFiles([...files, ...list.map((file) => { fileCount.current += 1; return { key: fileCount.current, file } })])}
        onRemoveFile={(key) => setFiles((current) => current.filter((item) => item.key !== key))}
        onRemoveSaved={(row) => setRemoved((current) => [...current, row])} />
    </FormSection>
  )
}
