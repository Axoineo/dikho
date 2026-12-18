// The rules for ledgers and groups. Every name and number here is made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  balanceText, formToLedger, groupLabel, isWithin, ledgerProblems, ledgerRow, ledgerToForm, narrowLedgers, NO_LEDGER_FILTERS, partyOf, readAmount, sortLedgers, usualSide,
} from '../src/lib/ledgerRecord.js'

const GROUPS = [
  { id: 1, name: 'Bank', parent_id: null, root_code: 'bank', nature: 'asset' },
  { id: 2, name: 'Customers', parent_id: null, root_code: 'customers', nature: 'asset' },
  { id: 3, name: 'Media buyers', parent_id: 2, root_code: 'customers', nature: 'asset' },
  { id: 4, name: 'North', parent_id: 3, root_code: 'customers', nature: 'asset' },
  { id: 5, name: 'Capital', parent_id: null, root_code: 'capital', nature: 'liability' },
]
const [BANK, , , NORTH, CAPITAL] = GROUPS
const form = (more) => ({ ...ledgerToForm(null), name: 'Test Bank', group_id: 1, ...more })

test('groups: the path, what is below what, and which hold clients', () => {
  assert.equal(groupLabel(GROUPS, 4), 'Customers / Media buyers / North')
  assert.equal(isWithin(GROUPS, 4, 2), true)
  assert.equal(isWithin(GROUPS, 2, 4), false)
  assert.equal(partyOf(NORTH), 'client')
  assert.equal(partyOf(BANK), null)
  // A circle must not hang the page.
  assert.equal(isWithin([{ id: 1, parent_id: 2 }, { id: 2, parent_id: 1 }], 1, 9), false)
})

test('a ledger needs a name and a group, and little else', () => {
  assert.deepEqual(Object.keys(ledgerProblems(ledgerToForm(null), undefined)), ['name', 'group_id'])
  assert.deepEqual(ledgerProblems(form(), BANK), {})
  assert.ok(ledgerProblems(form({ name: 'x'.repeat(101) }), BANK).name)
  assert.ok(ledgerProblems(form({ ifsc: 'ABC' }), BANK).ifsc)
  assert.ok(ledgerProblems(form({ upi_id: 'nobody' }), BANK).upi_id)
  assert.deepEqual(ledgerProblems(form({ ifsc: ' test0001234 ', account_number: '0001 1122 2333', swift_code: 'testinbb' }), BANK), {})
})

test('amounts: what is read, and what is refused instead of guessed', () => {
  assert.deepEqual(['', '1,50,000.50', '₹ 12', '0.1'].map(readAmount), [0, 150000.5, 12, 0.1])
  assert.deepEqual(['-5', '1.234', 'abc', '1e5', '1.2.3', '1234567890123'].map(readAmount), [null, null, null, null, null, null])
})

test('the opening balance has a side: the group’s usual one until chosen', () => {
  assert.equal(usualSide(CAPITAL), 'credit')
  assert.equal(formToLedger(form({ amount: '500' }), BANK).opening_balance, 500)
  assert.equal(formToLedger(form({ amount: '500' }), CAPITAL).opening_balance, -500)
  assert.equal(formToLedger(form({ amount: '500', side: 'credit' }), BANK).opening_balance, -500)
  assert.ok(Object.is(formToLedger(form({ amount: '0', side: 'credit' }), BANK).opening_balance, 0))
})

test('an untouched ledger is sent back as it was, and bank details go with the bank', () => {
  const saved = { name: 'Test Bank', group_id: 1, active: false, opening_balance: -1500.5, account_type: 'Current', account_holder: 'Test LLP', account_number: '000111222333', ifsc: 'TEST0001234', bank_name: null, bank_branch: null, upi_id: 'test@bank', swift_code: null }
  assert.deepEqual(formToLedger(ledgerToForm(saved), BANK), saved)
  const moved = formToLedger({ ...ledgerToForm(saved), group_id: 5 }, CAPITAL)
  assert.deepEqual([moved.account_number, moved.ifsc, moved.account_type, moved.opening_balance], [null, null, null, -1500.5])
})

test('the list: filters together, amounts as typed, and sorting by value', () => {
  const rows = [
    { id: 1, name: 'Test Bank', group_id: 1, active: true, opening_balance: 1500 },
    { id: 2, name: 'blue kite', group_id: 4, active: true, opening_balance: '-20.00', client_id: 7, clients: { gstin: '24AAACB1234C1Z5', pan_number: 'AAACB1234C' } },
    { id: 3, name: 'Owner', group_id: 5, active: false, opening_balance: 0 },
  ].map((row) => ledgerRow(row, GROUPS, new Map([[1, 900], [2, 0]])))
  const ids = (filters) => narrowLedgers(rows, { ...NO_LEDGER_FILTERS, ...filters }, GROUPS).map((row) => row.id)
  assert.equal(rows[1].kind, 'client')
  assert.equal(rows[2].closing, 0)
  assert.equal(balanceText(rows[1].opening), '₹20.00 Cr')
  assert.deepEqual(ids({}), [1, 2, 3])
  assert.deepEqual(ids({ search: 'aaacb1234c' }), [2])
  assert.deepEqual(ids({ group: '2' }), [2])
  assert.deepEqual(ids({ status: 'inactive' }), [3])
  assert.deepEqual(ids({ hideZero: true }), [1])
  assert.deepEqual(ids({ columns: { opening: '1,500', name: ' bank ' } }), [1])
  assert.deepEqual(ids({ columns: { opening: 'cr' } }), [2])
  assert.deepEqual(sortLedgers(rows, null).map((row) => row.id), [2, 3, 1])
  assert.deepEqual(sortLedgers(rows, { column: 'opening', ascending: true }).map((row) => row.id), [2, 3, 1])
  assert.deepEqual(sortLedgers(rows, { column: 'opening', ascending: false }).map((row) => row.id), [1, 3, 2])
  // Balances that could not be read hide nothing.
  assert.equal(narrowLedgers([ledgerRow({ id: 9, name: 'x', group_id: 1, active: true, opening_balance: 0 }, GROUPS, null)], { ...NO_LEDGER_FILTERS, hideZero: true }, GROUPS).length, 1)
})
