// The client form's rules and what it sends to save_client(). Every company,
// GSTIN and phone number here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLIENT } from '../src/lib/clientRecord.js'
import { entityTypeFrom, gstinCheckDigit, taxpayerToPartyFields } from '../src/lib/gstin.js'
import {
  addressLine, addressProblems, applyGstFields, billPending as pendingOf, blankAddress, blankBill as newBill, cleanCode, formToParty, gstinProblem,
  nameKey, openingFromBills as openingOf, partyProblems, partyToForm, swapMainBilling, toHundredths, toNumber, undoGstFields,
} from '../src/lib/partyRecord.js'

const clientToForm = (client) => partyToForm(client, CLIENT)
const clientProblems = (form, original) => partyProblems(form, original, CLIENT)
const formToClient = (form, original) => { const { party, ...rest } = formToParty(form, original, CLIENT); return { client: party, ...rest } }
const billPending = (bill) => pendingOf(bill, CLIENT)
const openingFromBills = (bills) => openingOf(bills, CLIENT)
const blankBill = () => newBill(CLIENT)

const gstinFor = (state, pan) => { const body = `${state}${pan}1Z`; return body + gstinCheckDigit(`${body}0`) }
const GUJARAT = gstinFor('24', 'AAACB1234C')
const MAHARASHTRA = gstinFor('27', 'AAACB1234C')

const saved = (more = {}) => ({
  id: 7, company_name: 'Blue Kite Foods Pvt Ltd', status: 1, gstin: GUJARAT, pan_number: 'AAACB1234C',
  registration: 'Registered', country: 'India', address_line1: '1 Ring Road', city: 'Surat', state: 'Gujarat', pincode: '395007',
  shipping_same_as_billing: true, client_addresses: [], client_opening_bills: [], client_documents: [], ...more,
})
const form = (more = {}) => ({ ...clientToForm(null), company_name: 'New Co', ...more })

test('a new client needs only a name', () => {
  assert.deepEqual(clientProblems(clientToForm(null)), { company_name: 'Enter the company name.' })
  assert.deepEqual(clientProblems(form()), {})
  assert.equal(form().registration, 'Unregistered')
  assert.ok(clientProblems(form({ company_name: 'x'.repeat(101) })).company_name)
  assert.equal(clientProblems(form({ company_name: 'x'.repeat(100) })).company_name, undefined)
})

test('an untouched client is sent back exactly as it was', () => {
  const client = saved({
    company_name: 'Blue  Kite Foods Pvt Ltd', contact_person: 'Asha Rao', designation: 'Head', country_dialcode: 91, contact: 9876500001,
    alternate_dialcode: 971, alternate_contact: 501234567, email: 'asha@example.invalid', gstin_date: '2019-07-01',
    entity_type: 'Private limited company', cin: 'U15400GJ2015PTC082345', tds_percentage: '2', tds_section: '194C',
    billing_address_name: 'Head office', address_line2: null, credit_period: 2, credit_period_unit: 'months', late_interest_rate: 18.5,
    opening_balance: null, opening_balance_type: null, shipping_same_as_billing: false,
    client_addresses: [
      { id: 1, kind: 'billing', address_name: 'Mumbai', gstin: MAHARASHTRA, address_line1: '2 Link Road', state: 'Maharashtra', country: 'India', is_default: false },
      { id: 2, kind: 'shipping', address_name: 'Store', party_name: 'Kite Store', address_line1: '3 Dock Road', country: 'India', is_default: false },
      { id: 3, kind: 'shipping', address_name: 'Depot', address_line1: '4 Yard', country: 'India', contact: 9876500002, country_dialcode: 91, is_default: true },
    ],
  })
  const sent = formToClient(clientToForm(client), client)
  for (const [field, value] of Object.entries(sent.client)) assert.deepEqual(value, client[field] ?? null, field)
  assert.deepEqual(sent.addresses.map((a) => [a.id, a.kind, a.is_default]), [[1, 'billing', false], [2, 'shipping', false], [3, 'shipping', true]])
  assert.equal(sent.addresses[1].party_name, 'Kite Store')
  assert.equal(sent.addresses[2].contact, 9876500002)
  assert.deepEqual(clientProblems(clientToForm(client), client), {})
})

