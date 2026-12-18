/**
 * A company we deal with, a client or a vendor: the shape its form edits, the rules it
 * must meet, and what is sent to the database. Pure: `tests/client-record.test.js` and
 * `tests/vendor-record.test.js` cover it.
 *
 * What differs between the two is in `kind`, CLIENT in ./clientRecord.js or VENDOR in
 * ./vendorRecord.js:
 *   one, many    the words for it: 'client', 'clients'
 *   fields       form fields only it has, each with the value a new one starts with
 *   phone        turns the digits of a phone number into what its column holds
 *   billTypes    [{ value, label, sign }]. `sign`: what the bill does to what is usually owed
 *   owing        who usually owes the opening balance: 'debit' they do, 'credit' we do
 *   shipping     the words for its second kind of address
 *   read(row)    a row of its table under the names used here, which are the client's. The
 *                main billing address is in the record itself; `addresses` holds all others
 *                (kind 'billing' or 'shipping'), `bills` and `documents` the rest.
 *   problems     rules of its own
 */
import { entityTypeFrom, isGstinChecksumValid, isGstinFormatValid, normalizeGstin, panFromGstin } from './gstin.js'
import { isActiveStatus } from './status.js'

export const REGISTRATIONS = ['Registered', 'Unregistered', 'Composition', 'Other']
const NEEDS_GSTIN = ['Registered', 'Composition']

export const ENTITY_TYPES = [
  'Proprietorship', 'HUF', 'Partnership firm', 'LLP', 'Private limited company',
  'Public limited company', 'AOP', 'Trust', 'Others',
]
const COMPANY_TYPES = ['Private limited company', 'Public limited company']
/** Only companies have a CIN. */
export const isCompany = (entityType) => COMPANY_TYPES.includes(entityType)

export const NAME_MAX = 100
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/
const CIN_RE = /^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MAX_AMOUNT = 999_999_999_999.99
const PLACE_FIELDS = ['address_line1', 'address_line2', 'city', 'state', 'pincode', 'country']
// The longest values the form's boxes take, and the database too for further addresses.
// A spreadsheet has no box to stop at the limit, so the rules say it.
const LONGEST = {
  alias: ['Alias', 100], contact_person: ['Contact person', 100], designation: ['Designation', 100], email: ['Email', 254], tds_section: ['TDS section', 30],
  billing_address_name: ['Address name', 100], address_name: ['Address name', 100], party_name: ['Company name there', 150],
  address_line1: ['Address', 300], address_line2: ['Address line 2', 300], city: ['City', 100], state: ['State', 100],
  pincode: ['Postal code', 12], country: ['Country', 100], vendor_bank_name: ['Bank name', 100], vendor_account_number: ['Account number', 34],
}

/** A value as text, without what the database cannot hold: a null character, or half an emoji. */
export const asText = (value) => (value === null || value === undefined ? '' : String(value).replace(/[\0\p{Surrogate}]/gu, ''))
const orNull = (value) => asText(value).trim() || null
const tidy = (value) => asText(value).replace(/\s+/g, ' ').trim()
export const digits = (value) => asText(value).replace(/\D/g, '')
/** A saved date for a date box. Anything else in a text column stays as it is. */
const dateText = (value) => asText(value).replace(/^(\d{4}-\d{2}-\d{2}).*$/s, '$1')

/** "1,250.50" → 1250.5, "" → null, "abc" → NaN. */
export function toNumber(value) {
  const clean = asText(value).replace(/[,\s]/g, '')
  return clean === '' ? null : Number(clean)
}

/** To two decimals, rounded as the database rounds: "3.005" → 3.01. So what is shown is what is saved. */
export function toHundredths(value) {
  const number = toNumber(value)
  if (number === null) return null
  const [amount, exponent = 0] = String(number).split('e')
  return Math.round(Number(`${amount}e${Number(exponent) + 2}`)) / 100
}

/** Two spellings that differ only in capitals or spaces are the same company (party_name_key in the database). */
export function nameKey(name) {
  return tidy(name).toLowerCase()
}

