// Clients to a spreadsheet and back. Every company and number here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CLIENT } from '../src/lib/clientRecord.js'
import { CLIENT_SHEET } from '../src/lib/clientSheet.js'
import { formToParty, partyToForm } from '../src/lib/partyRecord.js'
import {
  matchColumns as match, pickHeader, planImport, readDate, readPhoneCell, sampleOf, wantsGstDetails, withGstDetails as addDetails, workbookOf,
} from '../src/lib/partySheet.js'
import { gstinCheckDigit } from '../src/lib/gstin.js'
import { parseContactFile } from '../src/lib/parseSheet.js'
import { indianStateName, indianStateNamed } from '../src/lib/places.js'
import { buildXlsxBlob } from '../src/lib/xlsx.js'

const CLIENT_COLUMNS = CLIENT_SHEET.columns
const matchColumns = (headers) => match(headers, CLIENT_SHEET)
const pickClientHeader = (matrix) => pickHeader(matrix, CLIENT_SHEET)
const planClientImport = ({ rows, columns, existing, update, ...context }) => planImport({ sheet: CLIENT_SHEET, context, rows, columns, existing, update })
const clientsWorkbook = (rows) => workbookOf(rows, CLIENT_SHEET)
const sampleWorkbook = () => sampleOf(CLIENT_SHEET)
const withGstDetails = (row, taxpayer, stateName) => addDetails(row, taxpayer, CLIENT_SHEET, { stateName })
const clientToForm = (client) => partyToForm(client, CLIENT)
const formToClient = (form, original) => { const { party, ...rest } = formToParty(form, original, CLIENT); return { client: party, ...rest } }

const gstinFor = (state, pan) => { const body = `${state}${pan}1Z`; return body + gstinCheckDigit(`${body}0`) }
const GUJARAT = gstinFor('24', 'AAACB1234C')
const places = { stateName: indianStateName, stateNamed: indianStateNamed }
const registrations = ['Registered', 'Unregistered', 'Composition', 'Other']

/** Plans an import from a list of { header: cell } rows. */
const plan = (rows, { existing = [], update = false } = {}) => planClientImport({
  rows, columns: matchColumns([...new Set(rows.flatMap(Object.keys))]), existing, update, registrations, ...places,
})
const one = (row, options) => plan([row], options)[0]

const saved = (more = {}) => ({
  id: 7, company_name: 'Blue Kite Foods', status: 1, contact_person: 'Asha Rao', country_dialcode: 91, contact: 9876500001, email: 'asha@example.invalid',
  gstin: GUJARAT, pan_number: 'AAACB1234C', registration: 'Registered', entity_type: 'Private limited company', gstin_date: '2019-07-01',
  address_line1: '1 Ring Road', city: 'Surat', state: 'Gujarat', pincode: '395007', country: 'India', shipping_same_as_billing: true,
  client_addresses: [], client_opening_bills: [], client_documents: [], ...more,
})

test('every column has its own header, and its own names find it', () => {
  const headers = CLIENT_COLUMNS.map(({ header }) => header)
  assert.equal(new Set(headers).size, headers.length)
  assert.deepEqual(matchColumns(headers), Object.fromEntries(CLIENT_COLUMNS.map(({ key, header }) => [key, header])))
})

test('HisabKitab’s headers, and other common ones, are recognised', () => {
  const found = matchColumns(['Name', 'Group', 'GSTIN', 'Billing Address Line 1', 'Billing Address Line 2', 'Billing City', 'Billing State', 'Billing Pincode', 'Contact Person Name', 'Phone Number 1', 'Phone Number 2', 'Email', 'PAN', 'Type Of Entity', 'GST Registration Type', 'Credit Period', 'Credit Period Type', 'Late Payment Interest Rate', 'Shipping Address Line 1', 'Shipping Pincode'])
  assert.deepEqual([found.company_name, found.address_line1, found.pincode, found.contact, found.alternate_contact, found.entity_type, found.registration, found.credit_period_unit, found['ship:pincode']],
    ['Name', 'Billing Address Line 1', 'Billing Pincode', 'Phone Number 1', 'Phone Number 2', 'Type Of Entity', 'GST Registration Type', 'Credit Period Type', 'Shipping Pincode'])
  assert.equal(Object.values(found).includes('Group'), false)
  assert.equal(matchColumns(['City', 'Billing City']).city, 'Billing City')
  assert.deepEqual(matchColumns(['Remarks']), {})
  // One phone column is the phone, whatever it is called; next to a mobile it is the second.
  assert.deepEqual(matchColumns(['Telephone']), { contact: 'Telephone' })
  assert.deepEqual(matchColumns(['Telephone', 'Mobile']), { contact: 'Mobile', alternate_contact: 'Telephone' })
})