test('text is trimmed, codes are cleaned and blanks become null', () => {
  const { client } = formToClient(form({ company_name: '  New   Co ', gstin: ` ${GUJARAT.slice(0, 2)} ${GUJARAT.slice(2).toLowerCase()}`, pan_number: 'aaacb-1234-c', email: ' a@b.in ', contact: '98765 00001', city: '  ' }))
  assert.equal(client.company_name, 'New Co')
  assert.equal(client.gstin, GUJARAT)
  assert.equal(client.pan_number, 'AAACB1234C')
  assert.equal(client.email, 'a@b.in')
  assert.equal(client.contact, 9876500001)
  assert.equal(client.country_dialcode, 91)
  assert.equal(client.city, null)
  assert.equal(client.alternate_dialcode, null, 'no dial code without a number')
  assert.equal(cleanCode('24 aaacb 1234 c1z5 and more', 15), '24AAACB1234C1Z5')
})

test('a GSTIN is checked by length, shape and check digit', () => {
  assert.equal(gstinProblem(GUJARAT), '')
  assert.match(gstinProblem(GUJARAT.slice(0, 14)), /15 characters. This one has 14/)
  assert.match(gstinProblem('ABCDEFGHIJKLMNO'), /not a GSTIN/)
  const wrongEnd = GUJARAT.slice(0, 14) + (GUJARAT[14] === '1' ? '2' : '1')
  assert.match(gstinProblem(wrongEnd), /typo/)
  assert.ok(clientProblems(form({ gstin: wrongEnd, registration: 'Registered' })).gstin)
})

test('registration and GSTIN agree', () => {
  assert.match(clientProblems(form({ registration: 'Registered' })).gstin, /choose Unregistered/)
  assert.match(clientProblems(form({ registration: 'Composition' })).gstin, /choose Unregistered/)
  assert.match(clientProblems(form({ gstin: GUJARAT })).registration, /Choose Registered/)
  assert.deepEqual(clientProblems(form({ gstin: GUJARAT, registration: 'Composition' })), {})
  assert.deepEqual(clientProblems(form({ registration: 'Other' })), {})
})

test('PAN: its shape, and the same as inside the GSTIN', () => {
  assert.match(clientProblems(form({ pan_number: 'AAACB123' })).pan_number, /five letters/)
  assert.match(clientProblems(form({ gstin: GUJARAT, registration: 'Registered', pan_number: 'AAACX1234C' })).pan_number, /inside the GSTIN/)
  assert.deepEqual(clientProblems(form({ gstin: GUJARAT, registration: 'Registered', pan_number: 'AAACB1234C' })), {})
})

test('CIN is for companies only', () => {
  assert.match(clientProblems(form({ entity_type: 'Private limited company', cin: 'U15400' })).cin, /21 characters/)
  assert.deepEqual(clientProblems(form({ entity_type: 'Private limited company', cin: 'U15400GJ2015PTC082345' })), {})
  assert.equal(formToClient(form({ entity_type: 'LLP', cin: 'U15400GJ2015PTC082345' })).client.cin, null)
  assert.deepEqual(clientProblems(form({ entity_type: 'LLP', cin: 'U15400' })), {})
})

test('phones, email, PIN code and percentages', () => {
  assert.match(clientProblems(form({ contact: '98765' })).contact, /10 digits/)
  assert.match(clientProblems(form({ alternate_contact: '123', alternate_dialcode: '971' })).alternate_contact, /country code/)
  assert.deepEqual(clientProblems(form({ alternate_contact: '501234567', alternate_dialcode: '971' })), {})
  assert.ok(clientProblems(form({ email: 'asha@' })).email)
  assert.ok(clientProblems(form({ pincode: '39500' })).pincode)
  assert.deepEqual(clientProblems(form({ pincode: 'SW1A 1AA', country: 'United Kingdom' })), {})
  assert.ok(clientProblems(form({ tds_percentage: '101' })).tds_percentage)
  assert.ok(clientProblems(form({ late_interest_rate: '-1' })).late_interest_rate)
  assert.ok(clientProblems(form({ credit_period: '1.5' })).credit_period)
  assert.deepEqual(clientProblems(form({ credit_period: '0', late_interest_rate: '24', tds_percentage: '0.1' })), {})
})

