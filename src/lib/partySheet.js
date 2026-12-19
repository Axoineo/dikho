/**
 * Clients or vendors as a spreadsheet. One list of columns serves the export, the sample
 * file and the import, so an exported file can be corrected and brought back. Pure:
 * `tests/client-sheet.test.js` and `tests/vendor-sheet.test.js` cover it.
 *
 * `sheet` is CLIENT_SHEET in ./clientSheet.js or VENDOR_SHEET in ./vendorSheet.js:
 *   kind              what its rows are (./partyRecord.js)
 *   columns           made with column() and the groups below
 *   samples(context)  made-up records that show what each column takes
 *   readers, writers  cells only it has, by the kind of column (see READERS and cellFor)
 *
 * `context` holds what the app knows and a file does not: { registrations, stateName,
 * stateNamed } from settings and ./places.js, and for vendors { media, subMedia }.
 */
import { unmangleNumber } from './contactImport.js'
import { capital, formatPhone } from './format.js'
import { offlineVendorFields } from './gstin.js'
import {
  applyGstFields, asText, blankAddress, cleanCode, ENTITY_TYPES, formToParty, gstFormFields, gstinProblem,
  isCompany, nameKey, partyProblems, partyToForm,
} from './partyRecord.js'
import { isActiveStatus } from './status.js'
import { parsePhoneNumberFromString } from 'libphonenumber-js/max'

const norm = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
const tidy = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()

/* ── Columns ────────────────────────────────────────────────────────────── */

// key: the form field, or ship:<field> of the shipping address in use. The words
// after the kind are other headers the same thing goes by, HisabKitab's among them.
export const column = (key, header, kind, ...also) => ({ key, header, kind, names: [header, ...also].map(norm) })

/** The company name's own column: `also` are the kind's words for it. */
export const nameColumn = (...also) => column('company_name', 'Company name', 'text', 'name', 'company', ...also, 'party', 'party name', 'ledger name', 'account name', 'business name')
export const STATUS = column('status', 'Status', 'status', 'active')
export const CONTACT_PERSON = column('contact_person', 'Contact person', 'text', 'contact person name', 'contact name', 'person name', 'attention')
export const CONTACT_COLUMNS = [
  column('contact', 'Phone', 'phone', 'phone number', 'phone no', 'phone 1', 'phone number 1', 'mobile', 'mobile number', 'mobile no', 'contact', 'contact number', 'contact no', 'contact person phone', 'telephone', 'landline'),
  column('alternate_contact', 'Second phone', 'phone', 'phone 2', 'phone number 2', 'mobile 2', 'alternate phone', 'alternate phone number', 'alternate number', 'alternate contact', 'alternate mobile', 'telephone', 'landline'),
  column('email', 'Email', 'text', 'email id', 'email address', 'person email', 'mail'),
]
export const TAX_COLUMNS = [
  column('gstin', 'GSTIN', 'code', 'gst', 'gst no', 'gst number', 'gstin number', 'gstin/uin'),
  column('gstin_date', 'GSTIN date', 'date', 'gst registration date', 'registration date'),
  column('registration', 'GST registration', 'registration', 'gst registration type', 'registration type', 'registration', 'gst type', 'taxpayer type'),
  column('pan_number', 'PAN', 'code', 'pan no', 'pan number', 'pan card'),
  column('entity_type', 'Type of business', 'entity', 'type of entity', 'entity type', 'entity', 'business type', 'constitution'),
  column('cin', 'CIN', 'code', 'cin no', 'cin number'),
  column('tds_percentage', 'TDS %', 'number', 'tds percentage', 'tds rate'),
  column('tds_section', 'TDS section', 'text'),
]
export const BILLING_COLUMNS = [
  column('billing_address_name', 'Billing address name', 'text'),
  column('address_line1', 'Billing address', 'text', 'billing address 1', 'billing address line 1', 'address', 'address 1', 'address line 1'),
  column('address_line2', 'Billing address line 2', 'text', 'billing address 2', 'address 2', 'address line 2'),
  column('city', 'Billing city', 'text', 'city', 'town'),
  column('state', 'Billing state', 'state', 'state'),
  column('pincode', 'Billing PIN code', 'pin', 'billing pin', 'billing zip', 'billing postal code', 'pin code', 'pin', 'zip', 'zip code', 'postal code'),
  column('country', 'Billing country', 'country', 'country'),
]
/** The second kind of address: "Shipping city", or "Dispatch city". */
export const shippingColumns = (noun) => {
  const at = (key, header, kind, ...also) => column(`ship:${key}`, capital(`${noun} ${header}`), kind, ...also.map((words) => `${noun} ${words}`))
  return [
    at('address_name', 'address name', 'text'),
    at('party_name', 'company name', 'text', 'party name', 'name'),
    at('gstin', 'GSTIN', 'code', 'gst no'),
    at('address_line1', 'address', 'text', 'address 1', 'address line 1'),
    at('address_line2', 'address line 2', 'text', 'address 2'),
    at('city', 'city', 'text'),
    at('state', 'state', 'state'),
    at('pincode', 'PIN code', 'pin', 'pin', 'zip', 'zip code', 'postal code'),
    at('country', 'country', 'country'),
    at('contact_person', 'contact person', 'text', 'contact person name'),
    at('contact', 'phone', 'phone', 'phone number', 'mobile', 'contact'),
    at('email', 'email', 'text'),
  ]
}
export const MONEY_COLUMNS = [
  column('late_interest_rate', 'Interest on late payment %', 'number', 'late payment interest rate', 'late payment interest', 'interest rate', 'interest'),
  column('opening_balance', 'Opening balance', 'balance', 'opening'),
  column('opening_balance_type', 'Opening balance is', 'side', 'opening balance type', 'opening balance dr cr', 'dr cr', 'balance type'),
]