test('HisabKitab’s own export imports as it is', () => {
  // Headers and values as HisabKitab's ledger export wrote them on 2026-12-19.
  const [row] = plan([{
    'Ledger Name*': 'Blue Kite Foods', Group: 'Customers', GSTIN: GUJARAT, 'Gst Registration Type': 'GST Register Regular', 'Entity Type': 'Private Limited Company (C)',
    'Person Name': 'Asha Rao', 'Person Email': 'asha@example.invalid', 'Billing State': 'Gujarat', 'Billing Country': 'India', 'Credit Period Type': 'Month', 'Opening Balance': '0', 'Opening Balance Type': 'Dr', Status: 'Active',
  }])
  assert.equal(row.action, 'add', row.reason)
  assert.deepEqual([row.form.registration, row.form.entity_type, row.form.contact_person, row.form.email], ['Registered', 'Private limited company', 'Asha Rao', 'asha@example.invalid'])
  for (const [text, entity] of [['Partnership Firm (F)', 'Partnership firm'], ['Proprietorship (P)', 'Proprietorship'], ['AOP (T)', 'AOP']]) {
    assert.equal(one({ 'Ledger Name*': 'Blue Kite Foods', 'Entity Type': text }).form.entity_type, entity, text)
  }
  assert.equal(one({ 'Ledger Name*': 'Blue Kite Foods', 'Entity Type': 'Spaceship (Z)' }).action, 'skip')
})

test('title rows above the headers are skipped', () => {
  assert.equal(pickClientHeader([['Customer list'], ['As on 31-03-2026'], ['Name', 'GSTIN', 'City'], ['Blue Kite', GUJARAT, 'Surat']]), 2)
  assert.equal(pickClientHeader([['a', 'b']]), 0)
})

test('an exported file comes back unchanged', async () => {
  const client = saved({
    alternate_dialcode: 971, alternate_contact: 501234567, designation: 'Head, marketing', cin: 'U15400GJ2015PTC082345', tds_percentage: '2', tds_section: '194C',
    billing_address_name: 'Head office', address_line2: 'Near "City" Mall, 2nd floor', credit_period: 2, credit_period_unit: 'months', late_interest_rate: 18.5,
    opening_balance: 1250.5, opening_balance_type: 'credit', shipping_same_as_billing: false,
    client_addresses: [
      { id: 1, kind: 'shipping', address_name: 'Depot', party_name: 'Kite Depot', address_line1: '4 Yard', city: 'Mumbai', state: 'Maharashtra', pincode: '400013', country: 'India', contact_person: 'Ravi', country_dialcode: 91, contact: 9876500002, email: 'ravi@example.invalid', gstin: null, is_default: true },
      { id: 2, kind: 'billing', address_name: 'Other', address_line1: '5 Yard', country: 'India', is_default: false },
    ],
  })
  const blob = buildXlsxBlob(clientsWorkbook([client]))
  const table = await parseContactFile({ name: 'clients.xlsx', arrayBuffer: () => blob.arrayBuffer() }, { pickHeader: pickClientHeader })
  const columns = matchColumns(table.columns)
  // Blank columns carry no cells, so only the filled ones come back.
  const again = (existing, update) => planClientImport({ rows: table.rows, columns, existing, update, registrations, ...places })
  assert.equal(again([client], true)[0].action, 'same')
  assert.equal(again([client], false)[0].reason, 'Already in the list.')

  // Into an empty list it becomes the same client, but for the second billing address.
  const [added] = again([], false)
  assert.equal(added.action, 'add')
  const sent = formToClient(added.form)
  for (const [field, value] of Object.entries(sent.client)) assert.deepEqual(value, client[field] ?? null, field)
  const { id, ...depot } = client.client_addresses[0]
  assert.deepEqual(sent.addresses, [{ ...depot, address_line2: null }])
  assert.equal(id, 1)
})