test('credit period and opening balance are sent whole or not at all', () => {
  const sent = (more) => formToClient(form(more)).client
  assert.deepEqual([sent({ credit_period: '15' }).credit_period, sent({ credit_period: '15' }).credit_period_unit], [15, 'days'])
  assert.deepEqual([sent({}).credit_period, sent({}).credit_period_unit], [null, null])
  assert.deepEqual([sent({ opening_balance: '1,250.50', opening_balance_type: 'credit' }).opening_balance, sent({ opening_balance: '1,250.50', opening_balance_type: 'credit' }).opening_balance_type], [1250.5, 'credit'])
  assert.deepEqual([sent({ opening_balance: '0' }).opening_balance, sent({ opening_balance: '0' }).opening_balance_type], [null, null])
  assert.ok(clientProblems(form({ opening_balance: '-5' })).opening_balance)
  assert.ok(clientProblems(form({ opening_balance: 'abc' })).opening_balance)
  assert.equal(toNumber(''), null)
  assert.ok(Number.isNaN(toNumber('12x')))
})

test('bills add up as the database adds them', () => {
  const bill = (more) => ({ ...blankBill(), ...more })
  assert.deepEqual(openingFromBills([bill({ total_amount: '1000', received_amount: '200' }), bill({ bill_type: 'credit_note', total_amount: '300' })]), { amount: 500, type: 'debit' })
  assert.deepEqual(openingFromBills([bill({ total_amount: '100' }), bill({ bill_type: 'sale_return', total_amount: '400' }), bill({ bill_type: 'debit_note', total_amount: '50' })]), { amount: 250, type: 'credit' })
  assert.deepEqual(openingFromBills([bill({ total_amount: '0.1' }), bill({ total_amount: '0.2' })]), { amount: 0.3, type: 'debit' })
  assert.deepEqual(openingFromBills([]), { amount: 0, type: 'debit' })
  // What each line shows adds up to the total under it.
  assert.deepEqual(billPending(bill({ bill_type: 'sale_return', total_amount: '300', received_amount: '50' })), { label: 'Sale return', amount: -250 })
  assert.deepEqual([billPending(bill({ total_amount: 'x' })).amount, billPending(bill({ bill_type: 'credit_note' })).amount], [0, 0])
})

test('amounts and rates are rounded as the database rounds them, before they are shown or sent', () => {
  assert.deepEqual(['3.005', '1.005', '0.004', '1,250.505', '999999999999.99', ''].map(toHundredths), [3.01, 1.01, 0, 1250.51, 999999999999.99, null])
  const bills = (...rows) => form({ bill_wise: true, bills: rows.map((row, index) => ({ ...blankBill(), bill_number: `${index}`, ...row })) })
  const twice = bills({ total_amount: '10.005' }, { total_amount: '10.005', received_amount: '3.004' })
  assert.deepEqual(formToClient(twice).bills.map((bill) => [bill.total_amount, bill.received_amount]), [[10.01, 0], [10.01, 3]])
  assert.deepEqual(openingFromBills(twice.bills), { amount: 17.02, type: 'debit' }, 'the total is the sum of what is saved')
  assert.equal(formToClient(form({ opening_balance: '75.255' })).client.opening_balance, 75.26)
  assert.deepEqual([formToClient(form({ opening_balance: '0.004' })).client.opening_balance, formToClient(form({ opening_balance: '0.004' })).client.opening_balance_type], [null, null])
  assert.equal(formToClient(form({ late_interest_rate: '12.345' })).client.late_interest_rate, 12.35)
  assert.equal(formToClient(form({ late_interest_rate: '0.0000001' })).client.late_interest_rate, 0)
  // Less than half a paisa is no amount, and a word is not a zero.
  assert.equal(Object.keys(clientProblems(bills({ total_amount: '0.004' }))).length, 1)
  assert.equal(Object.keys(clientProblems(bills({ total_amount: '5', received_amount: 'abc' }))).length, 1)
})

test('bills that add up to more than the balance can hold are stopped here', () => {
  const bills = (...types) => form({ bill_wise: true, bills: types.map((type, index) => ({ ...blankBill(), key: `b${index}`, bill_number: `${index}`, bill_type: type, total_amount: '999999999999.99' })) })
  assert.deepEqual(Object.keys(clientProblems(bills('sale', 'debit_note'))), ['bill:b1:total_amount'])
  assert.deepEqual(Object.keys(clientProblems(bills('credit_note', 'sale_return'))), ['bill:b1:total_amount'])
  assert.deepEqual(clientProblems(bills('sale', 'credit_note')), {}, 'what is owed each way cancels out')
})