const DIAL = { contact: 'country_dialcode', alternate_contact: 'alternate_dialcode' }
const isShipping = (key) => key.startsWith('ship:')
const fieldOf = (key) => (isShipping(key) ? key.slice(5) : key)

/** Which header of a file holds each column: { [key]: header }. */
export function matchColumns(headers, { columns }) {
  const found = {}
  const used = new Set()
  for (const { key, names } of columns) {
    // The first of its names that the file has, so "Billing city" beats "City".
    const header = names.map((name) => headers.find((item) => norm(item) === name && !used.has(item))).find(Boolean)
    if (!header) continue
    found[key] = header
    used.add(header)
  }
  return found
}

/** The header row: title rows above it are skipped. The row with most known headers, of the first ten. */
export function pickHeader(matrix, { columns }) {
  const known = new Set(columns.flatMap(({ names }) => names))
  const scores = matrix.slice(0, 10).map((row) => row.filter((cell) => known.has(norm(cell))).length)
  return Math.max(0, scores.indexOf(Math.max(...scores)))
}

/* ── Records → sheet ────────────────────────────────────────────────────── */

const shippingInUse = (party) => (party.shipping_same_as_billing === false
  ? (party.addresses || []).find((row) => row.kind === 'shipping' && row.is_default) : null)

function cellFor(party, shipping, { key, kind }, writers, context) {
  const source = isShipping(key) ? shipping : party
  if (!source) return ''
  const field = fieldOf(key)
  const value = source[field]
  if (kind === 'status') return isActiveStatus(value) ? 'Active' : 'Inactive'
  if (kind === 'yes') return value === false ? 'No' : 'Yes'
  if (value === null || value === undefined || value === '') return ''
  if (writers?.[kind]) return writers[kind](value, context)
  if (kind === 'phone') return formatPhone(source[DIAL[field]], value)
  if (kind === 'unit' || kind === 'side') return capital(value)
  // Excel can add these up; codes, PINs and phones stay text so it leaves them alone.
  if (['number', 'period', 'balance'].includes(kind)) return Number.isFinite(Number(value)) ? Number(value) : value
  return String(value)
}

/** `rows` as the database returns them, with their addresses. */
export function workbookOf(rows, { kind, columns, writers }, context) {
  return {
    sheetName: capital(kind.many),
    headers: columns.map(({ header }) => header),
    rows: rows.map((row) => {
      const party = kind.read(row)
      const shipping = shippingInUse(party)
      return columns.map((item) => cellFor(party, shipping, item, writers, context))
    }),
  }
}

/** The sample file. */
export const sampleOf = (sheet, context) => workbookOf(sheet.samples(context), sheet, context)

/* ── Cells → form values ────────────────────────────────────────────────── */