test('the sample file imports as it is', () => {
  const { headers, rows } = sampleWorkbook()
  const table = rows.map((row) => Object.fromEntries(headers.map((header, index) => [header, String(row[index])])))
  assert.deepEqual(plan(table).map(({ action, reason }) => [action, reason]), [['add', ''], ['add', '']])
})

test('a new row needs only a name; its GSTIN fills what it implies', () => {
  const bare = one({ Name: '  Blue   Kite ' })
  assert.deepEqual([bare.action, bare.form.company_name, bare.form.registration], ['add', 'Blue Kite', 'Unregistered'])
  const { form } = one({ Name: 'Blue Kite', GSTIN: ` ${GUJARAT.toLowerCase()} ` })
  assert.deepEqual([form.gstin, form.pan_number, form.state, form.country, form.registration, form.entity_type], [GUJARAT, 'AAACB1234C', 'Gujarat', 'India', 'Registered', 'Private limited company'])
  const told = one({ Name: 'Blue Kite', GSTIN: GUJARAT, State: 'maharashtra', 'GST Registration Type': 'Composition', 'Type Of Entity': 'Trust' }).form
  assert.deepEqual([told.state, told.registration, told.entity_type], ['Maharashtra', 'Composition', 'Trust'], 'what the file says wins')
})

test('rows that cannot be saved say why', () => {
  const reason = (row, options) => { const item = one({ Name: 'A', ...row }, options); assert.equal(item.action, 'skip', JSON.stringify(row)); return item.reason }
  assert.match(reason({ Name: '' , City: 'Surat' }), /No company name/)
  assert.equal(one({ Name: '' , City: 'Surat' }).name, 'Surat')
  assert.match(reason({ GSTIN: GUJARAT.slice(0, 14) }), /15 characters. This one has 14/)
  assert.match(reason({ GSTIN: `${GUJARAT}9` }), /This one has 16/)
  assert.match(reason({ GSTIN: GUJARAT, PAN: 'AAACX1234C' }), /inside the GSTIN/)
  assert.match(reason({ 'GST Registration Type': 'Regular' }), /choose Unregistered/)
  assert.match(reason({ 'GST Registration Type': 'SEZ' }), /"SEZ" is not a GST registration/)
  assert.match(reason({ Phone: '98765' }), /10 digits/)
  assert.match(reason({ Phone: '9.19877E+11' }), /shortened/)
  assert.match(reason({ Email: 'asha@' }), /email/)
  assert.match(reason({ 'PIN code': '39500' }), /6 digits/)
  assert.match(reason({ 'GSTIN date': '31/02/2026' }), /is not a date/)
  assert.match(reason({ Status: 'maybe' }), /Active or Inactive/)
  assert.match(reason({ 'Type of entity': 'Club' }), /type of business/)
  assert.match(reason({ 'Credit period': 'soon' }), /whole number/)
  assert.match(reason({ 'Opening balance': 'lots' }), /amount/)
  assert.match(reason({ 'Same as billing': 'perhaps' }), /Yes or No/)
  assert.match(reason({ 'Shipping city': 'x'.repeat(101) }), /City: use at most 100 characters/)
  assert.match(reason({ Name: 'x'.repeat(101) }), /Company name: use at most 100 characters/)
})

test('repeated names: in the file, in the list, and twice in the list', () => {
  assert.deepEqual(plan([{ Name: 'Blue Kite' }, { Name: 'BLUE  kite' }]).map(({ action, reason }) => [action, reason]), [['add', ''], ['skip', 'The same name is in an earlier row.']])
  assert.equal(one({ Name: 'blue kite foods' }, { existing: [saved()] }).reason, 'Already in the list.')
  assert.match(one({ Name: 'Blue Kite Foods' }, { existing: [saved(), saved({ id: 8 })], update: true }).reason, /More than one client/)
})

test('an update changes what the file says and keeps the rest', () => {
  const existing = [saved()]
  const item = one({ Name: 'BLUE KITE FOODS', City: 'Vadodara', Email: '', Designation: '-', 'Opening balance': '1,500 Cr' }, { existing, update: true })
  assert.equal(item.action, 'update')
  const { client } = formToClient(item.form, item.original)
  assert.deepEqual([client.company_name, client.city, client.email, client.designation, client.opening_balance, client.opening_balance_type], ['Blue Kite Foods', 'Vadodara', 'asha@example.invalid', null, 1500, 'credit'])
  assert.equal(one({ Name: 'Blue Kite Foods', City: 'Surat' }, { existing, update: true }).action, 'same')
  // An old slip in a field the file does not touch is no reason to stop.
  assert.equal(one({ Name: 'Blue Kite Foods', City: 'Pune' }, { existing: [saved({ email: 'nonsense' })], update: true }).action, 'update')
})

