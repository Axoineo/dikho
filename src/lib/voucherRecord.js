// Rules for receipts, payments and journals that need no browser and no database.
// save_voucher() in 20261217180000_ledgers.sql checks the same again.
import { readAmount } from './ledgerRecord.js'

// `bankSide`: the side the bank or cash ledger is on. A journal has none.
export const VOUCHER_KINDS = {
  receipt: { kind: 'receipt', one: 'receipt', many: 'receipts', title: 'Receipts', path: '/receipts', bankSide: 'debit', bankLabel: 'Received in', partyLabel: 'Received from', amountLabel: 'Received', copy: 'Money that came in, from clients or anyone else.' },
  payment: { kind: 'payment', one: 'payment', many: 'payments', title: 'Payments', path: '/payments', bankSide: 'credit', bankLabel: 'Paid from', partyLabel: 'Paid to', amountLabel: 'Paid', copy: 'Money that went out, to vendors or anyone else.' },
  journal: { kind: 'journal', one: 'journal', many: 'journals', title: 'Journals', path: '/journals', bankSide: null, amountLabel: 'Amount', copy: 'Entries between ledgers that are no receipt or payment.' },
}
export const PAYMENT_MODES = ['Bank transfer', 'UPI', 'Cheque', 'Cash', 'Card', 'Other']

/** The permission an action needs: view, create, edit or delete. */
export const voucherPermission = ({ kind }, action) => (kind === 'journal' ? `journals.${action}` : `payments.${action === 'create' ? 'record' : action}`)

const pad = (number) => String(number).padStart(2, '0')
/** Today where the person is, not in London. */
export const today = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

/** The year a financial year starts in: 2027-03-31 is in 2026. */
export const financialYear = (date) => Number(date.slice(0, 4)) - (date.slice(5, 7) < '04' ? 1 : 0)
export const yearStart = (year) => `${year}-04-01`
export const yearEnd = (year) => `${year + 1}-03-31`
export const yearLabel = (year) => `${year}-${pad((year + 1) % 100)}`

const realDate = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && text >= '2000-01-01' && text <= '2100-12-31' && !Number.isNaN(Date.parse(text))

/** One more than the highest plain number, as the database counts. */
export const nextNumber = (numbers) => String(Math.max(0, ...numbers.filter((number) => /^[0-9]{1,15}$/.test(number)).map(Number)) + 1)

export const blankLine = (side) => ({ side, ledger_id: null, amount: '' })

export function voucherToForm(row, { bankSide }, date) {
  const lines = [...(row?.voucher_lines || [])].sort((a, b) => a.position - b.position)
    .map((line) => ({ side: Number(line.debit) > 0 ? 'debit' : 'credit', ledger_id: line.ledger_id, amount: Number(line.debit || line.credit).toFixed(2) }))
  // A receipt's and a payment's bank or cash line first.
  if (bankSide) lines.sort((a, b) => (b.side === bankSide) - (a.side === bankSide))
  const other = bankSide === 'credit' ? 'debit' : 'credit'
  return {
    number: row?.number || '',
    voucher_date: row?.voucher_date || date,
    payment_mode: row?.payment_mode || '',
    reference_number: row?.reference_number || '',
    narration: row?.narration || '',
    lines: lines.length ? lines : [blankLine(bankSide || 'debit'), blankLine(other)],
  }
}

// In paise: 0.1 + 0.2 is not 0.3.
const paise = (line) => Math.round((readAmount(line.amount) || 0) * 100)
export const sideTotal = (lines, side) => lines.filter((line) => line.side === side).reduce((sum, line) => sum + paise(line), 0) / 100

