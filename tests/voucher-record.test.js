// The rules for receipts, payments and journals. Everything here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  financialYear, formToVoucher, isSaved, narrowVouchers, nextNumber, sideTotal, sortVouchers, today, totalOf, VOUCHER_KINDS, voucherPermission, voucherProblems, voucherRow, voucherToForm, yearEnd, yearLabel,
} from '../src/lib/voucherRecord.js'

const { receipt, payment, journal } = VOUCHER_KINDS
const filled = (kind, more) => {
  const form = voucherToForm(null, kind, '2026-12-17')
  return { ...form, lines: form.lines.map((line, index) => ({ ...line, ledger_id: index + 1, amount: '1,500.50' })), ...more }
}

test('financial years run from April to March', () => {
  assert.deepEqual(['2026-03-31', '2026-04-01', '2027-03-31'].map(financialYear), [2025, 2026, 2026])
  assert.equal(yearLabel(2026), '2026-27')
  assert.equal(yearLabel(2099), '2099-00')
  assert.equal(yearEnd(2026), '2027-03-31')
  assert.equal(today(new Date(2026, 0, 5, 0, 30)), '2026-01-05')
})

test('the next number counts plain numbers only', () => {
  assert.equal(nextNumber([]), '1')
  assert.equal(nextNumber(['2', '10', 'R-99', '007']), '11')
})

test('permissions: adding a receipt is payments.record', () => {
  assert.deepEqual([voucherPermission(receipt, 'create'), voucherPermission(payment, 'edit'), voucherPermission(journal, 'create')], ['payments.record', 'payments.edit', 'journals.create'])
})

test('a receipt debits the bank, a payment credits it, with one amount for both', () => {
  const lines = (kind) => formToVoucher(filled(kind), kind, 'x')[1]
  assert.deepEqual(lines(receipt), [{ ledger_id: 1, debit: 1500.5 }, { ledger_id: 2, credit: 1500.5 }])
  assert.deepEqual(lines(payment), [{ ledger_id: 1, credit: 1500.5 }, { ledger_id: 2, debit: 1500.5 }])
})

test('what is wrong is said by field', () => {
  assert.deepEqual(voucherProblems(filled(receipt), receipt, null), {})
  assert.deepEqual(Object.keys(voucherProblems(voucherToForm(null, receipt, ''), receipt, null)), ['voucher_date', 'ledger0', 'amount0', 'ledger1'])
  assert.ok(voucherProblems(filled(receipt), receipt, '2026-12-17').voucher_date)
  assert.ok(!voucherProblems(filled(receipt), receipt, '2026-12-16').voucher_date)
  const same = filled(payment)
  same.lines[1].ledger_id = 1
  assert.ok(voucherProblems(same, payment, null).ledger1)
  const odd = filled(journal)
  odd.lines[1].amount = '1500.49'
  assert.ok(voucherProblems(odd, journal, null).total)
  // 0.1 + 0.2 is 0.3 here.
  const split = { ...odd, lines: [{ side: 'debit', ledger_id: 1, amount: '0.1' }, { side: 'debit', ledger_id: 2, amount: '0.2' }, { side: 'credit', ledger_id: 3, amount: '0.3' }] }
  assert.equal(sideTotal(split.lines, 'debit'), 0.3)
  assert.deepEqual(voucherProblems(split, journal, null), {})
})

const SAVED = { id: 5, kind: 'payment', number: '4', voucher_date: '2026-12-17', payment_mode: 'UPI', reference_number: null, narration: 'Rent', voucher_lines: [
  { position: 1, ledger_id: 8, debit: 1500.5, credit: 0, ledgers: { name: 'Office rent' } }, { position: 2, ledger_id: 3, debit: 0, credit: 1500.5, ledgers: null }] }

test('an entry opened from the database has its bank first and goes back unchanged', () => {
  const form = voucherToForm(SAVED, payment)
  assert.deepEqual(form.lines.map((line) => [line.side, line.ledger_id]), [['credit', 3], ['debit', 8]])
  const sent = formToVoucher(form, payment, null)
  assert.deepEqual(sent[1], [{ ledger_id: 3, credit: 1500.5 }, { ledger_id: 8, debit: 1500.5 }])
  const answer = { ...SAVED, lines: [{ ledger_id: 3, debit: 0, credit: '1500.50' }, { ledger_id: 8, debit: '1500.50', credit: 0 }] }
  assert.equal(isSaved(sent, answer), true)
  // An earlier try of the same form got through, and the amount was changed since.
  assert.equal(isSaved(sent, { ...answer, lines: answer.lines.map((line) => ({ ...line, debit: line.debit && 9, credit: line.credit && 9 })) }), false)
  assert.equal(isSaved(sent, { ...answer, narration: 'Old' }), false)
})

test('the list: names, hidden ledgers, search, order and total', () => {
  const rows = [voucherRow(SAVED, payment), voucherRow({ ...SAVED, id: 6, number: '10', payment_mode: 'Cash', voucher_date: '2026-12-18' }, payment)]
  assert.deepEqual([rows[0].first, rows[0].second, rows[0].amount], ['Hidden ledger', 'Office rent', 1500.5])
  assert.equal(narrowVouchers(rows, { search: '1,500.5', mode: '' }).length, 2)
  assert.deepEqual(narrowVouchers(rows, { search: 'office RENT', mode: 'Cash' }).map((row) => row.id), [6])
  assert.deepEqual(sortVouchers(rows, null).map((row) => row.id), [6, 5])
  assert.deepEqual(sortVouchers(rows, { column: 'number', ascending: true }).map((row) => row.id), [5, 6])
  assert.equal(totalOf(rows), 3001)
})