/** A code typed or pasted with spaces, dashes or small letters. */
export function cleanCode(value, length) {
  return asText(value).toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, length)
}

/* ── Record → form ──────────────────────────────────────────────────────── */

let keys = 0
const newKey = () => { keys += 1; return `new-${keys}` }

export function blankAddress(country = 'India') {
  return {
    key: newKey(), address_name: '', party_name: '', gstin: '', address_line1: '', address_line2: '',
    city: '', state: '', pincode: '', country, contact_person: '', country_dialcode: '91', contact: '', email: '',
  }
}

export function blankBill(kind) {
  return { key: newKey(), bill_number: '', bill_date: '', due_date: '', bill_type: kind.billTypes[0].value, total_amount: '', received_amount: '' }
}

function addressToForm(row) {
  const form = { ...blankAddress(), key: `saved-${row.id}`, id: row.id }
  for (const name of ['address_name', 'party_name', 'gstin', ...PLACE_FIELDS, 'contact_person', 'contact', 'email']) form[name] = asText(row[name])
  form.country_dialcode = digits(row.country_dialcode) || '91'
  return form
}

/** `row` as the database returns it, with what belongs to it; null for a new one. */
export function partyToForm(row, kind) {
  const party = row ? kind.read(row) : {}
  const { addresses = [], bills = [] } = party
  const shippingRows = addresses.filter((address) => address.kind === 'shipping')
  const shipping = shippingRows.map(addressToForm)
  const inUse = shippingRows.findIndex((address) => address.is_default)
  return {
    company_name: asText(party.company_name),
    contact_person: asText(party.contact_person),
    country_dialcode: digits(party.country_dialcode) || '91',
    contact: asText(party.contact),
    alternate_dialcode: digits(party.alternate_dialcode) || '91',
    alternate_contact: asText(party.alternate_contact),
    email: asText(party.email),
    status: row && !isActiveStatus(party.status) ? '0' : '1',
    gstin: asText(party.gstin),
    gstin_date: dateText(party.gstin_date),
    registration: row ? asText(party.registration) : 'Unregistered',
    pan_number: asText(party.pan_number),
    entity_type: asText(party.entity_type),
    cin: asText(party.cin),
    tds_percentage: asText(party.tds_percentage),
    tds_section: asText(party.tds_section),
    billing_address_name: asText(party.billing_address_name),
    address_line1: asText(party.address_line1),
    address_line2: asText(party.address_line2),
    city: asText(party.city),
    state: asText(party.state),
    pincode: asText(party.pincode),
    country: row ? asText(party.country) : 'India',
    other_billing: addresses.filter((address) => address.kind === 'billing').map(addressToForm),
    shipping_same_as_billing: party.shipping_same_as_billing !== false,
    shipping,
    shipping_in_use: (shipping[inUse] || shipping[0])?.key || '',
    credit_period: asText(party.credit_period),
    credit_period_unit: party.credit_period_unit || 'days',
    late_interest_rate: asText(party.late_interest_rate),
    opening_balance: asText(party.opening_balance),
    opening_balance_type: party.opening_balance_type || kind.owing,
    bill_wise: bills.length > 0,
    bills: bills.map((bill) => ({
      key: `saved-${bill.id}`,
      bill_number: asText(bill.bill_number),
      bill_date: dateText(bill.bill_date),
      due_date: dateText(bill.due_date),
      bill_type: bill.bill_type || kind.billTypes[0].value,
      total_amount: asText(bill.total_amount),
      received_amount: Number(bill.received_amount) ? asText(bill.received_amount) : '',
    })),
    ...Object.fromEntries(Object.entries(kind.fields).map(([name, blank]) => [name, asText(party[name]) || blank])),
  }
}

/* ── Form → record ──────────────────────────────────────────────────────── */

