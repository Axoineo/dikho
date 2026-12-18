import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { formatDisplayDate } from '../../lib/format'
import { VENDOR } from '../../lib/vendorRecord'
import { KeyValues, MaskedValue, Section } from '../../components/crm/CrmUi'
import PartyDetails from '../parties/PartyDetails'

export default function VendorDetails({ row, catalog, ...actions }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const nameOf = (rows, id) => rows.find((item) => item.id === id)?.name
  const newOrder = can('purchase_orders.create') && {
    label: 'New PO',
    onClick: () => navigate('/purchase-orders/new', { state: { newPoVendor: { id: row.id, name: row.company_name } } }),
  }
  return (
    <PartyDetails kind={VENDOR} row={row} {...actions} newOrder={newOrder}
      contact={(vendor) => [{ label: 'Alias', value: vendor.alias }, { label: 'Type', value: vendor.vendor_type }]}>
      {(vendor) => (
        <>
          <Section title="Media and payment terms">
            <KeyValues items={[
              { label: 'Media', value: nameOf(catalog.media, vendor.media_id), keep: true },
              { label: 'Sub media', value: nameOf(catalog.subMedia, vendor.sub_media_id), keep: true },
              { label: 'Payment term', value: vendor.credit_period != null ? `${vendor.credit_period} ${vendor.credit_period_unit} from ${String(vendor.payment_term_type || 'invoice date').toLowerCase()}` : null, wide: true, keep: true },
              { label: 'Payment term date', value: vendor.payment_term_invoice_date && formatDisplayDate(vendor.payment_term_invoice_date) },
            ]} />
          </Section>
          <Section title="Bank account">
            <KeyValues items={[
              { label: 'Bank', value: vendor.vendor_bank_name, keep: true },
              { label: 'IFSC', value: vendor.vendor_ifsc_code, mono: true },
              // Last four digits until someone asks: the panel is often open on a shared screen.
              { label: 'Account number', value: vendor.vendor_account_number && <MaskedValue key={vendor.id} value={vendor.vendor_account_number} label="account number" />, wide: true },
            ]} />
          </Section>
        </>
      )}
    </PartyDetails>
  )
}