const ENTITY_WORDS = {
  'Proprietorship': ['proprietorship', 'soleproprietorship', 'proprietor', 'proprietary', 'individual'],
  'HUF': ['huf', 'hinduundividedfamily'],
  'Partnership firm': ['partnershipfirm', 'partnership', 'firm'],
  'LLP': ['llp', 'limitedliabilitypartnership', 'limitedliabilitypartnershipllp'],
  'Private limited company': ['privatelimitedcompany', 'privatelimited', 'pvtltd', 'pvtltdcompany', 'privateltd', 'private'],
  'Public limited company': ['publiclimitedcompany', 'publiclimited', 'publicltd', 'public'],
  'AOP': ['aop', 'associationofpersons', 'aopboi'],
  'Trust': ['trust'],
  'Others': ['others', 'other'],
}
const REGISTRATION_WORDS = {
  // "GST Register Regular" is how HisabKitab's own export writes it.
  Registered: ['regular', 'registered', 'registeredregular', 'gstregisterregular', 'gstregistered'],
  Composition: ['composition', 'compositiondealer', 'registeredcomposition', 'gstregistercomposition'],
  Unregistered: ['unregistered', 'urp', 'notregistered', 'consumer', 'unregisteredconsumer', 'gstunregistered'],
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** A date cell: Excel's day number, 2026-03-31, 31/03/2026 or 31-Mar-2026 → ISO, or ''. */
export function readDate(text) {
  if (/^\d{5}(\.\d+)?$/.test(text)) return new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(text)) * 86400000).toISOString().slice(0, 10)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(text)
  const dmy = /^(\d{1,2})[/.\- ](\d{1,2}|[a-z]{3,9})[/.\-, ]+(\d{4})$/i.exec(text)
  if (!iso && !dmy) return ''
  const [year, month, day] = iso ? iso.slice(1).map(Number)
    : [Number(dmy[3]), /^\d/.test(dmy[2]) ? Number(dmy[2]) : MONTHS.indexOf(dmy[2].slice(0, 3).toLowerCase()) + 1, Number(dmy[1])]
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : ''
}