function addressToRecord(address, kind, inUse) {
  const phone = digits(address.contact)
  return {
    ...(address.id ? { id: address.id } : {}),
    kind,
    address_name: orNull(address.address_name),
    party_name: kind === 'shipping' ? orNull(address.party_name) : null,
    gstin: normalizeGstin(address.gstin) || null,
    address_line1: orNull(address.address_line1),
    address_line2: orNull(address.address_line2),
    city: orNull(address.city),
    state: orNull(address.state),
    pincode: orNull(address.pincode),
    country: orNull(address.country) || 'India',
    contact_person: orNull(address.contact_person),
    country_dialcode: phone ? Number(address.country_dialcode) : null,
    contact: phone ? Number(phone) : null,
    email: orNull(address.email),
    is_default: inUse,
  }
}

const billIsBlank = (bill) => !['bill_number', 'bill_date', 'due_date', 'total_amount', 'received_amount'].some((name) => asText(bill[name]).trim())

/**
 * A bill's type in words, and what is pending on it. One that takes off what is
 * usually owed, like a return, is below zero.
 */
export function billPending(bill, kind) {
  const { label, sign } = kind.billTypes.find((type) => type.value === bill.bill_type) || kind.billTypes[0]
  const pending = (toHundredths(bill.total_amount) || 0) - (toHundredths(bill.received_amount) || 0)
  return { label, amount: Number.isFinite(pending) && pending ? sign * Math.round(pending * 100) / 100 : 0 }
}

/** What the bills add up to, as the database works it out: { amount, type }. */
export function openingFromBills(bills, kind) {
  const paise = bills.reduce((sum, bill) => sum + Math.round(billPending(bill, kind).amount * 100), 0)
  const turned = kind.owing === 'debit' ? 'credit' : 'debit'
  return { amount: Math.abs(paise) / 100, type: paise < 0 ? turned : kind.owing }
}

/**
 * What the form says, as a record: { party, addresses, bills } under the names `read`
 * gives. `original` is the row being edited. While shipping follows billing its saved
 * shipping addresses are out of sight, so they go back exactly as they were and
 * unsaved ones are dropped.
 */
export function formToParty(form, original, kind) {
  const name = tidy(form.company_name)
  const balance = form.bill_wise ? null : toHundredths(form.opening_balance) || null
  const credit = toNumber(form.credit_period)
  // A number nobody touched stays to the letter, whatever else is written with it.
  const phoneIn = (field) => (original && form[field] === asText(original[field]) ? original[field] || null
    : digits(form[field]) ? kind.phone(digits(form[field])) : null)
  const phone = phoneIn('contact')
  const second = phoneIn('alternate_contact')
  const shipping = form.shipping_same_as_billing
    ? ((original && kind.read(original).addresses) || []).filter((row) => row.kind === 'shipping')
    : form.shipping.map((address) => addressToRecord(address, 'shipping', address.key === form.shipping_in_use))
  return {
    party: {
      // Orders hold the name as it was picked, so an untouched name stays to the letter.
      company_name: original && tidy(original.company_name) === name ? original.company_name : name,
      contact_person: orNull(form.contact_person),
      country_dialcode: phone ? Number(form.country_dialcode) : null,
      contact: phone,
      alternate_dialcode: second ? Number(form.alternate_dialcode) : null,
      alternate_contact: second,
      email: orNull(form.email),
      status: Number(form.status),
      gstin: normalizeGstin(form.gstin) || null,
      gstin_date: form.gstin_date || null,
      registration: form.registration || null,
      pan_number: cleanCode(form.pan_number, 10) || null,
      entity_type: form.entity_type || null,
      cin: isCompany(form.entity_type) ? cleanCode(form.cin, 21) || null : null,
      tds_percentage: orNull(form.tds_percentage),
      tds_section: orNull(form.tds_section),
      billing_address_name: orNull(form.billing_address_name),
      address_line1: orNull(form.address_line1),
      address_line2: orNull(form.address_line2),
      city: orNull(form.city),
      state: orNull(form.state),
      pincode: orNull(form.pincode),
      country: orNull(form.country),
      shipping_same_as_billing: form.shipping_same_as_billing,
      credit_period: credit,
      credit_period_unit: credit === null ? null : form.credit_period_unit,
      late_interest_rate: toHundredths(form.late_interest_rate),
      opening_balance: balance,
      opening_balance_type: balance ? form.opening_balance_type : null,
      ...Object.fromEntries(Object.keys(kind.fields).map((field) => [field, orNull(form[field])])),
    },
    addresses: [...form.other_billing.map((address) => addressToRecord(address, 'billing', false)), ...shipping],
    bills: form.bill_wise
      ? form.bills.filter((bill) => !billIsBlank(bill)).map((bill) => ({
        bill_number: tidy(bill.bill_number),
        bill_date: bill.bill_date || null,
        due_date: bill.due_date || null,
        bill_type: bill.bill_type,
        total_amount: toHundredths(bill.total_amount),
        received_amount: toHundredths(bill.received_amount) || 0,
      }))
      : [],
  }
}

