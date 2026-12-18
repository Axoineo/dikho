// The preview's stand-in for supabase/migrations/20261217230000_number_series.sql: number
// series, and the number an order gets when it is saved. It copies the rules, not the
// SQL; the SQL itself is tested by supabase/tests/number_series.sql.
import { seriesText } from '../../src/lib/numberSeries.js'
import { financialYear, today } from '../../src/lib/voucherRecord.js'

const key = (text) => String(text || '').replace(/\s+/g, '').toLowerCase()

export function numbersStandIn({ TABLES, can, newId, reply, fail, old }) {
  const stamp = () => new Date().toISOString() + newId()
  const first = (id, document) => ({ id, document, name: 'Default series', method: 'manual', start_number: '1', restart_yearly: true, prefix: '', suffix: '', is_default: true, active: true, updated_at: stamp() })
  // Invoices as HisabKitab numbers them: DGM/DEC141/26, the number running on all year.
  // Quotes as HisabKitab's pro-forma invoices: PI_1033.
  const series = [first(1, 'sales_order'), first(2, 'purchase_order'), { ...first(3, 'sales_invoice'), method: 'automatic_override', prefix: 'DGM/{MMM}', suffix: '/{YY}', start_number: '141' },
    { ...first(4, 'quote'), method: 'automatic_override', prefix: 'PI_', start_number: '1031', restart_yearly: false }]
  TABLES.number_series = series

  const refuse = (message, status = 409) => fail(status, `PT${status}`, message)
  const kindOf = (row) => (row.vendor_address_id == null ? 'sales_order' : 'purchase_order')
  const dateOf = (row) => row.order_date || String(row.created_at || today()).slice(0, 10)
  // Orders, or invoices with the names of an order.
  const rowsOf = (document) => (document === 'sales_invoice'
    ? (TABLES.sales_invoices || []).map((row) => ({ id: row.id, number_series_id: row.number_series_id, number_body: row.number_body, order_number: row.invoice_number, order_date: row.invoice_date }))
    : document === 'quote'
      ? (TABLES.quotes || []).map((row) => ({ id: row.id, number_series_id: row.number_series_id, number_body: row.number_body, order_number: row.quote_number, order_date: row.quote_date }))
      : TABLES.salesorder.filter((row) => kindOf(row) === document))
  const WHAT = { sales_invoice: 'Invoices are', quote: 'Quotes are' }
  const used = (document, number, date, except) => rowsOf(document).some((row) => row.id !== except && key(row.order_number) === key(number) && financialYear(dateOf(row)) === financialYear(date))

  function nextBody(row, date) {
    const last = rowsOf(row.document).filter((order) => order.number_series_id === row.id && /^\d{1,15}$/.test(order.number_body || '') && (!row.restart_yearly || financialYear(dateOf(order)) === financialYear(date)))
      .sort((a, b) => b.id - a.id)[0]
    for (let number = last ? Number(last.number_body) + 1 : Number(row.start_number); ; number += 1) {
      const body = String(number).padStart(row.start_number.length, '0')
      if (!used(row.document, seriesText(row.prefix, date) + body + seriesText(row.suffix, date), date, null)) return body
    }
  }

  function writeSeries(method, matched, body) {
    if (!can('settings.manage')) return method === 'POST' ? fail(403, '42501', 'new row violates row-level security policy') : reply([])
    const row = matched[0]
    if (method !== 'POST' && !row) return reply([])
    if (window.__crmFail === 'save') return refuse('The database is busy. Try again.')
    if (method === 'DELETE') {
      if (row.is_default) return refuse('The default series cannot be deleted. Choose another default first.')
      if (rowsOf(row.document).some((order) => order.number_series_id === row.id)) return refuse(`${WHAT[row.document] || 'Orders are'} numbered with "${row.name}", so it cannot be deleted. Make it inactive instead.`)
      series.splice(series.indexOf(row), 1)
      return reply([row])
    }
    const next = { ...(row || { is_default: false, active: true }), ...(Array.isArray(body) ? body[0] : body), id: row?.id ?? newId(), updated_at: stamp() }
    if (series.some((other) => other !== row && other.document === next.document && key(other.name) === key(next.name))) return refuse('A series with this name already exists.')
    if (next.is_default && !next.active) return refuse('The default series stays active. Choose another default first.')
    if (next.is_default) series.filter((other) => other.document === next.document).forEach((other) => { other.is_default = false })
    if (row) Object.assign(row, next)
    else series.push(next)
    return reply([next])
  }

  /** Numbers an order on its way in. An answer means it was refused. */
  function writeOrder(method, matched, body) {
    for (const row of method === 'POST' ? (Array.isArray(body) ? body : [body]) : matched) {
      const before = method === 'POST' ? null : row
      const after = { ...before, ...(before ? body : row) }
      const document = kindOf(after)
      const date = dateOf(after)
      const own = series.find((item) => item.id === after.number_series_id)
      const target = before ? body : row
      if (!before && after.number_series_id) {
        if (!own?.active || own.document !== document) return refuse('This number series is not in use. Choose another one.')
        const typed = ['manual', 'automatic_override'].includes(own.method) ? String(after.number_body || '').trim() : ''
        if (own.method === 'manual' && !typed) return refuse('Enter the order number.', 400)
        target.number_body = typed || nextBody(own, date)
        target.order_number = seriesText(own.prefix, date) + target.number_body + seriesText(own.suffix, date)
        after.order_number = target.order_number
      }
      if (before && (!('order_number' in body) || (body.order_number === before.order_number && financialYear(date) === financialYear(dateOf(before))))) continue
      if (before && own && body.order_number !== before.order_number && ['automatic', 'automatic_multi_user'].includes(own.method)) return refuse('This number was given out automatically, so it cannot be changed.')
      if (used(document, after.order_number, date, before?.id)) return refuse(`The number ${after.order_number} is already used in this financial year.`)
    }
    return null
  }

  /**
   * The number of an invoice, as sales_invoice_number() gives it: { number, body }, or a
   * refusal. `before` is the invoice as it was, for a change.
   */
  function numberDocument(document, row, before) {
    const [name, words] = document === 'quote' ? ['quote', 'quote'] : ['invoice', 'invoice']
    const date = row[`${name}_date`]
    const own = series.find((item) => item.id === (before ? before.number_series_id : row.number_series_id))
    let number = String(row[`${name}_number`] || before?.[`${name}_number`] || '').trim()
    let body = before ? before.number_body : null
    if (!before && own) {
      if (!own.active || own.document !== document) return { refused: refuse('This number series is not in use. Choose another one.') }
      const typed = ['manual', 'automatic_override'].includes(own.method) ? String(row.number_body || '').trim() : ''
      if (own.method === 'manual' && !typed) return { refused: refuse(`Enter the ${words} number.`, 400) }
      body = typed || nextBody(own, date)
      number = seriesText(own.prefix, date) + body + seriesText(own.suffix, date)
    }
    if (!number) return { refused: refuse(`Enter the ${words} number.`, 400) }
    if (before && own && number !== before[`${name}_number`] && ['automatic', 'automatic_multi_user'].includes(own.method)) return { refused: refuse('This number was given out automatically, so it cannot be changed.') }
    if (used(document, number, date, before?.id)) return { refused: refuse(`The number ${number} is already used in this financial year.`) }
    return { number, body }
  }
  const numberInvoice = (invoice, before) => numberDocument('sales_invoice', invoice, before)
  const numberQuote = (quote, before) => numberDocument('quote', quote, before)

  return {
    numberInvoice,
    numberQuote,
    before: (table) => (old && ['number_series', 'next_order_number'].includes(table)
      ? fail(404, table === 'number_series' ? 'PGRST205' : 'PGRST202', `Could not find 'public.${table}' in the schema cache`) : null),
    write(table, method, matched, body) {
      if (table === 'number_series') return writeSeries(method, matched, body)
      if (table === 'salesorder' && !old && method !== 'DELETE') return writeOrder(method, matched, body)
      return null
    },
    next({ p_series: id, p_date: date }) {
      const row = series.find((item) => item.id === id)
      if (!row) return refuse('This number series was removed.', 404)
      if (window.__crmFail === 'next') return refuse('The database is busy. Try again.')
      const day = date || today()
      return reply({ prefix: seriesText(row.prefix, day), body: row.method === 'manual' ? null : nextBody(row, day), suffix: seriesText(row.suffix, day) })
    },
  }
}
