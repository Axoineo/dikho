import { taxpayerToPartyFields } from './gstin.js'
import { asText, cleanCode, isIndia } from './partyRecord.js'
import { countryCode } from './places.js'

const IFSC_RE = /^[A-Z]{4}0[A-Z0-9]{6}$/

/** A street typed over several lines, for a box that holds one. */
const oneLine = (text) => (/[\r\n]/.test(asText(text))
  ? asText(text).split(/[\r\n]+/).map((line) => line.trim().replace(/,$/, '')).filter(Boolean).join(', ') : text)

/** A row of vendor_addresses in the words ./partyRecord.js uses, and back. */
const readBilling = (row) => ({ ...row, kind: 'billing', address_line1: oneLine(row.address), pincode: row.zipcode })
const billingRow = ({ id, address_name, gstin, address_line1, address_line2, city, state, pincode, country }, isMain) => ({
  // The main one's id has been in the form, where everything is text.
  ...(id ? { id: Number(id) } : {}), address_name, gstin, address: address_line1, address_line2, city, state, zipcode: pincode,
  country, country_code: countryCode(country), is_default: isMain,
})

/**
 * A vendor, a company we buy from, described for ./partyRecord.js and the screens in
 * src/features/parties.
 *
 * Every billing address is a row of vendor_addresses, because purchase orders point at
 * one. The row with is_default is the main address: the Android app and the Email Hub
 * read that one. Dispatch addresses are rows of vendor_dispatch_addresses.
 */
export const VENDOR = {
  one: 'vendor',
  many: 'vendors',
  orders: 'purchase orders',

  table: 'vendors',
  parts: ['vendor_addresses', 'vendor_dispatch_addresses', 'vendor_opening_bills', 'vendor_documents'],
  exported: '*, vendor_addresses(*), vendor_dispatch_addresses(*)',
  documents: { table: 'vendor_documents', owner: 'vendor_id', folder: 'vendors_documents' },
  remove: 'delete_vendors',

  fields: {
    billing_id: '', alias: '', vendor_type: 'Organization', media_id: '', sub_media_id: '',
    payment_term_type: 'Invoice Date', payment_term_invoice_date: '',
    vendor_bank_name: '', vendor_ifsc_code: '', vendor_account_number: '', vendor_confirm_account_number: '',
  },
  phone: String,
  billTypes: [
    { value: 'purchase', label: 'Purchase', sign: 1 },
    { value: 'purchase_return', label: 'Purchase return', sign: -1 },
    { value: 'debit_note', label: 'Debit note', sign: -1 },
    { value: 'credit_note', label: 'Credit note', sign: 1 },
  ],
  owing: 'credit',
  settled: 'Paid',
  shipping: { noun: 'dispatch', use: 'dispatch from', here: 'Dispatch from here' },

  /** The trade name is what a vendor is known by, so it becomes the alias. */
  fromDirectory(taxpayer, gstin) {
    const fields = taxpayerToPartyFields(taxpayer, gstin)
    const alias = asText(taxpayer?.tradeName).trim()
    return alias && alias.toLowerCase() !== fields.company_name?.toLowerCase() ? { ...fields, alias } : fields
  },

  read({ vendor_addresses: billing, vendor_dispatch_addresses: dispatch, vendor_opening_bills: bills, vendor_documents: documents, ...vendor }) {
    const main = billing?.find((row) => row.is_default) || billing?.[0]
    const months = vendor.payment_term_months ?? null
    const balance = Number(vendor.opening_balance) || 0
    // The one document a vendor could have before there were several, and still has from
    // the public form: named in the vendor itself unless it has a row by now.
    const named = vendor.vendor_document_file_path
    const unlisted = named && !documents?.some((row) => row.file_path === named)
      ? [{ id: 'named', file_path: named, file_name: vendor.vendor_document_file_name || 'Document' }] : []
    return {
      ...vendor,
      billing_id: main?.id,
      billing_address_name: main?.address_name,
      address_line1: oneLine(main?.address),
      address_line2: main?.address_line2,
      city: main?.city,
      state: main?.state,
      pincode: main?.zipcode,
      country: main ? main.country : 'India',
      shipping_same_as_billing: vendor.dispatch_same_as_billing,
      credit_period: months ?? vendor.payment_term_value,
      credit_period_unit: months === null ? 'days' : 'months',
      // Before there was a side, a balance below zero was one the vendor owed us.
      opening_balance: balance ? Math.abs(balance) : null,
      opening_balance_type: balance ? vendor.opening_balance_type || (balance < 0 ? 'debit' : 'credit') : null,
      vendor_confirm_account_number: vendor.vendor_confirm_account_number || vendor.vendor_account_number,
      addresses: [
        ...(billing || []).filter((row) => row !== main).map(readBilling),
        ...(dispatch || []).map((row) => ({ ...row, kind: 'shipping' })),
      ],
      bills: (bills || []).map((bill) => ({ ...bill, received_amount: bill.paid_amount })),
      documents: [...unlisted, ...(documents || [])],
    }
  },

  save(id, { party, addresses, bills }) {
    const {
      billing_id, billing_address_name, address_line1, address_line2, city, state, pincode, country,
      shipping_same_as_billing, credit_period, credit_period_unit, media_id, sub_media_id, ...vendor
    } = party
    const main = { id: billing_id, address_name: billing_address_name, gstin: null, address_line1, address_line2, city, state, pincode, country }
    return ['save_vendor', {
      p_id: id,
      p_vendor: {
        ...vendor,
        country_code: countryCode(country),
        media_id: media_id && Number(media_id),
        sub_media_id: sub_media_id && Number(sub_media_id),
        payment_term_value: credit_period_unit === 'days' ? credit_period : null,
        payment_term_months: credit_period_unit === 'months' ? credit_period : null,
        dispatch_same_as_billing: shipping_same_as_billing,
      },
      p_addresses: [billingRow(main, true), ...addresses.filter((row) => row.kind === 'billing').map((row) => billingRow(row, false))],
      p_dispatch: addresses.filter((row) => row.kind === 'shipping').map(({ kind, ...row }) => row),
      p_bills: bills.map(({ received_amount, ...bill }) => ({ ...bill, paid_amount: received_amount })),
    }]
  },

  problems({ form, changed, add }) {
    const ifsc = cleanCode(form.vendor_ifsc_code, 20)
    // A bank abroad has a SWIFT code there instead.
    if (ifsc && changed('vendor_ifsc_code') && isIndia(form.country) && !IFSC_RE.test(ifsc)) {
      add('vendor_ifsc_code', 'An IFSC has 11 characters: four letters, a zero and six more.')
    }
    if (changed('vendor_account_number', 'vendor_confirm_account_number') && form.vendor_account_number !== form.vendor_confirm_account_number) {
      add('vendor_confirm_account_number', 'The account numbers do not match.')
    }
  },
}