/* ── Rules ──────────────────────────────────────────────────────────────── */

/** What is wrong with a GSTIN, in words, or '' when nothing is. */
export function gstinProblem(value) {
  const gstin = normalizeGstin(value)
  if (gstin.length !== 15) return `A GSTIN has 15 characters. This one has ${gstin.length}.`
  if (!isGstinFormatValid(gstin)) return 'This is not a GSTIN. Check it for a typo.'
  // The last character is worked out from the other fourteen.
  if (!isGstinChecksumValid(gstin)) return 'This GSTIN has a typo. Check each character.'
  return ''
}

function phoneProblem(value, dialCode) {
  const { length } = digits(value)
  if (!length) return ''
  if (String(dialCode) === '91') return length === 10 ? '' : 'An Indian phone number has 10 digits.'
  return length >= 4 && length <= 15 ? '' : 'Enter the number without the country code.'
}

export const isIndia = (country) => /^india$/i.test(asText(country).trim())
const pinProblem = (pincode, country) => (asText(pincode).trim() && isIndia(country) && !/^\d{6}$/.test(asText(pincode).trim()) ? 'A PIN code has 6 digits.' : '')
const lengthProblem = (name, value) => (asText(value).trim().length > LONGEST[name][1] ? `${LONGEST[name][0]}: use at most ${LONGEST[name][1]} characters.` : '')
const emailProblem = (email) => (asText(email).trim() && !EMAIL_RE.test(asText(email).trim()) ? 'Enter a full email address.' : '')
const rangeProblem = (value, max, message) => {
  const number = toNumber(value)
  return number === null || (Number.isFinite(number) && number >= 0 && number <= max) ? '' : message
}

export function addressProblems(address) {
  const found = {}
  const add = (name, message) => { if (message && !found[name]) found[name] = message }
  // A state alone will do: it is what decides the tax.
  if (!['address_line1', 'address_line2', 'city', 'state', 'pincode'].some((name) => asText(address[name]).trim())) add('address_line1', 'Enter the address.')
  if (asText(address.gstin).trim()) add('gstin', gstinProblem(address.gstin))
  add('pincode', pinProblem(address.pincode, address.country))
  add('contact', phoneProblem(address.contact, address.country_dialcode))
  add('email', emailProblem(address.email))
  for (const name of Object.keys(LONGEST)) if (name in address) add(name, lengthProblem(name, address[name]))
  return found
}

/**
 * What stops the form from being saved: { field: message }, with `address:<key>:<field>`
 * and `bill:<key>:<field>` for rows. A record saved before these rules existed is
 * only held to them where something was changed, so an old slip elsewhere never
 * blocks a new phone number.
 */
