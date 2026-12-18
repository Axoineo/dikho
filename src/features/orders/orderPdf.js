// An order as a PDF, laid out as HisabKitab prints one: our details, the party's, the lines,
// the totals with the amount in words, GST by HSN/SAC, terms, bank and signature. Drawn
// from scratch with pdf-lib, so long orders run onto more pages. Loaded only when needed.
import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import { formatDisplayDate, formatMoney } from '../../lib/format'
import { invoiceGstRate } from '../../lib/gst'
import { numberToWords } from '../../lib/money'
import { formTotals, isPurchase, orderToForm } from '../../lib/orderRecord'
import { taxSummary } from '../../lib/orderTotals'
import { addressLine } from '../../lib/partyRecord'

const SIZES = { A4: [595.28, 841.89], A5: [419.53, 595.28] }
const INK = rgb(0.1, 0.12, 0.16)
const MUTED = rgb(0.38, 0.42, 0.48)
const LINE = rgb(0.8, 0.83, 0.87)
const BRAND = rgb(0.11, 0.3, 0.55)
const SHADE = rgb(0.95, 0.96, 0.98)

const text = (value) => (value === null || value === undefined ? '' : String(value)).replace(/\s+/g, ' ').trim()
const rate = (value) => (value === null || value === undefined || value === '' ? '' : `${Number(value)}%`)

async function fonts(pdf) {
  pdf.registerFontkit(fontkit)
  const [regular, medium] = await Promise.all(['/Temps/Roboto-Regular.ttf', '/Temps/Roboto-Medium.ttf'].map(async (path) => {
    const answer = await fetch(path)
    if (!answer.ok) throw new Error('The PDF font could not be loaded. Check the connection and try again.')
    return pdf.embedFont(await answer.arrayBuffer(), { subset: true })
  }))
  return { regular, medium }
}