test('a cell with nothing a database can hold is an empty cell', () => {
  const existing = [{ id: 1, company_name: 'A', status: 1, city: 'Surat', country: 'India', registration: 'Unregistered' }]
  const same = one({ Name: 'A\0', City: '\0', Email: '\ud83d' }, { existing, update: true })
  assert.deepEqual([same.action, same.form.city], ['same', 'Surat'])
})

test('a changed GSTIN brings its PAN along', () => {
  const other = gstinFor('27', 'AAACX9999C')
  const { form } = one({ Name: 'Blue Kite Foods', GSTIN: other }, { existing: [saved()], update: true })
  assert.deepEqual([form.gstin, form.pan_number, form.state], [other, 'AAACX9999C', 'Gujarat'], 'the saved state is not overwritten')
})

test('a balance entered bill by bill is left alone, and said so', () => {
  const client = saved({ opening_balance: 100, opening_balance_type: 'debit', client_opening_bills: [{ id: 1, bill_number: '1', bill_type: 'sale', total_amount: 100, received_amount: 0 }] })
  const item = one({ Name: 'Blue Kite Foods', City: 'Pune', 'Opening balance': '5' }, { existing: [client], update: true })
  assert.match(item.note, /bill by bill/)
  assert.equal(formToClient(item.form, item.original).bills.length, 1)
})

test('shipping columns make or change the address in use', () => {
  const added = one({ Name: 'A', 'Shipping address': '9 Dock Road', 'Shipping city': 'Surat' }).form
  assert.deepEqual([added.shipping_same_as_billing, added.shipping.length, added.shipping[0].address_line1], [false, 1, '9 Dock Road'])
  assert.equal(one({ Name: 'A', 'Shipping address': '9 Dock Road', 'Same as billing': 'Yes' }).form.shipping_same_as_billing, true)
  const existing = [saved({ shipping_same_as_billing: false, client_addresses: [{ id: 5, kind: 'shipping', address_name: 'Depot', address_line1: '4 Yard', city: 'Pune', country: 'India', is_default: true }] })]
  const { form, original } = one({ Name: 'Blue Kite Foods', 'Shipping city': 'Mumbai' }, { existing, update: true })
  assert.deepEqual(formToClient(form, original).addresses.map(({ id, city, address_line1 }) => [id, city, address_line1]), [[5, 'Mumbai', '4 Yard']])
})

test('a CIN says what kind of company it is', () => {
  assert.equal(one({ Name: 'A', CIN: 'L15400GJ2015PLC082345' }).form.entity_type, 'Public limited company')
  assert.equal(one({ Name: 'A', CIN: 'U15400GJ2015PTC082345' }).form.entity_type, 'Private limited company')
  assert.match(one({ Name: 'A', CIN: 'U15400GJ2015PTC082345', 'Entity type': 'LLP' }).note, /without the CIN/)
})

test('cells in the many ways people and Excel write them', () => {
  const form = (row) => one({ Name: 'A', ...row }).form
  assert.deepEqual([readDate('43647'), readDate('01/07/2019'), readDate('1-Jul-2019'), readDate('2019-07-01'), readDate('2019-07-01T00:00:00'), readDate('July'), readDate('13/13/2019')], ['2019-07-01', '2019-07-01', '2019-07-01', '2019-07-01', '2019-07-01', '', ''])
  assert.deepEqual(readPhoneCell('+91 98765 00001'), { dialCode: '91', number: '9876500001' })
  assert.deepEqual(readPhoneCell('09876500001'), { dialCode: '91', number: '9876500001' })
  assert.deepEqual(readPhoneCell('919876500001.0'), { dialCode: '91', number: '9876500001' })
  assert.deepEqual(readPhoneCell('9.876500001E9'), { dialCode: '91', number: '9876500001' })
  assert.deepEqual(readPhoneCell('+971 50 123 4567'), { dialCode: '971', number: '501234567' })
  assert.deepEqual([form({ Zip: '395 007' }).pincode, form({ Zip: '395007.0' }).pincode], ['395007', '395007'])
  assert.deepEqual([form({ 'Credit period': '15 days' }).credit_period, form({ 'Credit period': '2 Month' }).credit_period_unit, form({ 'Credit period': '3', 'Credit period type': 'Month' }).credit_period_unit], ['15', 'months', 'months'])
  const side = (text) => { const f = form({ 'Opening balance': text }); return [f.opening_balance, f.opening_balance_type] }
  assert.deepEqual([side('₹ 1,250.50 Dr'), side('500 cr.'), side('-75'), side('Rs. 20')], [['1250.50', 'debit'], ['500', 'credit'], ['75', 'credit'], ['20', 'debit']])
  assert.equal(form({ 'Opening balance': '500', 'Dr/Cr': 'Cr' }).opening_balance_type, 'credit')
  assert.deepEqual([form({ Status: 'Inactive' }).status, form({ Active: 'Yes' }).status], ['0', '1'])
  assert.equal(form({ 'TDS %': '2%' }).tds_percentage, '2')
  assert.equal(form({ Country: 'INDIA' }).country, 'India')
})