export function partyProblems(form, original, kind) {
  const found = {}
  const add = (name, message) => { if (message && !found[name]) found[name] = message }
  const before = original ? partyToForm(original, kind) : null
  const changed = (...names) => !before || names.some((name) => form[name] !== before[name])

  const name = tidy(form.company_name)
  if (!name) add('company_name', 'Enter the company name.')
  else if (changed('company_name') && name.length > NAME_MAX) add('company_name', `Company name: use at most ${NAME_MAX} characters.`)

  const gstin = normalizeGstin(form.gstin)
  const pan = cleanCode(form.pan_number, 10)
  if (gstin && changed('gstin')) add('gstin', gstinProblem(gstin))
  if (changed('gstin', 'registration')) {
    if (!gstin && NEEDS_GSTIN.includes(form.registration)) add('gstin', 'Enter the GSTIN, or choose Unregistered.')
    // A mistyped GSTIN is one mistake, not two.
    if (gstin && !found.gstin && form.registration === 'Unregistered') add('registration', `This ${kind.one} has a GSTIN. Choose Registered or Composition.`)
  }
  if (pan && changed('pan_number')) add('pan_number', PAN_RE.test(pan) ? '' : 'A PAN has five letters, four digits and a letter.')
  if (pan && gstin && changed('gstin', 'pan_number') && !found.gstin && panFromGstin(gstin) && panFromGstin(gstin) !== pan) {
    add('pan_number', 'This is not the PAN inside the GSTIN.')
  }
  const cin = cleanCode(form.cin, 21)
  if (cin && isCompany(form.entity_type) && changed('cin', 'entity_type') && !CIN_RE.test(cin)) add('cin', 'This is not a CIN. It has 21 characters.')

  if (changed('contact', 'country_dialcode')) add('contact', phoneProblem(form.contact, form.country_dialcode))
  if (changed('alternate_contact', 'alternate_dialcode')) add('alternate_contact', phoneProblem(form.alternate_contact, form.alternate_dialcode))
  if (changed('email')) add('email', emailProblem(form.email))
  if (changed('pincode', 'country')) add('pincode', pinProblem(form.pincode, form.country))
  for (const field of Object.keys(LONGEST)) if (field in form && changed(field)) add(field, lengthProblem(field, form[field]))
  if (changed('tds_percentage')) add('tds_percentage', rangeProblem(form.tds_percentage, 100, 'Enter a percentage from 0 to 100.'))
  if (changed('late_interest_rate')) add('late_interest_rate', rangeProblem(form.late_interest_rate, 100, 'Enter a percentage from 0 to 100.'))
  const credit = toNumber(form.credit_period)
  if (credit !== null && !(Number.isInteger(credit) && credit >= 0 && credit <= 3650)) add('credit_period', 'Enter a whole number.')
  kind.problems?.({ form, changed, add })

  const savedAddresses = new Map((before ? [...before.other_billing, ...before.shipping] : []).map((address) => [address.key, JSON.stringify(address)]))
  const inView = [...form.other_billing, ...(form.shipping_same_as_billing ? [] : form.shipping)]
  for (const address of inView) {
    if (savedAddresses.get(address.key) === JSON.stringify(address)) continue
    for (const [field, message] of Object.entries(addressProblems(address))) add(`address:${address.key}:${field}`, message)
  }
  const { noun, use } = kind.shipping
  if (!form.shipping_same_as_billing && !form.shipping.length) add('shipping', `Add a ${noun} address, or ${use} the billing address.`)
  else if (!form.shipping_same_as_billing && !form.shipping.some((address) => address.key === form.shipping_in_use)) add('shipping', `Choose the ${noun} address to use.`)

  if (form.bill_wise) {
    const numbers = new Set()
    const bills = form.bills.filter((row) => !billIsBlank(row))
    for (const bill of bills) {
      const at = (field) => `bill:${bill.key}:${field}`
      const number = tidy(bill.bill_number).toLowerCase()
      if (!number) add(at('bill_number'), 'Enter the bill number.')
      else if (number.length > 60) add(at('bill_number'), 'Use at most 60 characters.')
      else if (numbers.has(number)) add(at('bill_number'), 'This number is used twice.')
      numbers.add(number)
      const total = toHundredths(bill.total_amount)
      const received = toHundredths(bill.received_amount) ?? 0
      if (!(total > 0 && total <= MAX_AMOUNT)) add(at('total_amount'), 'Enter the bill amount.')
      else if (!(received >= 0 && received <= total)) add(at('received_amount'), 'This is more than the bill.')
      if (bill.bill_date && bill.due_date && bill.due_date < bill.bill_date) add(at('due_date'), 'This is before the bill date.')
    }
    if (openingFromBills(bills, kind).amount > MAX_AMOUNT) add(`bill:${bills.at(-1).key}:total_amount`, 'The bills add up to more than can be saved.')
  } else {
    add('opening_balance', rangeProblem(form.opening_balance, MAX_AMOUNT, 'Enter an amount, then say who owes it.'))
  }
  return found
}