/** A phone cell → { dialCode, number }. Without a country code it is Indian. */
export function readPhoneCell(text) {
  const fixed = unmangleNumber(text.replace(/^'+/, '').trim())
  if (fixed.lost) return { problem: 'Excel shortened the phone number. Format that column as text.' }
  const international = /^(\+|00)/.test(fixed.text)
  const digits = fixed.text.replace(/\D/g, '').replace(/^00/, '')
  const parsed = international ? parsePhoneNumberFromString(`+${digits}`) : null
  if (parsed) return { dialCode: parsed.countryCallingCode, number: parsed.nationalNumber }
  return { dialCode: '91', number: digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits.replace(/^0+/, '') }
}

const countryNamed = (text) => (/^(in|ind|india|bharat)$/i.test(text) ? 'India' : tidy(text))
const yes = (text) => (/^(yes|y|true|1|same)$/i.test(text) ? true : /^(no|n|false|0|different)$/i.test(text) ? false : null)
const wordFor = (table, text) => Object.keys(table).find((value) => table[value].includes(norm(text)))

/**
 * One cell → { fields } to put in the form, or { problem }, by the kind of its column.
 * `at` is the context with the cell's `field`, the row's other `cells`, the saved
 * record (`original`) and the `kind` of record.
 */
const READERS = {
  text: (text) => tidy(text),
  code: (text) => cleanCode(text, 40),
  pin: (text) => text.replace(/\.0+$/, '').replace(/^(\d{3}) (\d{3})$/, '$1$2'),
  number: (text) => text.replace(/[%₹]/g, '').trim(),
  state: (text, { stateNamed }) => stateNamed(text) || tidy(text),
  country: (text) => countryNamed(text),
  date: (text) => readDate(text) || { problem: `"${text}" is not a date. Write it like 31/03/2026.` },
  phone(text, { field }) {
    const { dialCode, number, problem } = readPhoneCell(text)
    return problem ? { problem } : { fields: { [field]: number, [DIAL[field]]: dialCode } }
  },
  status(text) {
    if (/^(active|yes|y|true|1|enabled)$/i.test(text)) return '1'
    if (/^(inactive|in-active|no|n|false|0|disabled|closed)$/i.test(text)) return '0'
    return { problem: `"${text}" is not a status. Use Active or Inactive.` }
  },
  yes: (text) => yes(text) ?? { problem: `"${text}" is not an answer. Use Yes or No.` },
  registration: (text, { registrations }) => registrations.find((item) => norm(item) === norm(text)) || wordFor(REGISTRATION_WORDS, text)
    || { problem: `"${text}" is not a GST registration. Use ${registrations.join(', ')}.` },
  entity(text) {
    // HisabKitab adds the PAN's letter for it: "Private Limited Company (C)".
    const words = text.replace(/\s*\([a-z]\)\s*$/i, '')
    return ENTITY_TYPES.find((item) => norm(item) === norm(words)) || wordFor(ENTITY_WORDS, words)
      || { problem: `"${text}" is not a type of business this list knows.` }
  },
  period(text) {
    const match = /^(\d+)(?:\.0+)?\s*(day|month)?s?$/i.exec(text)
    return match ? { fields: { credit_period: match[1], ...(match[2] ? { credit_period_unit: `${match[2].toLowerCase()}s` } : {}) } } : text
  },
  unit: (text) => (/^d/i.test(text) ? 'days' : /^m/i.test(text) ? 'months' : { problem: `"${text}" is not a credit period. Use Days or Months.` }),
  balance(text, { kind }) {
    const match = /^(-)?\s*(?:₹|rs\.?)?\s*(-)?\s*([\d,]+(?:\.\d+)?)\s*(?:(dr|debit)|(cr|credit))?\.?$/i.exec(text)
    if (!match) return text
    // Below zero: the other way round from what is usual.
    const turned = (match[1] || match[2]) && (kind.owing === 'debit' ? 'credit' : 'debit')
    const side = turned || (match[5] && 'credit') || (match[4] && 'debit')
    return { fields: { opening_balance: match[3].replace(/,/g, ''), ...(side ? { opening_balance_type: side } : {}) } }
  },
  side: (text) => (/^(cr|credit|c)\b/i.test(text) ? 'credit' : /^(dr|debit|d)\b/i.test(text) ? 'debit' : { problem: `"${text}" is not a side. Use Debit or Credit.` }),
}

function readCell(reader, text, at) {
  const answer = reader(text, at)
  return answer?.fields || answer?.problem ? answer : { fields: { [at.field]: answer } }
}

/* ── Sheet → what to do with each row ───────────────────────────────────── */

const isBlank = (text) => /^(-+|n\/a|null|nil)?$/i.test(text)

/** The form for one row: what is saved now, what its GSTIN says, then what the row says. */
function fillForm(cells, name, original, { kind, columns, readers }, context) {
  const problems = []
  const notes = []
  let form = partyToForm(original, kind)
  let filled = {}
  const savedShipping = form.shipping.find((address) => address.key === form.shipping_in_use)
  const country = cells.country ? countryNamed(cells.country) : form.country || 'India'
  const shippingCountry = cells['ship:country'] ? countryNamed(cells['ship:country']) : savedShipping?.country || country
  const all = { ...READERS, ...readers }
  const read = Object.fromEntries(columns.filter(({ key }) => key in cells && key !== 'company_name').map(({ key, kind: cellKind }) => {
    const indian = (isShipping(key) ? shippingCountry : country) === 'India'
    const at = { ...context, field: fieldOf(key), cells, original, kind, stateNamed: indian ? context.stateNamed : () => '' }
    const { fields, problem } = readCell(all[cellKind], cells[key], at)
    if (problem) problems.push(problem)
    // GST depends on the state, so one that is misspelled should not go unseen.
    if (cellKind === 'state' && indian && !context.stateNamed(cells[key])) notes.push(`"${tidy(cells[key])}" is not a state of India. Check the spelling.`)
    return [key, fields || {}]
  }))

  // An edited record keeps its own spelling: orders hold the name.
  if (!original) form.company_name = name
  Object.assign(form, read.country, read.gstin)
  if (read.gstin && form.gstin !== original?.gstin && !gstinProblem(form.gstin)) {
    ({ form, filled } = applyGstFields(form, gstFormFields(offlineVendorFields(form.gstin), form, context.stateName)))
  }
  for (const [key, fields] of Object.entries(read)) {
    if (isShipping(key)) continue
    Object.assign(form, fields)
    // The file's own word, no longer a guess the GST directory may correct.
    for (const field of Object.keys(fields)) delete filled[field]
  }
  // Only companies have a CIN, and it says which kind: ...PTC... private, ...PLC... public.
  if (form.cin && !form.entity_type) form.entity_type = form.cin.slice(12, 15) === 'PLC' ? 'Public limited company' : 'Private limited company'

  const shipping = Object.assign({}, ...Object.entries(read).filter(([key]) => isShipping(key)).map(([, fields]) => fields))
  if (Object.keys(shipping).length && form.shipping_same_as_billing && read.shipping_same_as_billing?.shipping_same_as_billing !== true) form.shipping_same_as_billing = false
  if (Object.keys(shipping).length && !form.shipping_same_as_billing) {
    const address = { ...(savedShipping || blankAddress(country)), ...shipping }
    form.shipping = savedShipping ? form.shipping.map((item) => (item.key === address.key ? address : item)) : [...form.shipping, address]
    form.shipping_in_use = address.key
  }
  return { form, filled, problems, notes }
}

/**
 * Decides what each row of a file does, before anything is saved.
 * `columns` is { [key]: header } (matchColumns), `existing` every record with its
 * addresses and bills, `update` whether to change the ones already there. Empty
 * cells never change anything.
 * Returns [{ name (or, without one, the first thing in the row), gstin, action: 'add' | 'update' | 'same' | 'skip', reason, note, form, filled, original }];
 * a skipped row has no form.
 */
export function planImport({ sheet, context, rows, columns, existing, update }) {
  const { kind } = sheet
  const byName = new Map()
  for (const record of existing) {
    const key = nameKey(record.company_name)
    byName.set(key, [...(byName.get(key) || []), record])
  }
  const seen = new Set()
  return rows.map((row) => {
    const cells = {}
    for (const { key } of sheet.columns) {
      const text = columns[key] ? asText(row[columns[key]]).trim() : ''
      if (text && (key === 'company_name' || !isBlank(text))) cells[key] = text
    }
    const name = tidy(cells.company_name)
    const plan = { name, gstin: cells.gstin ? cleanCode(cells.gstin, 40) : '', note: '' }
    const skip = (reason) => ({ ...plan, action: 'skip', reason })
    // Named by what it does hold, so it can be found in the file.
    if (!name) return { ...skip('No company name.'), name: tidy(Object.values(row).find((cell) => tidy(cell))) }
    const key = nameKey(name)
    if (seen.has(key)) return skip('The same name is in an earlier row.')
    seen.add(key)
    const matches = byName.get(key) || []
    if (matches.length > 1) return skip(`More than one ${kind.one} already has this name.`)
    const original = matches[0] || null
    if (original && !update) return skip('Already in the list.')

    const { form, filled, problems, notes } = fillForm(cells, name, original, sheet, context)
    const found = [...new Set([...problems, ...Object.values(partyProblems(form, original, kind))])]
    if (found.length) return skip(found.slice(0, 3).join(' '))
    if (form.bill_wise && cells.opening_balance) notes.push('Its opening balance stays as it is: it is entered bill by bill.')
    if (cells.cin && !isCompany(form.entity_type)) notes.push('Saved without the CIN: only companies have one.')
    plan.note = notes.join(' ')
    const same = original && sameRecord(form, partyToForm(original, kind), original, kind)
    return { ...plan, action: !original ? 'add' : same ? 'same' : 'update', reason: same ? 'Nothing to change.' : '', form, filled, original }
  })
}

const sameRecord = (form, other, original, kind) => JSON.stringify(formToParty(form, original, kind)) === JSON.stringify(formToParty(other, original, kind))

/** Whether the GST directory could add something to this row that the file left out. */
export function wantsGstDetails({ form }) {
  return Boolean(form?.gstin) && (!form.gstin_date || !form.entity_type || !form.address_line1)
}

/** The GST directory's answer for a GSTIN it does not know. */
export const NO_RECORD = { status: 'unknown' }

/**
 * A row with what the GST directory knows put where it said nothing. One that had
 * nothing to change becomes an update if that adds something.
 */
export function withGstDetails(row, taxpayer, { kind }, { stateName }) {
  if (taxpayer === NO_RECORD) return { ...row, note: [row.note, 'The GST directory has no record of its GSTIN.'].filter(Boolean).join(' ') }
  const fields = gstFormFields(kind.fromDirectory(taxpayer, row.form.gstin), row.form, stateName)
  const { form } = applyGstFields(row.form, fields, row.filled)
  const added = row.action === 'same' && !sameRecord(form, row.form, row.original, kind)
  const status = /^active$/i.test(taxpayer.status || 'active') ? '' : `The GST directory says its GSTIN is ${taxpayer.status.toLowerCase()}.`
  return { ...row, form, action: added ? 'update' : row.action, note: [row.note, status].filter(Boolean).join(' ') }
}