test('the GST directory is asked only when it could add something', () => {
  const full = clientToForm(saved())
  assert.equal(wantsGstDetails({ form: full }), false)
  assert.equal(wantsGstDetails({ form: { ...full, gstin_date: '' } }), true)
  assert.equal(wantsGstDetails({ form: { ...full, gstin: '', gstin_date: '' } }), false)
  assert.equal(wantsGstDetails({}), false)
})

test('states are read as people write them, and only in India', () => {
  const state = (cells) => { const { form, note } = one({ Name: 'A', ...cells }); return [form.state, note] }
  for (const [text, name] of [['GUJARAT', 'Gujarat'], ['24-Gujarat', 'Gujarat'], ['mh', 'Maharashtra'], ['Tamilnadu', 'Tamil Nadu'], ['Orissa', 'Odisha'], ['Jammu & Kashmir', 'Jammu and Kashmir']]) {
    assert.deepEqual(state({ State: text }), [name, ''])
  }
  // Kept as written, and said: CGST, SGST or IGST follows from it.
  assert.deepEqual(state({ State: 'Gujrat' }), ['Gujrat', '"Gujrat" is not a state of India. Check the spelling.'])
  assert.deepEqual(state({ State: 'GA', Country: 'United States' }), ['GA', ''])
  const ship = one({ Name: 'A', Country: 'United States', State: 'GA', 'Shipping city': 'Panaji', 'Shipping state': 'GA', 'Shipping country': 'India' }).form
  assert.deepEqual([ship.state, ship.shipping[0].state], ['GA', 'Goa'])
})

test('the GST directory fills what the file left out, and corrects only guesses', () => {
  const taxpayer = { gstin: GUJARAT, legalName: 'BLUE KITE FOODS LIMITED', constitution: 'Public Limited Company', registrationDate: '01/07/2017', status: 'Active', taxpayerType: 'Regular', address: {} }
  const added = withGstDetails(one({ Name: 'Blue Kite', GSTIN: GUJARAT }), taxpayer, indianStateName)
  assert.deepEqual([added.action, added.note], ['add', ''])
  assert.deepEqual([added.form.company_name, added.form.entity_type, added.form.gstin_date, added.form.state], ['Blue Kite', 'Public limited company', '2017-07-01', 'Gujarat'])
  // The file's own word stays, also where it says what the PAN already suggested.
  const told = withGstDetails(one({ Name: 'Blue Kite', GSTIN: GUJARAT, 'Type of entity': 'Private Limited' }), taxpayer, indianStateName)
  assert.equal(told.form.entity_type, 'Private limited company')
  // Nothing to change in the file, but a date to add: that is an update.
  const existing = [saved({ gstin_date: null })]
  const same = one({ Name: 'Blue Kite Foods' }, { existing, update: true })
  assert.deepEqual([same.action, wantsGstDetails(same), withGstDetails(same, taxpayer, indianStateName).action], ['same', true, 'update'])
  const complete = one({ Name: 'Blue Kite Foods' }, { existing: [saved()], update: true })
  assert.equal(withGstDetails(complete, taxpayer, indianStateName).action, 'same')
  assert.equal(withGstDetails(one({ Name: 'A', GSTIN: GUJARAT }), { ...taxpayer, status: 'Cancelled' }, indianStateName).note, 'The GST directory says its GSTIN is cancelled.')
})