/* ── Filling in ─────────────────────────────────────────────────────────── */

/**
 * What a GSTIN says, in this form's words. `fields` come from a mapper in
 * ./gstin.js, `stateName` turns their state code into a name. A company abroad
 * keeps its own address.
 */
export function gstFormFields(fields, form, stateName) {
  const { state_code: stateCode, ...said } = fields
  const entityType = said.entity_type || entityTypeFrom({ pan: said.pan_number, name: form.company_name })
  if (entityType) said.entity_type = entityType
  // Whoever has a GSTIN is registered; only the directory knows about Composition.
  said.registration ||= 'Registered'
  if (form.country && !isIndia(form.country)) {
    for (const name of ['address_line1', 'city', 'pincode']) delete said[name]
    return said
  }
  said.country = 'India'
  const state = stateCode && stateName(stateCode)
  if (state) said.state = state
  return said
}

/**
 * Puts what a GSTIN says into the form. `filled` remembers what was put there
 * before: those values, and empty ones, may be replaced; anything a person typed
 * may not. The PAN is part of the GSTIN, so it always follows.
 */
export function applyGstFields(form, fields, filled = {}) {
  const next = { ...form }
  const marks = { ...filled }
  for (const [name, value] of Object.entries(fields)) {
    const free = form[name] === '' || form[name] === marks[name]
      || name === 'pan_number' || (name === 'registration' && form[name] === 'Unregistered')
    if (!free) continue
    next[name] = value
    marks[name] = value
  }
  return { form: next, filled: marks }
}

/**
 * Takes back what a GSTIN filled in, once that GSTIN is gone: another company's PAN
 * or address must not stay behind. `before` is the form as it was saved (or a blank
 * one). Whatever was changed since stays.
 */
export function undoGstFields(form, filled, before) {
  const next = { ...form }
  for (const [name, value] of Object.entries(filled)) if (next[name] === value) next[name] = before[name]
  return { form: next, filled: {} }
}

/**
 * Bills from another of its addresses: that one trades places with the one in use.
 * An address with its own GSTIN (a branch in another state) brings it along.
 */
export function swapMainBilling(form, key) {
  const picked = form.other_billing.find((address) => address.key === key)
  if (!picked) return form
  const next = { ...form, billing_address_name: picked.address_name }
  const previous = { ...picked, address_name: form.billing_address_name, gstin: '' }
  for (const name of PLACE_FIELDS) {
    next[name] = picked[name]
    previous[name] = form[name]
  }
  // Where the main address is a row of its own, orders point at it: the rows trade
  // places, their contents stay.
  if ('billing_id' in form) {
    next.billing_id = asText(picked.id)
    previous.id = form.billing_id
  }
  const own = normalizeGstin(picked.gstin)
  if (own && own !== normalizeGstin(form.gstin)) {
    next.gstin = own
    next.gstin_date = ''
    previous.gstin = form.gstin
    if (form.registration === 'Unregistered' || !form.registration) next.registration = 'Registered'
  }
  // A state alone came with the GSTIN; it is worth a row of its own only if that moves there too.
  const worthKeeping = form.billing_id || previous.gstin || ['address_line1', 'address_line2', 'city', 'pincode'].some((name) => form[name].trim())
  next.other_billing = worthKeeping
    ? form.other_billing.map((address) => (address.key === key ? previous : address))
    : form.other_billing.filter((address) => address.key !== key)
  return next
}

/** One line for a closed card or a panel row: "3 Dock Road, Surat, Gujarat 395007". */
export function addressLine(address) {
  const place = [address.city, [address.state, address.pincode].filter(Boolean).join(' ')]
  return [address.address_line1, address.address_line2, ...place, isIndia(address.country) ? '' : address.country]
    .map((part) => asText(part).trim().replace(/,$/, '')).filter(Boolean).join(', ')
}
