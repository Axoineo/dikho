// A sales order's tax invoice, drawn from scratch in the order PDF's layout (orderPdf.js):
// the client's GSTIN and address, HSN/SAC, quantities with their units, the GST split and
// the invoice date when there is one. No printed template is used any more.
import { SALES } from '../../lib/orderRecord'
import { fetchUnits } from '../items/itemApi'
import { fetchOrder, fetchOrderChoices } from '../orders/orderApi'
import { buildOrderPdf, orderFileName } from '../orders/orderPdf'

/** Makes and downloads the tax invoice of `orderData` (a salesorder row; its id is enough). */
export async function generateTaxInvoice(_unused, orderData) {
  const [order, choices, units] = await Promise.all([fetchOrder(SALES, orderData.id), fetchOrderChoices(SALES), fetchUnits().catch(() => [])])
  const bytes = await buildOrderPdf({ kind: SALES, order, choices, units, invoice: true })
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = orderFileName(SALES, order, true)
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(url)
}