test('a bill number has at most 60 characters', () => {
  const numbered = (length) => form({ bill_wise: true, bills: [{ ...blankBill(), bill_number: 'x'.repeat(length), total_amount: '5' }] })
  assert.deepEqual(clientProblems(numbered(60)), {})
  assert.equal(Object.values(clientProblems(numbered(61)))[0], 'Use at most 60 characters.')
})

test('characters a database cannot hold are left out', () => {
  const { client, addresses } = formToClient(form({
    company_name: 'Blue\0 Kite \ud83d', contact_person: '\udc00', city: 'Surat 🙂',
    other_billing: [{ ...blankAddress(), address_line1: '2 Link\0 Road' }],
  }))
  assert.deepEqual([client.company_name, client.contact_person, client.city, addresses[0].address_line1], ['Blue Kite', null, 'Surat 🙂', '2 Link Road'])
  assert.equal(nameKey('Blue Kite\ud83d'), 'blue kite')
  assert.ok(clientProblems(form({ company_name: '\0' })).company_name)
})

test('a value longer than its box is named', () => {
  assert.match(clientProblems(form({ city: 'x'.repeat(101) })).city, /^City: use at most 100 characters/)
  assert.match(addressProblems({ ...blankAddress(), address_line1: 'x'.repeat(301) }).address_line1, /^Address: use at most 300/)
  assert.match(addressProblems({ ...blankAddress('United Kingdom'), address_line1: 'x', pincode: 'x'.repeat(13) }).pincode, /^Postal code/)
  assert.deepEqual(addressProblems({ ...blankAddress(), address_line1: 'x'.repeat(300), party_name: 'x'.repeat(150) }), {})
  const old = saved({ city: 'x'.repeat(150) })
  assert.deepEqual(clientProblems({ ...clientToForm(old), email: 'a@b.in' }, old), {}, 'one saved before the rule does not block another change')
})

test('each bill is checked, and empty rows are ignored', () => {
  const good = { ...blankBill(), bill_number: 'INV-1', total_amount: '1,000', bill_date: '2026-03-01', due_date: '2026-03-31' }
  const rows = (...bills) => form({ bill_wise: true, opening_balance: 'ignored', bills })
  assert.deepEqual(clientProblems(rows(good, blankBill())), {})
  assert.deepEqual(formToClient(rows(good, blankBill())).bills, [{ bill_number: 'INV-1', bill_date: '2026-03-01', due_date: '2026-03-31', bill_type: 'sale', total_amount: 1000, received_amount: 0 }])
  assert.equal(formToClient(rows(good)).client.opening_balance, null, 'the database works the balance out')
  const twin = { ...good, key: 'twin', bill_number: ' inv-1 ' }
  assert.match(clientProblems(rows(good, twin))['bill:twin:bill_number'], /twice/)
  const bad = { ...good, key: 'bad', bill_number: '', total_amount: '0', due_date: '2026-02-01' }
  assert.deepEqual(Object.keys(clientProblems(rows(bad))).sort(), ['bill:bad:bill_number', 'bill:bad:due_date', 'bill:bad:total_amount'])
  assert.match(clientProblems(rows({ ...good, key: 'over', received_amount: '1001' }))['bill:over:received_amount'], /more than/)
  assert.deepEqual(formToClient(form({ bill_wise: false, bills: [good] })).bills, [])
})

test('shipping follows billing, or needs an address in use', () => {
  assert.ok(clientProblems(form({ shipping_same_as_billing: false })).shipping)
  const store = { ...blankAddress(), address_line1: '3 Dock Road' }
  assert.ok(clientProblems(form({ shipping_same_as_billing: false, shipping: [store] })).shipping, 'none chosen')
  const chosen = form({ shipping_same_as_billing: false, shipping: [store], shipping_in_use: store.key })
  assert.deepEqual(clientProblems(chosen), {})
  assert.equal(formToClient(chosen).addresses[0].is_default, true)
  assert.deepEqual(formToClient({ ...chosen, shipping_same_as_billing: true }).addresses, [], 'an unsaved one is dropped when shipping follows billing')
})

test('saved shipping addresses survive while shipping follows billing', () => {
  const row = { id: 3, client_id: 7, kind: 'shipping', address_name: 'Depot', address_line1: '4 Yard', country: 'India', is_default: true }
  const client = saved({ client_addresses: [row] })
  const edited = clientToForm(client)
  edited.shipping[0].address_line1 = 'changed out of sight'
  assert.deepEqual(formToClient(edited, client).addresses, [row])
})