/** What save_voucher() takes: [voucher, lines]. On a receipt one amount is for both lines. */
export function formToVoucher(form, { kind, bankSide }, requestId) {
  const lines = bankSide ? form.lines.map((line) => ({ ...line, amount: form.lines[0].amount })) : form.lines
  return [
    { kind, number: form.number.trim(), voucher_date: form.voucher_date, payment_mode: form.payment_mode, reference_number: form.reference_number.trim(), narration: form.narration.trim(), request_id: requestId },
    lines.map((line) => ({ ledger_id: line.ledger_id, [line.side]: paise(line) / 100 })),
  ]
}

/** What is wrong, by field; a line's fields are `ledger0`, `amount0` and so on. */
export function voucherProblems(form, { bankSide }, lockedUntil) {
  const problems = {}
  if (!realDate(form.voucher_date)) problems.voucher_date = 'Enter the date.'
  else if (lockedUntil && form.voucher_date <= lockedUntil) problems.voucher_date = 'Entries are locked on this date.'
  form.lines.forEach((line, index) => {
    if (!line.ledger_id) problems[`ledger${index}`] = 'Choose a ledger.'
    else if (form.lines.some((other) => other.side !== line.side && other.ledger_id === line.ledger_id)) problems[`ledger${index}`] = 'The same ledger is on both sides.'
    if (bankSide && index) return
    const amount = readAmount(line.amount)
    if (amount === null) problems[`amount${index}`] = 'Enter an amount with at most two decimals.'
    else if (amount === 0) problems[`amount${index}`] = 'Enter the amount.'
  })
  if (!bankSide && !Object.keys(problems).some((key) => key.startsWith('amount')) && sideTotal(form.lines, 'debit') !== sideTotal(form.lines, 'credit')) {
    problems.total = 'Debit and credit must be equal.'
  }
  return problems
}

/** Whether what was saved is what was sent. It is not when an earlier try of the same form got through. */
export function isSaved([voucher, lines], saved) {
  const text = (value) => value || ''
  return saved.voucher_date === voucher.voucher_date && (!voucher.number || saved.number === voucher.number)
    && ['payment_mode', 'reference_number', 'narration'].every((key) => text(saved[key]) === text(voucher[key]))
    && saved.lines.length === lines.length
    && saved.lines.every((line, index) => line.ledger_id === lines[index].ledger_id && Number(line.debit) === (lines[index].debit || 0) && Number(line.credit) === (lines[index].credit || 0))
}

/** What the list shows of one voucher. */
export function voucherRow(row, { bankSide }) {
  const lines = [...row.voucher_lines].sort((a, b) => a.position - b.position)
  // No name: the person may not open that ledger.
  const on = (side) => lines.filter((line) => Number(line[side]) > 0).map((line) => line.ledgers?.name || 'Hidden ledger').join(', ')
  return {
    ...row, name: row.number, date: row.voucher_date, mode: row.payment_mode || '', reference: row.reference_number || '', note: row.narration || '',
    first: on(bankSide || 'debit'), second: on(bankSide === 'credit' ? 'debit' : 'credit'),
    amount: lines.reduce((sum, line) => sum + Math.round(Number(line.debit) * 100), 0) / 100,
  }
}

const key = (text) => String(text).toLowerCase().replace(/[,₹\s]+/g, '')
export function narrowVouchers(rows, { search, mode }) {
  const wanted = key(search)
  return rows.filter((row) => (!mode || row.mode === mode)
    && (!wanted || [row.number, row.first, row.second, row.reference, row.note, row.amount.toFixed(2)].some((text) => key(text).includes(wanted))))
}

/** `sort` is { column, ascending }, or null for the newest first. */
export function sortVouchers(rows, sort) {
  const { column, ascending } = sort || { column: 'date', ascending: false }
  const sign = ascending ? 1 : -1
  return [...rows].sort((a, b) => {
    const order = column === 'amount' ? a.amount - b.amount : String(a[column]).localeCompare(String(b[column]), 'en', { sensitivity: 'base', numeric: true })
    return order * sign || (a.id - b.id) * sign
  })
}
export const totalOf = (rows) => rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100
