// Number series: what a prefix fills in, and what the forms refuse. All made up.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firstNumber, formToSeries, isGiven, newSeries, numberProblem, partChoices, seriesProblems, seriesText, seriesToForm } from '../src/lib/numberSeries.js'

test('a prefix takes the month and the year from the date', () => {
  assert.equal(seriesText('DGM/{MMM}-{MM}/{YY}/{YYYY} {FY} {FULLFY}', '2027-03-31'), 'DGM/MAR-03/27/2027 26-27 2026-2027')
  assert.deepEqual([seriesText('{FY}', '2027-04-01'), seriesText('{FY}', '2099-12-01'), seriesText('{FULLFY}', '2099-12-01'), seriesText('', '2026-12-01')], ['27-28', '99-00', '2099-2100', ''])
  assert.deepEqual(Array.from({ length: 12 }, (_, month) => seriesText('{MMM}', `2026-${String(month + 1).padStart(2, '0')}-15`)).join(' '), 'JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC')
  assert.equal(firstNumber({ prefix: 'DGM/{MMM}', start_number: '009', suffix: '/{YY}' }, '2026-12-17'), 'DGM/DEC009/26')
  assert.equal(firstNumber({ method: 'manual', prefix: 'SO/', start_number: '1', suffix: '' }, '2026-12-17'), 'SO/…')
  for (const { code, label } of partChoices('2026-12-17')) assert.ok(label.includes(`(${seriesText(code, '2026-12-17')})`), label)
})

test('a series form says what is wrong', () => {
  const form = (more) => ({ ...newSeries('sales_order'), name: 'Main', ...more })
  const all = [{ id: 1, document: 'sales_order', name: 'Default series' }, { id: 2, document: 'purchase_order', name: 'Office' }]
  const wrong = (more, id) => Object.keys(seriesProblems(form(more), all, id))
  assert.deepEqual(wrong({}), [])
  assert.deepEqual(wrong({ name: ' ' }), ['name'])
  assert.deepEqual(wrong({ name: 'default  SERIES' }), ['name'])
  assert.deepEqual(wrong({ name: 'default series' }, 1), [])
  assert.deepEqual(wrong({ name: 'Office' }), [])
  for (const start_number of ['', '7A', '-1', '1.5', '1234567890123']) assert.deepEqual(wrong({ start_number }), ['start_number'], start_number)
  assert.deepEqual(wrong({ prefix: '{DAY}', suffix: '{FY' }), ['prefix', 'suffix'])
  assert.deepEqual(wrong({ prefix: '{F', suffix: 'Y}' }), ['prefix', 'suffix'])
  assert.deepEqual(wrong({ prefix: 'A{FY}B{YYYY}', suffix: '{MM}' }), [])
  const sent = formToSeries(form({ name: '  Two   words ', start_number: ' 001 ' }))
  assert.deepEqual([sent.name, sent.start_number], ['Two words', '001'])
  assert.deepEqual(seriesToForm({ id: 4, ...sent, is_default: true, active: true }), sent)
})

test('who types the number', () => {
  const problem = (method, body) => numberProblem({ method }, body) !== ''
  assert.deepEqual([problem('manual', ''), problem('manual', 'SO/7-A')], [true, false])
  assert.deepEqual([problem('automatic_override', ''), problem('automatic_override', ' 250 '), problem('automatic_override', '25A')], [false, false, true])
  assert.deepEqual([problem('automatic', 'x'), problem('automatic_multi_user', '')], [false, false])
  assert.deepEqual([isGiven({ method: 'automatic' }), isGiven({ method: 'automatic_multi_user' }), isGiven({ method: 'manual' }), isGiven(null)], [true, true, false, false])
})
