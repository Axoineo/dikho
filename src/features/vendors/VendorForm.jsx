import { cleanCode } from '../../lib/partyRecord'
import { VENDOR } from '../../lib/vendorRecord'
import { Field, FormSection, Segmented } from '../../components/crm/CrmUi'
import { NameCard, OpeningCard, OtherCard, PartyCard, TaxCard } from '../parties/PartyForm'
import PartyFormPage from '../parties/PartyFormPage'
import { checkPin } from './checkPin'
import { useVendorCatalog } from './useVendorCatalog'

function VendorCards({ party }) {
  const { form, update, input, label } = party
  const { media, subMedia, ready, error } = useVendorCatalog()
  // One that was hidden in Settings stays for the vendors that have it.
  const offered = (rows, value) => rows.filter((row) => !row.hidden || String(row.id) === value)
  const waiting = !ready ? 'Loading…' : error ? 'Could not be loaded' : 'Not set'
  const choice = (field, words, rows, more) => (
    <Field {...label(field, words, field === 'media_id' && error ? error : null)}>
      <select {...input(field)} className="crm-select" {...more}>
        <option value="">{waiting}</option>
        {/* Not in the list, so that saving keeps it. */}
        {form[field] && !rows.some((row) => String(row.id) === form[field]) && <option value={form[field]}>{ready && !error ? 'Removed' : waiting}</option>}
        {offered(rows, form[field]).map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
      </select>
    </Field>
  )

  return (
    <>
      <NameCard party={party}>
        <Field {...label('alias', 'Alias', 'The short name your team uses.')}><input {...input('alias')} maxLength={100} /></Field>
        <Field label="Type">
          <Segmented label="Vendor type" value={form.vendor_type} onChange={(vendor_type) => update({ vendor_type })}
            options={[{ value: 'Organization', label: 'Organization' }, { value: 'Individual', label: 'Individual' }]} />
        </Field>
        {choice('media_id', 'Media', media, { onChange: (event) => update({ media_id: event.target.value, sub_media_id: '' }) })}
        {choice('sub_media_id', 'Sub media', subMedia.filter((row) => String(row.media_id) === form.media_id), { disabled: !form.media_id })}
      </NameCard>
      <PartyCard party={party} checkPin={checkPin} />
      <TaxCard party={party} />
      <OtherCard party={party} creditWords="Payment term" creditFields={(
        <>
          <Field label="Counted from">
            <Segmented label="Payment term counted from" value={form.payment_term_type} onChange={(payment_term_type) => update({ payment_term_type })}
              options={[{ value: 'Invoice Date', label: 'Invoice date' }, { value: 'Campaign End Date', label: 'Campaign end' }]} />
          </Field>
          <Field {...label('payment_term_invoice_date', 'Payment term date')}><input {...input('payment_term_invoice_date')} type="date" /></Field>
        </>
      )}>
        <FormSection title="Bank account">
          <div className="crm-grid crm-grid--4">
            <Field {...label('vendor_bank_name', 'Bank name')}><input {...input('vendor_bank_name')} maxLength={100} /></Field>
            <Field {...label('vendor_ifsc_code', 'IFSC')}>
              <input {...input('vendor_ifsc_code')} className="crm-input crm-mono-input" onChange={(event) => update({ vendor_ifsc_code: cleanCode(event.target.value, 11) })} />
            </Field>
            {['vendor_account_number', 'vendor_confirm_account_number'].map((field, index) => (
              <Field key={field} {...label(field, index ? 'Confirm account number' : 'Account number')}>
                <input {...input(field)} className="crm-input crm-mono-input" autoComplete="off" onChange={(event) => update({ [field]: cleanCode(event.target.value, 34) })} />
              </Field>
            ))}
          </div>
        </FormSection>
      </OtherCard>
      <OpeningCard party={party} />
    </>
  )
}

export default function VendorForm() {
  return <PartyFormPage kind={VENDOR} Cards={VendorCards} />
}
