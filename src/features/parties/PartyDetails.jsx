import { useEffect, useState } from 'react'
import { addressLine, billPending } from '../../lib/partyRecord'
import { capital, formatDisplayDate, formatFileSize, formatPhone, formatRupees, signedRupees } from '../../lib/format'
import { isActiveStatus } from '../../lib/status'
import { Icon } from '../../components/Icon'
import { DetailsPanel, Section, KeyValues, StatusPill } from '../../components/crm/CrmUi'
import { errorText, fetchParty, isOldDatabase } from './partyApi'
import { documentLink } from './partyDocuments'

const percent = (value) => (value === null || value === undefined || value === '' ? null : `${value}%`)
const side = (type) => (type === 'credit' ? 'credit' : 'debit')
const intoView = (node) => node?.scrollIntoView({ block: 'nearest' })

function AddressRow({ address, tag }) {
  const more = [address.party_name, address.gstin, address.contact_person, formatPhone(address.country_dialcode, address.contact), address.email].filter(Boolean)
  return (
    <div className="crm-line">
      <div className="crm-line-head">
        <span className="crm-line-name">{address.address_name || address.party_name || 'Address'}</span>
        {tag && <span className="crm-tag">{tag}</span>}
      </div>
      <div className="crm-line-note">{addressLine(address)}</div>
      {more.length > 0 && <div className="crm-line-meta">{more.join(' · ')}</div>}
    </div>
  )
}

/**
 * One client or vendor. `row` comes from the list or from a save.
 * `contact(party)` gives contact lines only this kind has; `children(party)` its own
 * sections. `newOrder` is { label, onClick }.
 */
