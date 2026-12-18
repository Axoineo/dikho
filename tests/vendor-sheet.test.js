// Vendors to a spreadsheet and back. Every company and number here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { gstinCheckDigit } from '../src/lib/gstin.js'
import { formToParty } from '../src/lib/partyRecord.js'
import { matchColumns, planImport, sampleOf, workbookOf } from '../src/lib/partySheet.js'
import { parseContactFile } from '../src/lib/parseSheet.js'
import { indianStateName, indianStateNamed } from '../src/lib/places.js'
import { VENDOR } from '../src/lib/vendorRecord.js'
import { VENDOR_SHEET } from '../src/lib/vendorSheet.js'
import { buildXlsxBlob } from '../src/lib/xlsx.js'

const names = {
  media: [{ id: 1, name: 'Hoarding' }, { id: 2, name: 'Digital' }],
  subMedia: [{ id: 10, media_id: 1, name: 'Banner' }, { id: 20, media_id: 2, name: 'Banner' }, { id: 21, media_id: 2, name: 'LED wall' }],
}
const context = { ...names, registrations: ['Registered', 'Unregistered', 'Composition', 'Other'], stateName: indianStateName, stateNamed: indianStateNamed }
const plan = (rows, { existing = [], update = false, ...more } = {}) => planImport({
  sheet: VENDOR_SHEET, context: { ...context, ...more }, rows, columns: matchColumns([...new Set(rows.flatMap(Object.keys))], VENDOR_SHEET), existing, update,
})
const one = (row, options) => plan([{ 'Company name': 'New Co', ...row }], options)[0]
const refused = (row, options) => one(row, options).action === 'skip'
const body = '24AAACB1234C1Z'
const saved = {
  id: 7, company_name: 'Blue Kite Outdoor', alias: 'Kite', vendor_type: 'Individual', status: 1, media_id: 2, sub_media_id: 20, country_dialcode: 91, contact: '9876500001',
  gstin: body + gstinCheckDigit(`${body}0`), pan_number: 'AAACB1234C', registration: 'Registered', payment_term_months: 2, payment_term_type: 'Campaign End Date',
  vendor_bank_name: 'Example Bank', vendor_ifsc_code: 'EXMP0001234', vendor_account_number: '001234567890123456', vendor_confirm_account_number: '001234567890123456',
  opening_balance: 400, opening_balance_type: 'credit', dispatch_same_as_billing: true,
  vendor_addresses: [{ id: 21, is_default: true, address: '1 Ring Road', city: 'Surat', state: 'Gujarat', zipcode: '395007', country: 'India' }],
  vendor_dispatch_addresses: [], vendor_opening_bills: [], vendor_documents: [],
}

test('every column has its own header, and its own names find it', () => {
  const headers = VENDOR_SHEET.columns.map(({ header }) => header)
  assert.equal(new Set(headers).size, headers.length)
  assert.deepEqual(matchColumns(headers, VENDOR_SHEET), Object.fromEntries(VENDOR_SHEET.columns.map(({ key, header }) => [key, header])))
})

test('an export comes back with nothing to change, long account number included', async () => {
  const { rows } = await parseContactFile(new File([await buildXlsxBlob(workbookOf([saved], VENDOR_SHEET, names))], 'vendors.xlsx'))
  assert.equal(rows[0]['Account number'], saved.vendor_account_number)
  assert.equal(plan(rows, { existing: [saved], update: true })[0].action, 'same')
})

test('the sample file can be imported as it is', async () => {
  const { rows } = await parseContactFile(new File([await buildXlsxBlob(sampleOf(VENDOR_SHEET, names))], 'sample.xlsx'))
  assert.deepEqual(plan(rows).map((row) => row.action), ['add', 'add'])
})

test('a sub media belongs to the media of its row, or to only one', () => {
  const ids = (row) => { const { party } = formToParty(one(row).form, null, VENDOR); return [Number(party.media_id), Number(party.sub_media_id)] }
  assert.deepEqual(ids({ Media: 'digital', 'Sub media': 'banner' }), [2, 20])
  assert.deepEqual(ids({ 'Sub media': 'LED Wall' }), [2, 21])
  assert.ok(refused({ 'Sub media': 'Banner' }))
  assert.ok(refused({ Media: 'Hoarding', 'Sub media': 'LED wall' }))
  assert.ok(refused({ Media: 'Skywriting' }))
  assert.ok(refused({ Media: 'Digital' }, { media: [] }))
})

test('an account number that Excel shortened is refused, not guessed', () => {
  assert.equal(one({ 'Account number': "'001234" }).form.vendor_account_number, '001234')
  assert.ok(refused({ 'Account number': '1.23457E+15' }))
  assert.ok(refused({ 'Account number': '1.23456789012345E+17' }))
})

test('types and payment terms are read in the words people use', () => {
  const { form } = one({ 'Vendor type': 'Company', 'Payment term': '2 months', 'Payment term counted from': 'campaign end' })
  assert.deepEqual([form.vendor_type, form.credit_period, form.credit_period_unit, form.payment_term_type], ['Organization', '2', 'months', 'Campaign End Date'])
  assert.ok(refused({ 'Vendor type': 'Robot' }))
})
