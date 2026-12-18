// The vendor form's rules, what it sends to save_vendor(), and the list's filters.
// Every company, GSTIN and account number here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { blankAddress, formToParty, partyProblems, partyToForm, swapMainBilling } from '../src/lib/partyRecord.js'
import { VENDOR } from '../src/lib/vendorRecord.js'
import { narrowVendors, NO_CRITERIA, resolveSlashSearch, vendorColumns } from '../src/features/vendors/vendorFilters.js'

const toForm = (vendor) => partyToForm(vendor, VENDOR)
const problems = (form, original) => partyProblems(form, original, VENDOR)
const sent = (form, original) => VENDOR.save(original?.id ?? null, formToParty(form, original, VENDOR))[1]
const address = (more) => ({ address_name: null, gstin: null, address_line2: null, country: 'India', country_code: 'IN', is_default: false, ...more })
const saved = (more = {}) => ({
  id: 7, company_name: 'Blue Kite Outdoor', vendor_type: 'Organization', status: 1, media_id: 1, sub_media_id: 11, country_dialcode: 91, contact: '9876500001',
  payment_term_value: 45, payment_term_months: null, payment_term_type: 'Invoice Date', opening_balance: 400, opening_balance_type: 'credit', dispatch_same_as_billing: true,
  vendor_bank_name: 'Example Bank', vendor_ifsc_code: 'EXMP0001234', vendor_account_number: '001234', vendor_confirm_account_number: '001234',
  vendor_addresses: [
    address({ id: 21, address: '1 Ring Road', city: 'Surat', state: 'Gujarat', zipcode: '395007', is_default: true }),
    address({ id: 22, address: '2 Link Road', city: 'Mumbai', state: 'Maharashtra', zipcode: '400013' }),
  ],
  vendor_dispatch_addresses: [], vendor_opening_bills: [], vendor_documents: [], ...more,
})

test('a new vendor needs only a name', () => {
  const form = toForm(null)
  assert.deepEqual(problems(form), { company_name: 'Enter the company name.' })
  assert.deepEqual(problems({ ...form, company_name: 'New Co' }), {})
})

test('an untouched vendor is sent back as it was', () => {
  const vendor = saved()
  const { p_id, p_vendor, p_addresses } = sent(toForm(vendor), vendor)
  assert.equal(p_id, 7)
  for (const key of ['company_name', 'media_id', 'sub_media_id', 'payment_term_value', 'payment_term_months', 'payment_term_type', 'opening_balance', 'opening_balance_type', 'vendor_account_number', 'vendor_confirm_account_number']) {
    assert.equal(p_vendor[key], vendor[key], key)
  }
  assert.deepEqual(p_addresses, vendor.vendor_addresses)
})

test('another main address is another row; each row keeps its contents', () => {
  const vendor = saved()
  const form = toForm(vendor)
  const { p_addresses } = sent(swapMainBilling(form, form.other_billing[0].key), vendor)
  assert.deepEqual(p_addresses.map((row) => [row.id, row.address, row.is_default]), [[22, '2 Link Road', true], [21, '1 Ring Road', false]])
})

test('a new address has no id, so that the database gives it one', () => {
  const form = { ...toForm(null), company_name: 'New Co', other_billing: [{ ...blankAddress(), address_line1: '3 Dock Road' }] }
  assert.deepEqual(sent(form).p_addresses.map((row) => 'id' in row), [false, false])
})

test('a payment term is in days or in months, never both', () => {
  const vendor = saved()
  const months = sent({ ...toForm(vendor), credit_period: '2', credit_period_unit: 'months' }, vendor).p_vendor
  assert.deepEqual([months.payment_term_value, months.payment_term_months], [null, 2])
  assert.deepEqual([toForm(saved({ payment_term_value: null, payment_term_months: 2 })).credit_period_unit, toForm(vendor).credit_period_unit], ['months', 'days'])
})