export default function PartyDetails({ kind, row, onClose, onEdit, onDelete, newOrder, contact, children }) {
  const [full, setFull] = useState(null)
  const [trouble, setTrouble] = useState({ id: null, text: '' })
  const { id } = row
  // What went wrong with another one is not this one's trouble.
  const problem = trouble.id === id ? trouble.text : ''
  // One that was just saved already carries its addresses, bills and documents.
  const complete = kind.parts.every((part) => row[part])
  useEffect(() => {
    if (complete) return undefined
    let stale = false
    fetchParty(kind, id).then(
      (data) => { if (!stale) setFull(data) },
      // Before the migration there is nothing more to show than the row itself.
      (error) => { if (!stale && !isOldDatabase(error)) setTrouble({ id, text: errorText(error) }) },
    )
    return () => { stale = true }
  }, [kind, id, complete])

  const record = kind.read(!complete && full?.id === id ? { ...full, status: row.status } : row)
  const active = isActiveStatus(record.status)
  const phone = formatPhone(record.country_dialcode, record.contact)
  const second = formatPhone(record.alternate_dialcode, record.alternate_contact)
  const rows = record.addresses || []
  const billing = rows.filter((row) => row.kind === 'billing')
  const shipping = record.shipping_same_as_billing === false
    ? rows.filter((row) => row.kind === 'shipping').sort((a, b) => Number(b.is_default) - Number(a.is_default)) : []
  const bills = record.bills || []
  const documents = record.documents || []

  async function attempt(work) {
    setTrouble({ id, text: '' })
    try {
      await work()
    } catch (error) {
      setTrouble({ id, text: errorText(error) })
    }
  }
  const open = (row, download) => attempt(async () => window.open(await documentLink(row, { download }), '_blank', 'noopener,noreferrer'))

  return (
    <DetailsPanel
      label={`${capital(kind.one)} details`}
      title={record.company_name || `Unnamed ${kind.one}`}
      monogram={record.company_name}
      meta={<><StatusPill tone={active ? 'active' : 'inactive'}>{active ? 'Active' : 'Inactive'}</StatusPill><span>{capital(kind.one)} #{id}</span></>}
      onClose={onClose}
      actions={(
        <>
          {newOrder && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={newOrder.onClick}><Icon name="plus" size={15} /> {newOrder.label}</button>}
          {onEdit && <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={onEdit}><Icon name="edit" size={15} /> Edit</button>}
          {onDelete && <button type="button" className="crm-icon-btn" onClick={onDelete} aria-label={`Delete ${kind.one}`} title="Delete"><Icon name="trash" size={16} /></button>}
        </>
      )}
    >
      {problem && <div className="crm-note crm-note--danger" role="alert" ref={intoView}><Icon name="alert" size={17} /><div>{problem}</div></div>}

      <Section title="Contact">
        <KeyValues items={[
          { label: 'Contact person', value: record.contact_person, keep: true },
          ...(contact?.(record) || []),
          { label: 'Phone', value: phone, href: phone ? `tel:${phone.replace(/\s+/g, '')}` : null, mono: true, keep: true },
          { label: 'Second phone', value: second, href: second ? `tel:${second.replace(/\s+/g, '')}` : null, mono: true },
          { label: 'Email', value: record.email, href: record.email ? `mailto:${record.email}` : null, wide: true, keep: true },
        ]} />
      </Section>

      {children?.(record)}

      <Section title="Tax">
        <KeyValues items={[
          { label: 'GSTIN', value: record.gstin, mono: true, keep: true },
          { label: 'PAN', value: record.pan_number, mono: true, keep: true },
          { label: 'Registration', value: record.registration },
          { label: 'GSTIN date', value: record.gstin_date && formatDisplayDate(record.gstin_date) },
          { label: 'Type of business', value: record.entity_type },
          { label: 'CIN', value: record.cin, mono: true },
          { label: 'TDS', value: percent(record.tds_percentage) },
          { label: 'TDS section', value: record.tds_section },
        ]} />
      </Section>

      <Section title="Billing address">
        <KeyValues items={[
          { label: 'Name', value: record.billing_address_name },
          { label: 'Address', value: [record.address_line1, record.address_line2].filter(Boolean).join(', '), wide: true, keep: true },
          { label: 'City, state, PIN', value: [record.city, record.state, record.pincode].filter(Boolean).join(', '), wide: true },
          { label: 'Country', value: record.country },
        ]} />
      </Section>
      {billing.length > 0 && (
        <Section title="Other billing addresses"><div className="crm-lines">{billing.map((row) => <AddressRow key={row.id} address={row} />)}</div></Section>
      )}

      <Section title={`${capital(kind.shipping.noun)} address`}>
        {shipping.length > 0
          ? <div className="crm-lines">{shipping.map((row) => <AddressRow key={row.id} address={row} tag={row.is_default ? 'In use' : ''} />)}</div>
          : <p className="crm-section-note">Same as the billing address.</p>}
      </Section>

      <Section title="Payment and opening balance">
        <KeyValues items={[
          { label: 'Credit period', value: record.credit_period != null ? `${record.credit_period} ${record.credit_period_unit}` : null },
          { label: 'Interest on late payment', value: percent(record.late_interest_rate) },
          { label: 'Opening balance', value: record.opening_balance ? `${formatRupees(record.opening_balance)} ${side(record.opening_balance_type)}` : null, mono: true, keep: true },
        ]} />
      </Section>
      {bills.length > 0 && (
        <Section title="Opening bills">
          <div className="crm-lines">
            {bills.map((bill) => {
              const { label, amount } = billPending(bill, kind)
              return (
                <div className="crm-line" key={bill.id}>
                  <div className="crm-line-head">
                    <span className="crm-line-name">{bill.bill_number}</span>
                    <span className="crm-line-amount">{signedRupees(amount)}</span>
                  </div>
                  <div className="crm-line-meta">
                    <span>{label}</span>
                    {bill.bill_date && <span>{formatDisplayDate(bill.bill_date)}</span>}
                    {bill.due_date && <span>Due {formatDisplayDate(bill.due_date)}</span>}
                  </div>
                </div>
              )
            })}
          </div>
        </Section>
      )}

      {documents.length > 0 && (
        <Section title="Documents">
          {documents.map((row) => (
            <div className="crm-file" key={row.id}>
              <span className="crm-file-icon"><Icon name="file" size={18} /></span>
              <div className="crm-file-main">
                <div className="crm-file-name" title={row.file_name}>{row.file_name}</div>
                <div className="crm-file-title">{formatFileSize(row.file_size)}</div>
              </div>
              <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => open(row, false)}>Open</button>
              <button type="button" className="crm-icon-btn" onClick={() => open(row, true)} aria-label={`Download ${row.file_name}`} title="Download"><Icon name="download" size={16} /></button>
            </div>
          ))}
        </Section>
      )}
    </DetailsPanel>
  )
}