test('address cards are checked one by one', () => {
  const card = { ...blankAddress(), gstin: 'BAD', pincode: '12', contact: '12', email: 'x' }
  const problems = clientProblems(form({ other_billing: [card] }))
  assert.deepEqual(Object.keys(problems).map((key) => key.split(':')[2]).sort(), ['contact', 'email', 'gstin', 'pincode'])
  assert.match(clientProblems(form({ other_billing: [{ ...blankAddress(), key: 'k', address_name: 'Only a name' }] }))['address:k:address_line1'], /Enter the address/)
  assert.deepEqual(clientProblems(form({ other_billing: [{ ...blankAddress(), key: 'k', address_name: 'Place of supply', state: 'Goa' }] })), {})
})

test('an old slip does not block an unrelated change', () => {
  const client = saved({
    gstin: '24ABC', pan_number: 'XX', email: 'not an email', contact: 123, country_dialcode: 91, pincode: '1', registration: 'Registered',
    company_name: 'y'.repeat(120), shipping_same_as_billing: false,
    client_addresses: [{ id: 1, kind: 'shipping', address_name: 'No address', country: 'India', is_default: true }],
  })
  const edited = { ...clientToForm(client), designation: 'Director' }
  assert.deepEqual(clientProblems(edited, client), {})
  assert.deepEqual(Object.keys(clientProblems({ ...edited, email: 'still wrong' }, client)), ['email'])
})

test('a GSTIN fills what is empty or was filled before, never what was typed', () => {
  const first = applyGstFields(form({ company_name: '', registration: 'Unregistered' }), { pan_number: 'AAACB1234C', state: 'Gujarat', registration: 'Registered', company_name: 'BLUE KITE' })
  assert.equal(first.form.company_name, 'BLUE KITE')
  assert.equal(first.form.registration, 'Registered')
  const second = applyGstFields({ ...first.form, company_name: 'Blue Kite (Surat)' }, { pan_number: 'AAACX9999C', state: 'Maharashtra', company_name: 'OTHER' }, first.filled)
  assert.equal(second.form.company_name, 'Blue Kite (Surat)', 'typed over, so it stays')
  assert.equal(second.form.state, 'Maharashtra', 'filled before, so it follows')
  assert.equal(second.form.pan_number, 'AAACX9999C')
  const typed = applyGstFields(form({ state: 'Goa', pan_number: 'ZZZPZ1111Z' }), { state: 'Gujarat', pan_number: 'AAACB1234C' })
  assert.equal(typed.form.state, 'Goa')
  assert.equal(typed.form.pan_number, 'AAACB1234C', 'the PAN is part of the GSTIN')
})

test('the PAN says what kind of business it is, the directory says it better', () => {
  const pan = (letter) => `AAA${letter}B1234C`
  assert.deepEqual(['P', 'H', 'F', 'C', 'A', 'T', 'G', 'L'].map((letter) => entityTypeFrom({ pan: pan(letter) })),
    ['Proprietorship', 'HUF', 'Partnership firm', 'Private limited company', 'AOP', 'Trust', 'Others', 'Others'])
  assert.equal(entityTypeFrom({ pan: pan('F'), name: 'Everest Realty LLP' }), 'LLP')
  assert.equal(entityTypeFrom({ pan: pan('F'), constitution: 'Limited Liability Partnership' }), 'LLP')
  assert.equal(entityTypeFrom({ pan: pan('C'), constitution: 'Public Limited Company' }), 'Public limited company')
  assert.equal(entityTypeFrom({ pan: pan('T'), constitution: 'Society/ Club/ Trust/ AOP' }), 'Trust')
  assert.equal(entityTypeFrom({ pan: 'SHORT' }), '')
  const fields = taxpayerToPartyFields({ legalName: 'BLUE KITE FOODS', constitution: 'Private Limited Company', taxpayerType: 'Regular', registrationDate: '01/07/2017', address: {} }, GUJARAT)
  assert.deepEqual(fields, { company_name: 'BLUE KITE FOODS', pan_number: 'AAACB1234C', entity_type: 'Private limited company', gstin_date: '2017-07-01', registration: 'Registered', state_code: 'GJ' })
  assert.deepEqual(taxpayerToPartyFields(null, GUJARAT), {})
})