/** Words on lines no wider than `width`; a word too long for one line is cut. */
function wrap(font, size, value, width) {
  const lines = []
  for (const paragraph of String(value ?? '').split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width) { line = next; continue }
      if (line) lines.push(line)
      let rest = word
      while (font.widthOfTextAtSize(rest, size) > width) {
        let cut = rest.length - 1
        while (cut > 1 && font.widthOfTextAtSize(rest.slice(0, cut), size) > width) cut -= 1
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

/**
 * The PDF's bytes. `order` is what get_order() returns, or an invoice as invoiceAsOrder()
 * gives it; `choices` what order_choices() or invoice_choices() returns; `units` the item
 * units, for "2 PCS". `invoice`: a tax invoice, with `copy` its label and `paid` what
 * receipts settle of it.
 */
export async function buildOrderPdf({ kind, order, choices, units = [], size = 'A4', invoice = false, copy = '', paid = null }) {
  const pdf = await PDFDocument.create()
  const { regular, medium } = await fonts(pdf)
  const [width, height] = SIZES[size] || SIZES.A4
  const small = size === 'A5'
  const fs = small ? 6.6 : 8.4
  const margin = small ? 20 : 30
  const inner = width - margin * 2
  const company = choices.company || {}
  const settings = choices.settings || {}
  const purchase = isPurchase(kind)
  const account = order.layout === 'account'
  const form = orderToForm(order)
  const worked = formTotals(form)
  const pdfTitle = invoice ? text(order.title) || text(settings.title) || 'Tax Invoice' : text(order.title) || text(settings.title) || (purchase ? 'Purchase Order' : 'Sales Order')
  // What the database worked out, where it is kept.
  const chargeAmount = (row, index) => (row.amount === null || row.amount === undefined ? worked.charges[index]?.amount ?? 0 : Number(row.amount))
  const adjustmentAmount = (row, index) => (row.amount === null || row.amount === undefined ? worked.adjustments[index] ?? 0 : Number(row.amount))
  const discounted = (invoice || kind.discounts) && (order.lines || []).some((line) => Number(line.discount_value))
  pdf.setTitle(`${pdfTitle} ${text(order.order_number)}`.trim())
  pdf.setCreator('Dikho')

  const pages = []
  let page
  let y
  const put = (value, x, top, { font = regular, sizeOf = fs, color = INK, align = 'left', boxWidth = 0 } = {}) => {
    const words = text(value)
    if (!words) return
    const w = font.widthOfTextAtSize(words, sizeOf)
    const left = align === 'right' ? x - w : align === 'center' ? x + (boxWidth - w) / 2 : x
    page.drawText(words, { x: left, y: top - sizeOf, size: sizeOf, font, color })
  }
  const rule = (top, from = margin, to = width - margin, color = LINE) => page.drawLine({ start: { x: from, y: top }, end: { x: to, y: top }, thickness: 0.6, color })
  const box = (x, top, w, h, fill) => page.drawRectangle({ x, y: top - h, width: w, height: h, borderColor: LINE, borderWidth: 0.6, color: fill })
  const newPage = () => { page = pdf.addPage([width, height]); pages.push(page); y = height - margin }

  /* Header: title, then our company. */
  newPage()
  if (invoice) {
    put(company.gstin ? `GSTIN: ${company.gstin}` : '', margin, y, { font: medium, sizeOf: fs - 0.4 })
    put(copy, width - margin, y, { font: medium, sizeOf: fs - 0.4, color: MUTED, align: 'right' })
    y -= fs + 6
  }
  put(pdfTitle.toUpperCase(), margin, y, { font: medium, sizeOf: fs + 4, color: BRAND, align: 'center', boxWidth: inner })
  y -= fs + 12
  const ourLines = [
    addressLine(company) || [company.address_line1, company.address_line2, company.city, company.state, company.pincode].filter(Boolean).join(', '),
    text(settings.contact_line) || [company.phone && `Tel: ${company.phone}`, company.email].filter(Boolean).join(', '),
    [company.gstin && `GSTIN: ${company.gstin}`, company.pan_number && `PAN: ${company.pan_number}`].filter(Boolean).join('   '),
  ].filter(Boolean)
  put(company.company_name || company.legal_name || '', margin, y, { font: medium, sizeOf: fs + 3 })
  y -= fs + 6
  for (const line of ourLines.flatMap((one) => wrap(regular, fs, one, inner))) { put(line, margin, y, { color: MUTED }); y -= fs + 3 }
  y -= 6

  /* The party, where it goes, and the order's details. */
  const partyBox = (title, lines, x, w, top) => {
    box(x, top, w, 14, SHADE)
    put(title, x + 6, top - 3.5, { font: medium, sizeOf: fs - 0.4 })
    let at = top - 19
    for (const [index, line] of lines.entries()) {
      for (const piece of wrap(index ? regular : medium, fs, line, w - 12)) { put(piece, x + 6, at, { font: index ? regular : medium, color: index ? INK : INK }); at -= fs + 3 }
    }
    return top - at
  }
  const place = (address) => (address ? [address.address_line1, address.address_line2, [address.city, address.state, address.pincode].filter(Boolean).join(', '), address.country && !/^india$/i.test(address.country) ? address.country : ''].map(text).filter(Boolean) : [])
  const party = [text(order.company), purchase ? '' : text(order.order_client_fullname), ...place(order.billing_address), order.party_gstin ? `GSTIN: ${order.party_gstin}` : '', order.party_pan ? `PAN: ${order.party_pan}` : ''].filter(Boolean)
  const ours = { address_line1: company.address_line1, address_line2: company.address_line2, city: company.city, state: company.state, pincode: company.pincode, country: company.country }
  const deliver = purchase ? [text(company.company_name), ...place(ours)] : order.shipping_address ? [text(order.company), ...place(order.shipping_address)] : [text(order.company), ...place(order.billing_address)]
  const details = [
    [kind.number, text(order.order_number)],
    ...(invoice ? [['Invoice date', order.order_date ? formatDisplayDate(order.order_date) : ''], ['PO number', text(order.po_number)], ['PO date', order.po_date ? formatDisplayDate(order.po_date) : '']]
      : [['Date', order.order_date ? formatDisplayDate(order.order_date) : ''], ['Valid until', order.valid_until ? formatDisplayDate(order.valid_until) : '']]),
    ['Place of supply', text(order.place_of_supply) || text(order.billing_address?.state)],
    ['GST', order.gst_type === 'Inter-State' ? 'IGST' : order.gst_type === 'Union Territory' ? 'CGST + UTGST' : 'CGST + SGST'],
    ['CRM reference', text(order.crm_reference_id)],
    ['Brand', text(order.brand_name)],
  ].filter(([, value]) => value)
  const third = (inner - 12) / 3
  const top = y
  const heights = [
    partyBox(purchase ? 'Purchase from' : 'Bill to', party, margin, third, top),
    partyBox(purchase ? 'Deliver to' : 'Deliver to', deliver.filter(Boolean), margin + third + 6, third, top),
  ]
  box(margin + (third + 6) * 2, top, third, 14, SHADE)
  put('Details', margin + (third + 6) * 2 + 6, top - 3.5, { font: medium, sizeOf: fs - 0.4 })
  let at = top - 19
  for (const [label, value] of details) {
    put(label, margin + (third + 6) * 2 + 6, at, { color: MUTED })
    put(value, width - margin - 6, at, { align: 'right' })
    at -= fs + 3
  }
  heights.push(top - at)
  const tall = Math.max(...heights) + 4
  for (const index of [0, 1, 2]) page.drawRectangle({ x: margin + (third + 6) * index, y: top - tall, width: third, height: tall, borderColor: LINE, borderWidth: 0.6 })
  y = top - tall - 12

  /* The lines. */
  const unitOf = (id) => units.find((unit) => unit.id === id)?.code || ''
  const off = discounted ? [['Discount', 54, 'right']] : []
  const columns = account
    ? [['#', 18, 'right'], ['Ledger', 0, 'left'], ['HSN/SAC', 56, 'left'], ...off, ['GST', 38, 'right'], ['Amount', 82, 'right']]
    : [['#', 18, 'right'], ['Item', 0, 'left'], ['HSN/SAC', 52, 'left'], ['Qty', 54, 'right'], [order.price_with_tax ? 'Rate with GST' : 'Rate', 66, 'right'], ...off, ['GST', 34, 'right'], ['Taxable value', 78, 'right']]
  // Widths are for A4; smaller paper gets them in proportion, so the item keeps its room.
  const scale = Math.min(1, inner / (SIZES.A4[0] - 60))
  const gap = small ? 4 : 6
  const fixed = columns.reduce((sum, [, w]) => sum + w * scale, 0)
  const cells = columns.map(([label, w, align]) => ({ label, w: w ? w * scale : inner - fixed - gap * columns.length, align }))
  const lefts = cells.reduce((list, cell, index) => [...list, index ? list[index - 1] + cells[index - 1].w + gap : margin + 3], [])
  const head = () => {
    page.drawRectangle({ x: margin, y: y - 16, width: inner, height: 16, color: SHADE })
    cells.forEach((cell, index) => put(cell.label, cell.align === 'right' ? lefts[index] + cell.w : lefts[index], y - 4, { font: medium, sizeOf: fs - 0.4, align: cell.align }))
    y -= 20
  }
  const room = (needed) => { if (y - needed < margin + 24) { newPage(); head() } }
  head()
  for (const [index, line] of (order.lines || []).entries()) {
    const gst = line.gst_kind ? (line.gst_kind === 'taxable' ? rate(line.gst_rate) : line.gst_kind === 'na' ? '' : text(line.gst_kind).replace(/^./, (c) => c.toUpperCase())) : rate(Number(invoiceGstRate(line.taxable_amount, line.tax_amount)) >= 0 ? invoiceGstRate(line.taxable_amount, line.tax_amount) : '')
    const name = wrap(medium, fs, line.name || line.short_name || 'Line', cells[1].w)
    const about = line.description ? wrap(regular, fs - 1, line.description, cells[1].w) : []
    room((name.length + about.length) * (fs + 3) + 6)
    const discount = !discounted ? [] : [Number(line.discount_value) ? (line.discount_kind === 'percent' ? `${Number(line.discount_value)}%` : formatMoney(line.discount_value)) : '']
    const values = account
      ? [index + 1, null, line.hsn_code, ...discount, gst, formatMoney(line.taxable_amount)]
      : [index + 1, null, line.hsn_code, line.quantity === null || line.quantity === undefined ? '1' : `${Number(line.quantity)} ${unitOf(line.unit_id)}`, formatMoney(line.unit_price ?? line.taxable_amount), ...discount, gst, formatMoney(line.taxable_amount)]
    values.forEach((value, column) => { if (column !== 1) put(value, cells[column].align === 'right' ? lefts[column] + cells[column].w : lefts[column], y, { align: cells[column].align }) })
    let row = y
    for (const piece of name) { put(piece, lefts[1], row, { font: medium }); row -= fs + 3 }
    for (const piece of about) { put(piece, lefts[1], row, { sizeOf: fs - 1, color: MUTED }); row -= fs + 2 }
    y = row - 4
    rule(y + 2)
  }
  room(fs + 10)
  const quantity = (order.lines || []).reduce((sum, line) => sum + (Number(line.quantity) || (account ? 0 : 1)), 0)
  put('Total', lefts[1], y, { font: medium })
  if (!account) put(String(Math.round(quantity * 10000) / 10000), lefts[3] + cells[3].w, y, { font: medium, align: 'right' })
  put(formatMoney(order.gross ?? (worked.gross || order.sub_total)), width - margin - 3, y, { font: medium, align: 'right' })
  y -= fs + 12

  /* Totals on the right, words, bank and terms on the left. */
  const charges = (order.charges || []).filter((row) => row.kind === 'charge')
  const adjustments = (order.charges || []).filter((row) => row.kind === 'adjustment')
  const sums = [
    ...charges.map((row, index) => [row.name || 'Charge', chargeAmount(row, index)]),
    ['Taxable value', order.sub_total],
    ...(order.gst_type === 'Inter-State' ? [['IGST', order.igst_total]] : [['CGST', order.cgst_total], [order.gst_type === 'Union Territory' ? 'UTGST' : 'SGST', order.gst_type === 'Union Territory' ? order.utgst_total : order.sgst_total]]),
    ...(Number(order.cess_amount) ? [['Cess', order.cess_amount]] : []),
    ...adjustments.map((row, index) => [row.shown === false ? null : row.name || 'Add / less', adjustmentAmount(row, index)]).filter(([label]) => label),
    ...(Number(order.round_off) ? [['Round off', order.round_off]] : []),
  ].filter(([, value]) => value !== null && value !== undefined)
  // Old orders have no CGST/SGST split: their tax in one line.
  if (!order.layout) sums.splice(0, sums.length, ['Taxable value', order.sub_total], ['GST', order.tax_total])
  const half = inner / 2 - 6
  const right = margin + inner - half
  const bank = !purchase && (choices.banks || []).find((row) => row.id === order.bank_ledger_id)
  const left = [
    ['Amount in words', (numberToWords(Math.round(Number(order.total) || 0)) || 'Zero Rupees Only').replace(/\s+/g, ' ')],
    ...(bank ? [['Bank details', [bank.bank_name || bank.name, bank.account_holder && `A/c name: ${bank.account_holder}`, bank.account_number && `A/c no: ${bank.account_number}`, bank.ifsc && `IFSC: ${bank.ifsc}`, bank.bank_branch && `Branch: ${bank.bank_branch}`, bank.upi_id && `UPI: ${bank.upi_id}`].filter(Boolean).join('\n')]] : []),
  ]
  const leftLines = left.flatMap(([label, value]) => [[label, medium], ...wrap(regular, fs, value, half).map((piece) => [piece, regular]), ['', regular]])
  const need = Math.max(sums.length * (fs + 5) + fs + 14, leftLines.length * (fs + 3))
  if (y - need < margin + 24) newPage()
  const start = y
  for (const [label, value] of sums) {
    put(label, right, y, { color: MUTED })
    put(formatMoney(value), width - margin - 3, y, { align: 'right' })
    y -= fs + 5
  }
  rule(y + 2, right, width - margin)
  y -= 4
  put('Grand total', right, y, { font: medium, sizeOf: fs + 2 })
  put(`₹ ${formatMoney(order.total)}`, width - margin - 3, y, { font: medium, sizeOf: fs + 2, align: 'right' })
  if (invoice && paid !== null) {
    const due = Math.max(0, Math.round((Number(order.total) - Number(paid)) * 100) / 100)
    for (const [label, value] of [['Paid', paid], ['Due', due]]) {
      y -= fs + 6
      put(label, right, y, { color: MUTED })
      put(formatMoney(value), width - margin - 3, y, { align: 'right' })
    }
  }
  const afterSums = y - fs - 10
  y = start
  for (const [piece, font] of leftLines) { put(piece, margin, y, { font, color: font === medium ? INK : MUTED }); y -= fs + 3 }
  y = Math.min(y, afterSums) - 6

  /* GST by HSN/SAC and rate. */
  const summary = order.layout ? taxSummary([
    ...(order.lines || []).map((line) => ({ ...line, gst_rate: line.gst_kind === 'taxable' ? Number(line.gst_rate) : null })),
    ...charges.map((row, index) => (row.amount === null || row.amount === undefined
      ? { hsn_code: '', gst_rate: row.gst_rate === null ? null : Number(row.gst_rate), taxable_amount: worked.charges[index]?.amount ?? 0, ...worked.charges[index] }
      : { ...row, hsn_code: '', gst_rate: row.gst_rate === null ? null : Number(row.gst_rate), taxable_amount: Number(row.amount) })),
  ]).filter((row) => row.tax_amount) : []
  if (summary.length) {
    const split = order.gst_type === 'Inter-State' ? [['IGST', 'igst_amount']] : [['CGST', 'cgst_amount'], [order.gst_type === 'Union Territory' ? 'UTGST' : 'SGST', order.gst_type === 'Union Territory' ? 'utgst_amount' : 'sgst_amount']]
    const heads = [['HSN/SAC', 'left'], ['Taxable value', 'right'], ['Rate', 'right'], ...split.map(([label]) => [label, 'right']), ['Total tax', 'right']]
    const w = inner / heads.length
    const row = (values, font = regular) => {
      if (y - fs - 6 < margin + 24) newPage()
      values.forEach((value, index) => put(value, heads[index][1] === 'right' ? margin + w * (index + 1) - 4 : margin + w * index + 4, y, { font, align: heads[index][1] }))
      y -= fs + 5
    }
    if (y - (summary.length + 3) * (fs + 5) < margin + 24) newPage()
    page.drawRectangle({ x: margin, y: y - fs - 6, width: inner, height: fs + 8, color: SHADE })
    y -= 3
    row(heads.map(([label]) => label), medium)
    for (const group of summary) row([group.hsn_code || '-', formatMoney(group.taxable_amount), rate(group.gst_rate), ...split.map(([, key]) => formatMoney(group[key])), formatMoney(group.tax_amount)])
    rule(y + 3)
    row(['Total', formatMoney(summary.reduce((sum, group) => sum + group.taxable_amount, 0)), '', ...split.map(([, key]) => formatMoney(summary.reduce((sum, group) => sum + group[key], 0))), formatMoney(summary.reduce((sum, group) => sum + group.tax_amount, 0))], medium)
    y -= 6
  }

  /* Terms and the signature. */
  const terms = text(order.terms) ? wrap(regular, fs, order.terms, inner * 0.6) : []
  if (y - Math.max(terms.length * (fs + 3) + fs + 8, 60) < margin) newPage()
  const signedAt = y
  if (terms.length) {
    put('Terms and conditions', margin, y, { font: medium })
    y -= fs + 5
    for (const piece of terms) { put(piece, margin, y, { color: MUTED }); y -= fs + 3 }
  }
  put(`For ${text(company.company_name)}`, width - margin, signedAt, { font: medium, align: 'right' })
  put('Authorised signatory', width - margin, signedAt - 52, { color: MUTED, align: 'right' })

  pages.forEach((one, index) => {
    if (pages.length > 1) one.drawText(`Page ${index + 1} of ${pages.length}`, { x: width - margin - regular.widthOfTextAtSize(`Page ${index + 1} of ${pages.length}`, fs - 1), y: margin / 2, size: fs - 1, font: regular, color: MUTED })
  })
  return pdf.save()
}

/** The name a downloaded PDF gets. */
export const orderFileName = (kind, order, invoice = false) => `${invoice ? 'TI_' : ''}${(order.order_number || `${kind.one} ${order.id}`).replace(/[\\/:*?"<>|]+/g, '-')}.pdf`
