// Rules for ledgers and their groups that need no browser and no database.
// The database checks the same again (20261217180000_ledgers.sql).
import { formatRupees } from './format.js'

export const LEDGER_NAME_MAX = 100

/** Fields that only a bank account has: [column, label, longest, pattern, what is wrong]. */
export const BANK_FIELDS = [
  ['account_holder', 'Account holder', 150],
  ['account_number', 'Account number', 34, /^[0-9A-Z]{4,34}$/i, 'An account number has 4 to 34 letters and digits.'],
  ['ifsc', 'IFSC', 11, /^[A-Z]{4}0[A-Z0-9]{6}$/, 'An IFSC has 11 characters, with a zero in the fifth place.'],
  ['bank_name', 'Bank name', 100],
  ['bank_branch', 'Branch', 100],
  ['upi_id', 'UPI ID', 100, /^[^\s@]{2,}@[^\s@]{2,}$/, 'A UPI ID looks like name@bank.'],
  ['swift_code', 'SWIFT code', 11, /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/, 'A SWIFT code has 8 or 11 characters.'],
]
export const ACCOUNT_TYPES = ['Current', 'Savings', 'Cash credit', 'Overdraft']
const CODES = new Set(['account_number', 'ifsc', 'swift_code'])

const squash = (text) => String(text ?? '').trim().replace(/\s+/g, ' ')
const keyOf = (text) => squash(text).toLowerCase()

/** The group and everything above it, the group itself first. */
export function groupPath(groups, id) {
  const path = []
  for (let group = groups.find((item) => item.id === id); group && !path.includes(group); group = groups.find((item) => item.id === group.parent_id)) path.push(group)
  return path
}

/** "Customers / Media buyers": a group with those above it. */
export const groupLabel = (groups, id) => groupPath(groups, id).map((group) => group.name).reverse().join(' / ')

/** Whether the group is `id` itself or anywhere below it. */
export const isWithin = (groups, groupId, id) => groupPath(groups, groupId).some((group) => group.id === id)

/** Which kind of party a group holds, or null. Those ledgers are added as a client or vendor. */
export const partyOf = (group) => ({ customers: 'client', supplier: 'vendor' }[group?.root_code] || null)

/** Money in is a debit balance, money owed a credit one, until someone says otherwise. */
export const usualSide = (group) => (['liability', 'income'].includes(group?.nature) ? 'credit' : 'debit')

export function ledgerToForm(row) {
  const balance = Number(row?.opening_balance) || 0
  return {
    name: row?.name || '',
    group_id: row?.group_id ?? null,
    active: row?.active ?? true,
    amount: balance ? Math.abs(balance).toFixed(2) : '',
    // Null until chosen: then the group decides.
    side: balance ? (balance < 0 ? 'credit' : 'debit') : null,
    account_type: row?.account_type || '',
    ...Object.fromEntries(BANK_FIELDS.map(([key]) => [key, row?.[key] || ''])),
  }
}

/** The amount typed, in rupees, or null when it is not one. Takes 1,50,000.50 too. */
export function readAmount(text) {
  const plain = String(text ?? '').replace(/[,\s₹]/g, '')
  if (!plain) return 0
  if (!/^\d{1,12}(\.\d{1,2})?$/.test(plain)) return null
  return Number(plain)
}

export function formToLedger(form, group) {
  const amount = readAmount(form.amount) || 0
  const bank = group?.root_code === 'bank'
  return {
    name: squash(form.name),
    group_id: form.group_id,
    active: form.active,
    opening_balance: amount && (form.side || usualSide(group)) === 'credit' ? -amount : amount,
    account_type: (bank && form.account_type) || null,
    ...Object.fromEntries(BANK_FIELDS.map(([key]) => {
      const text = CODES.has(key) ? String(form[key]).replace(/\s/g, '').toUpperCase() : squash(form[key])
      return [key, (bank && text) || null]
    })),
  }
}

/** What is wrong, by field. */
export function ledgerProblems(form, group) {
  const problems = {}
  const row = formToLedger(form, group)
  if (!row.name) problems.name = 'Enter the ledger name.'
  else if (row.name.length > LEDGER_NAME_MAX) problems.name = `Use at most ${LEDGER_NAME_MAX} characters.`
  if (!group) problems.group_id = 'Choose the group.'
  if (readAmount(form.amount) === null) problems.amount = 'Enter an amount with at most two decimals.'
  for (const [key, , , pattern, message] of BANK_FIELDS) if (pattern && row[key] && !pattern.test(row[key])) problems[key] = message
  return problems
}

/** "₹1,500.00 Dr": which side it is on, as accounts are read. */
export function balanceText(value) {
  const number = Number(value) || 0
  return number === 0 ? formatRupees(0) : `${formatRupees(Math.abs(number))} ${number < 0 ? 'Cr' : 'Dr'}`
}

/** What the list shows of one ledger. `balances` is a Map of id to closing balance, or null. */
export function ledgerRow(row, groups, balances) {
  const party = row.clients || row.vendors || {}
  return {
    ...row,
    kind: row.client_id ? 'client' : row.vendor_id ? 'vendor' : 'ledger',
    group: groups.find((group) => group.id === row.group_id)?.name || '',
    gstin: party.gstin || '',
    pan: party.pan_number || '',
    opening: Number(row.opening_balance) || 0,
    closing: balances ? balances.get(row.id) ?? 0 : null,
  }
}

export const NO_LEDGER_FILTERS = { search: '', status: '', group: '', hideZero: false, columns: {} }
const COLUMN_TEXT = {
  name: (row) => row.name, group: (row) => row.group, gstin: (row) => row.gstin, pan: (row) => row.pan,
  opening: (row) => balanceText(row.opening), closing: (row) => (row.closing === null ? '' : balanceText(row.closing)),
}
// 1500 finds ₹1,500.00.
const loose = (text) => keyOf(text).replace(/[,₹]/g, '')

/** The rows that match everything asked for. */
export function narrowLedgers(rows, filters, groups) {
  const search = loose(filters.search)
  const columns = Object.entries(filters.columns).map(([key, text]) => [key, loose(text)]).filter(([, text]) => text)
  return rows.filter((row) => (!search || ['name', 'group', 'gstin', 'pan'].some((key) => loose(COLUMN_TEXT[key](row)).includes(search)))
    && columns.every(([key, text]) => loose(COLUMN_TEXT[key](row)).includes(text))
    && (!filters.status || row.active === (filters.status === 'active'))
    && (!filters.group || isWithin(groups, row.group_id, Number(filters.group)))
    && (!filters.hideZero || row.closing === null || row.closing !== 0))
}

/** `sort` is { column, ascending }, or null for by name. */
export function sortLedgers(rows, sort) {
  const { column, ascending } = sort || { column: 'name', ascending: true }
  const sign = ascending ? 1 : -1
  const byName = (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true }) || a.id - b.id
  return [...rows].sort((a, b) => {
    const [left, right] = [a[column], b[column]]
    const order = typeof left === 'string' ? left.localeCompare(right, 'en', { sensitivity: 'base', numeric: true }) : Number(left) - Number(right)
    return order * sign || byName(a, b)
  })
}