test('billing from another address swaps the two', () => {
  const mumbai = { ...blankAddress(), id: 5, address_name: 'Mumbai', gstin: MAHARASHTRA, address_line1: '2 Link Road', city: 'Mumbai', state: 'Maharashtra', pincode: '400050' }
  const start = { ...clientToForm(saved({ billing_address_name: 'Head office', gstin_date: '2019-07-01' })), other_billing: [mumbai] }
  const swapped = swapMainBilling(start, mumbai.key)
  assert.deepEqual([swapped.billing_address_name, swapped.city, swapped.gstin, swapped.gstin_date], ['Mumbai', 'Mumbai', MAHARASHTRA, ''])
  const [previous] = swapped.other_billing
  assert.deepEqual([previous.id, previous.address_name, previous.city, previous.gstin], [5, 'Head office', 'Surat', GUJARAT])
  const back = swapMainBilling(swapped, previous.key)
  assert.deepEqual([back.billing_address_name, back.city, back.gstin, back.other_billing[0].city], ['Head office', 'Surat', GUJARAT, 'Mumbai'])
})

test('swapping without an own GSTIN keeps the client’s, and an empty main address is not kept', () => {
  const branch = { ...blankAddress(), address_name: 'Branch', address_line1: '9 Pier Road' }
  const same = swapMainBilling({ ...clientToForm(saved()), other_billing: [branch] }, branch.key)
  assert.equal(same.gstin, GUJARAT)
  assert.equal(same.other_billing[0].gstin, '')
  const fromBlank = swapMainBilling(form({ other_billing: [branch] }), branch.key)
  assert.equal(fromBlank.address_line1, '9 Pier Road')
  assert.deepEqual(fromBlank.other_billing, [])
  assert.equal(swapMainBilling(same, 'nobody'), same)
  // A GSTIN is worth keeping even where nobody wrote its address down.
  const pune = { ...branch, gstin: MAHARASHTRA, state: 'Maharashtra' }
  const gujaratOnly = { ...form({ gstin: GUJARAT, registration: 'Registered', state: 'Gujarat' }), other_billing: [pune] }
  const [kept] = swapMainBilling(gujaratOnly, pune.key).other_billing
  assert.deepEqual([kept.gstin, kept.state, kept.address_line1], [GUJARAT, 'Gujarat', ''])
  assert.deepEqual(addressProblems(kept), {})
})

test('small helpers', () => {
  assert.equal(nameKey('  BLUE  kite Foods '), 'blue kite foods')
  assert.equal(addressLine({ address_line1: '3 Dock Road,', address_line2: '', city: 'Surat', state: 'Gujarat', pincode: '395007', country: 'India' }), '3 Dock Road, Surat, Gujarat 395007')
  assert.equal(addressLine({ city: 'Dubai', state: 'Dubai', country: 'United Arab Emirates' }), 'Dubai, Dubai, United Arab Emirates')
  assert.equal(addressLine({}), '')
})

test('a mistyped GSTIN is one mistake, not two', () => {
  const form = { ...clientToForm(null), company_name: 'Blue Kite', gstin: '24AAACB1234C1Z', registration: 'Unregistered' }
  assert.deepEqual(Object.keys(clientProblems(form)), ['gstin'])
})

test('a GSTIN that is taken out takes what it filled in with it', () => {
  const blank = clientToForm(null)
  const { form, filled } = applyGstFields({ ...blank, city: 'Pune' }, { pan_number: 'AAACB1234C', registration: 'Registered', city: 'Surat', address_line1: '1 Ring Road' })
  const gone = undoGstFields({ ...form, address_line1: '2 Ring Road' }, filled, blank)
  assert.deepEqual([gone.form.pan_number, gone.form.registration, gone.form.city, gone.form.address_line1], ['', 'Unregistered', 'Pune', '2 Ring Road'])
  assert.deepEqual(gone.filled, {})
  // Back to the saved GSTIN: the saved PAN is right again.
  const saved = { ...blank, gstin: 'x', pan_number: 'AAACX9999C', registration: 'Composition' }
  const other = applyGstFields(saved, { pan_number: 'AAACB1234C', registration: 'Registered' })
  assert.deepEqual([undoGstFields(other.form, other.filled, saved).form.pan_number, undoGstFields(other.form, other.filled, saved).form.registration], ['AAACX9999C', 'Composition'])
})
