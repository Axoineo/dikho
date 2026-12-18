import { CLIENT } from './clientRecord.js'
import { BILLING_COLUMNS, column, CONTACT_COLUMNS, CONTACT_PERSON, MONEY_COLUMNS, nameColumn, shippingColumns, STATUS, TAX_COLUMNS } from './partySheet.js'

/** Clients as a spreadsheet, for ./partySheet.js. */
export const CLIENT_SHEET = {
  kind: CLIENT,
  columns: [
    nameColumn('client', 'client name', 'customer', 'customer name'),
    STATUS,
    CONTACT_PERSON,
    column('designation', 'Designation', 'text', 'job title'),
    ...CONTACT_COLUMNS,
    ...TAX_COLUMNS,
    ...BILLING_COLUMNS,
    column('shipping_same_as_billing', 'Ships to billing address', 'yes', 'same as billing', 'same as billing address', 'shipping same as billing'),
    ...shippingColumns('shipping'),
    column('credit_period', 'Credit period', 'period', 'credit days', 'payment terms'),
    column('credit_period_unit', 'Credit period in', 'unit', 'credit period type', 'credit period unit'),
    ...MONEY_COLUMNS,
  ],
  samples: () => [
    {
      company_name: 'Example Foods Pvt Ltd', status: 1, contact_person: 'Asha Rao', designation: 'Marketing head',
      country_dialcode: 91, contact: 9876500001, email: 'asha@example.com', gstin: '24AAACE0000E1ZS', gstin_date: '2019-07-01',
      registration: 'Registered', pan_number: 'AAACE0000E', entity_type: 'Private limited company', tds_percentage: '2', tds_section: '194C',
      address_line1: '4 Ring Road', city: 'Surat', state: 'Gujarat', pincode: '395007', country: 'India',
      credit_period: 30, credit_period_unit: 'days', late_interest_rate: 18, opening_balance: 25000, opening_balance_type: 'debit',
      shipping_same_as_billing: false,
      client_addresses: [{ kind: 'shipping', is_default: true, address_name: 'Warehouse', address_line1: '9 Dock Road', city: 'Surat', state: 'Gujarat', pincode: '395010', country: 'India' }],
    },
    { company_name: 'Example Traders', status: 1, registration: 'Unregistered', state: 'Maharashtra', city: 'Pune', country: 'India' },
  ],
}