test('account numbers must match, and an IFSC has its shape', () => {
  const form = { ...toForm(null), company_name: 'New Co', country: 'India' }
  assert.ok(problems({ ...form, vendor_account_number: '123', vendor_confirm_account_number: '124' }).vendor_confirm_account_number)
  assert.ok(problems({ ...form, vendor_ifsc_code: 'HDFC1' }).vendor_ifsc_code)
  assert.equal(problems({ ...form, vendor_ifsc_code: 'HDFC0001234' }).vendor_ifsc_code, undefined)
  // A vendor abroad has another kind of code there, and an old odd one stays until it is changed.
  assert.equal(problems({ ...form, country: 'United Arab Emirates', vendor_ifsc_code: 'EBILAEAD' }).vendor_ifsc_code, undefined)
  const old = saved({ vendor_ifsc_code: 'ODD' })
  assert.equal(problems(toForm(old), old).vendor_ifsc_code, undefined)
})

test('a balance from before there were sides: below zero the vendor owed us', () => {
  const form = toForm(saved({ opening_balance: -250, opening_balance_type: null }))
  assert.deepEqual([form.opening_balance, form.opening_balance_type], ['250', 'debit'])
})

test('the one document of an old vendor is listed, once', () => {
  const named = { vendor_document_file_path: 'vendors_documents/a.pdf', vendor_document_file_name: 'a.pdf' }
  assert.equal(VENDOR.read(saved(named)).documents.length, 1)
  assert.equal(VENDOR.read(saved({ ...named, vendor_documents: [{ id: 1, file_path: named.vendor_document_file_path, file_name: 'a.pdf' }] })).documents.length, 1)
})

/* ── The list ─────────────────────────────────────────────────────────────── */

/** Records what is asked of PostgREST. */
const asked = (criteria, sort = null) => {
  const calls = []
  const request = new Proxy({}, { get: (_, name) => (...args) => { calls.push([name, ...args]); return request } })
  narrowVendors(request, { search: '', ...criteria, filters: { ...NO_CRITERIA.filters, ...criteria.filters } }, sort)
  return calls
}

test('filters ask for exactly what was chosen', () => {
  assert.deepEqual(asked({}), [['order', 'id', { ascending: false }]])
  assert.deepEqual(asked({ filters: { media_id: '2', state: 'Gujarat', registration: 'none', status: '0' } }).slice(0, -1), [
    ['eq', 'media_id', 2], ['eq', 'place.state', 'Gujarat'], ['is', 'registration', null], ['or', 'status.is.null,status.neq.1'],
  ])
  assert.equal(vendorColumns('*', NO_CRITERIA.filters), '*')
  assert.match(vendorColumns('*', { city: 'Surat' }), /place:vendor_addresses!inner/)
})

test('a phone number is searched by its last ten digits, a name is not', () => {
  assert.match(asked({ search: '+91 98765 00001' })[0][1], /contact\.ilike\.[^,]*9876500001/)
  assert.doesNotMatch(asked({ search: 'Kite 12345' })[0][1], /(^|,)contact\./)
})

test('a "/" search becomes filters, and a step without a match says which', () => {
  const catalog = {
    media: [{ id: 1, name: 'Hoarding' }], subMedia: [{ id: 11, media_id: 1, name: 'Unipole' }],
    facets: [{ state: 'Gujarat', country: 'India', city: 'Surat' }],
  }
  const whole = resolveSlashSearch('/gujarat/india/hoarding/unipole', catalog)
  assert.equal(whole.unmatched, null)
  assert.deepEqual([whole.filters.state, whole.filters.country, String(whole.filters.media_id), String(whole.filters.sub_media_id)], ['Gujarat', 'India', '1', '11'])
  assert.equal(resolveSlashSearch('/zzz', catalog).unmatched.raw, 'zzz')
  assert.equal(resolveSlashSearch('kite', catalog), null)
})
