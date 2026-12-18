import assert from 'node:assert/strict'
import { test } from 'node:test'
import { salesOrderLines } from '../src/lib/salesOrderLines.js'

// A sales order and the purchase order raised for it keep their lines in one
// table under the same sales_order_id. Synthetic rows.
const LINES = [
  { id: 4, sales_order_id: 10, purchase_order_id: 70, name: 'Hoarding, bought', after_tax_amount: 106200 },
  { id: 3, sales_order_id: 10, purchase_order_id: null, name: 'Printing', after_tax_amount: 11800 },
  { id: 1, sales_order_id: 10, purchase_order_id: null, name: 'Hoarding', after_tax_amount: 147500 },
  { id: 2, sales_order_id: 11, purchase_order_id: null, name: 'Another order', after_tax_amount: 5900 },
]

// Stands in for supabase-js: applies each filter to the rows above.
function clientWith(tables) {
  return {
    from(table) {
      let rows = tables[table]
      const query = {
        select: () => query,
        eq(column, value) {
          rows = rows.filter((row) => row[column] === value)
          return query
        },
        is(column, value) {
          rows = rows.filter((row) => row[column] === value)
          return query
        },
        order(column) {
          rows = [...rows].sort((a, b) => a[column] - b[column])
          return query
        },
        then: (resolve) => resolve({ data: rows, error: null }),
      }
      return query
    },
  }
}

test("a sales order's lines leave out what its purchase orders buy", async () => {
  const { data } = await salesOrderLines(clientWith({ salesorderdocument: LINES }), 10)
  assert.deepEqual(data.map((line) => line.name), ['Hoarding', 'Printing'])
  assert.equal(data.reduce((sum, line) => sum + line.after_tax_amount, 0), 159300)
})

test('an order with only purchase lines has no sales lines', async () => {
  const bought = LINES.filter((line) => line.purchase_order_id !== null)
  const { data } = await salesOrderLines(clientWith({ salesorderdocument: bought }), 10)
  assert.deepEqual(data, [])
})
