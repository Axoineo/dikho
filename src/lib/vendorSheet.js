import { unmangleNumber } from './contactImport.js'
import { cleanCode } from './partyRecord.js'
import { BILLING_COLUMNS, column, CONTACT_COLUMNS, CONTACT_PERSON, MONEY_COLUMNS, nameColumn, shippingColumns, STATUS, TAX_COLUMNS } from './partySheet.js'
import { VENDOR } from './vendorRecord.js'

const letters = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const withName = (rows, text) => rows.find((row) => letters(row.name) === letters(text))
const nameOf = (rows, id) => rows.find((row) => String(row.id) === String(id))?.name || ''

/** Vendors as a spreadsheet, for ./partySheet.js. Its context also holds { media, subMedia }. */
export const VENDOR_SHEET = {
  kind: VENDOR,
  columns: [
    nameColumn('vendor', 'vendor name', 'supplier', 'supplier name'),
    column('alias', 'Alias', 'text', 'short name'),
    column('vendor_type', 'Vendor type', 'vendorType', 'type'),
    STATUS,
    column('media_id', 'Media', 'media', 'media type'),
    column('sub_media_id', 'Sub media', 'subMedia', 'sub media type'),
    CONTACT_PERSON,
    ...CONTACT_COLUMNS,
    ...TAX_COLUMNS,
    ...BILLING_COLUMNS,
    column('shipping_same_as_billing', 'Dispatches from billing address', 'yes', 'same as billing', 'same as billing address', 'dispatch same as billing'),
    ...shippingColumns('dispatch'),
    column('credit_period', 'Payment term', 'period', 'payment term in days', 'payment terms', 'credit period', 'credit days'),
    column('credit_period_unit', 'Payment term in', 'unit', 'credit period type', 'credit period unit'),
    column('payment_term_type', 'Payment term counted from', 'countedFrom', 'payment term type'),
    column('payment_term_invoice_date', 'Payment term date', 'date'),
    column('vendor_bank_name', 'Bank name', 'text', 'bank'),
    column('vendor_ifsc_code', 'IFSC', 'code', 'ifsc code', 'bank ifsc code', 'bank ifsc'),
    column('vendor_account_number', 'Account number', 'account', 'bank account number', 'account no', 'bank account no'),
    ...MONEY_COLUMNS,
  ],
  writers: {
    media: (id, { media }) => nameOf(media, id),
    subMedia: (id, { subMedia }) => nameOf(subMedia, id),
    vendorType: String,
    countedFrom: String,
    account: String,
  },
  readers: {
    vendorType: (text) => (/^(org|comp|firm)/i.test(text) ? 'Organization' : /^ind/i.test(text) ? 'Individual'
      : { problem: `"${text}" is not a vendor type. Use Organization or Individual.` }),
    media(text, { media }) {
      const found = withName(media, text)
      if (!media.length) return { problem: 'The list of media could not be loaded. Reload the page and try again.' }
      return found ? { fields: { media_id: String(found.id) } } : { problem: `"${text}" is not a media in Settings.` }
    },
    // Two media can have a sub media of the same name, so the media decides.
    subMedia(text, { media, subMedia, cells, original }) {
      const mediaId = cells.media_id ? withName(media, cells.media_id)?.id : original?.media_id
      const [found, another] = subMedia.filter((row) => (!mediaId || row.media_id === mediaId) && letters(row.name) === letters(text))
      if (another) return { problem: `More than one media has the sub media "${text}". Add a column that says which media.` }
      return found ? { fields: { media_id: String(found.media_id), sub_media_id: String(found.id) } } : { problem: `"${text}" is not a sub media of this media.` }
    },
    countedFrom: (text) => (/campaign|end/i.test(text) ? 'Campaign End Date' : /invoice|bill/i.test(text) ? 'Invoice Date'
      : { problem: `"${text}" is not a start of the payment term. Use Invoice Date or Campaign End Date.` }),
    account(text) {
      const typed = text.replace(/^'+/, '').trim()
      const { text: number, lost } = unmangleNumber(typed)
      // A number in Excel keeps 15 digits; the rest of a longer one is already gone.
      if (lost || (/e\+?\d+$/i.test(typed) && /^\d{16,}$/.test(number))) return { problem: 'Excel shortened the account number. Format that column as text.' }
      const account = cleanCode(number, 40)
      return { fields: { vendor_account_number: account, vendor_confirm_account_number: account } }
    },
  },
  samples({ media = [], subMedia = [] } = {}) {
    const one = media.find((row) => !row.hidden)
    return [
      {
        company_name: 'Example Outdoor Pvt Ltd', alias: 'Example Outdoor', vendor_type: 'Organization', status: 1, contact_person: 'Ravi Shah',
        media_id: one?.id, sub_media_id: subMedia.find((row) => !row.hidden && row.media_id === one?.id)?.id,
        country_dialcode: 91, contact: '9876500002', email: 'ravi@example.com', gstin: '24AAACE0000E1ZS', gstin_date: '2019-07-01',
        registration: 'Registered', pan_number: 'AAACE0000E', entity_type: 'Private limited company', tds_percentage: '2', tds_section: '194C',
        vendor_addresses: [{ is_default: true, address: '7 Station Road', city: 'Surat', state: 'Gujarat', zipcode: '395003', country: 'India' }],
        dispatch_same_as_billing: false,
        vendor_dispatch_addresses: [{ is_default: true, address_name: 'Yard', address_line1: '3 Canal Road', city: 'Surat', state: 'Gujarat', pincode: '395010', country: 'India' }],
        payment_term_value: 45, payment_term_type: 'Invoice Date', late_interest_rate: 18, opening_balance: 40000, opening_balance_type: 'credit',
        vendor_bank_name: 'Example Bank', vendor_ifsc_code: 'EXMP0001234', vendor_account_number: '001234567890',
      },
      { company_name: 'Example Painter', vendor_type: 'Individual', status: 1, registration: 'Unregistered', vendor_addresses: [{ is_default: true, city: 'Pune', state: 'Maharashtra', country: 'India' }] },
    ]
  },
}
