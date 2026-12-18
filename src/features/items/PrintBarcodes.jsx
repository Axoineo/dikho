import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { canBarcode } from '../../lib/barcode'
import { formatCount, formatRupees } from '../../lib/format'
import { Field, FormModal, FormSection } from '../../components/crm/CrmUi'
import Barcode from './Barcode'

const MAX_COPIES = 100
const MAX_LABELS = 2000

/** Labels with name, barcode, SKU and price for `rows`, through the browser's print window. */
export default function PrintBarcodes({ rows, onClose }) {
  const able = rows.filter((row) => row.sku && canBarcode(row.sku))
  const without = rows.length - able.length
  const [copies, setCopies] = useState('1')
  const [printing, setPrinting] = useState(false)
  const count = /^\d{1,3}$/.test(copies) ? Number(copies) : 0
  const wrong = count < 1 || count > MAX_COPIES ? `Enter a number from 1 to ${MAX_COPIES}.`
    : count * able.length > MAX_LABELS ? `That is more than ${formatCount(MAX_LABELS)} labels. Print fewer at a time.` : ''

  // The labels are on the page only while the print window is open; print.css shows
  // nothing else then.
  useEffect(() => {
    if (!printing) return undefined
    const done = () => setPrinting(false)
    window.addEventListener('afterprint', done)
    document.documentElement.classList.add('is-printing-labels')
    window.print()
    return () => {
      window.removeEventListener('afterprint', done)
      document.documentElement.classList.remove('is-printing-labels')
    }
  }, [printing])

  return (
    <>
      <FormModal title="Print barcodes" onClose={onClose} onSubmit={(event) => { event.preventDefault(); if (able.length && !wrong) setPrinting(true) }}
        submitDisabled={!able.length || Boolean(wrong)} submitLabel={able.length && !wrong ? `Print ${formatCount(able.length * count)} ${able.length * count === 1 ? 'label' : 'labels'}` : 'Print'}>
        <FormSection>
          {able.length > 0 && (
            <div className="crm-grid">
              <Field label="Labels of each item" htmlFor="barcode-copies" hint={wrong} hintTone="error">
                <input id="barcode-copies" className="crm-input" inputMode="numeric" value={copies} maxLength={3} aria-invalid={Boolean(wrong)} onChange={(event) => setCopies(event.target.value.trim())} />
              </Field>
            </div>
          )}
          {without > 0 && (
            <p className="crm-section-note">
              {able.length === 0 ? 'None of these items has a SKU that can be a barcode.' : `${formatCount(without)} ${without === 1 ? 'item has' : 'items have'} no SKU that can be a barcode, so ${without === 1 ? 'it is' : 'they are'} left out.`} Add a SKU of plain letters and digits in the item.
            </p>
          )}
          {able.length > 0 && <div className="crm-labels is-sample"><Label row={able[0]} /></div>}
        </FormSection>
      </FormModal>
      {printing && createPortal(
        <div className="crm-labels crm-print-labels">
          {able.flatMap((row) => Array.from({ length: count }, (_, index) => <Label key={`${row.id}-${index}`} row={row} />))}
        </div>, document.body)}
    </>
  )
}

function Label({ row }) {
  const price = row.mrp ?? row.salePrice
  return (
    <div className="crm-label">
      <div className="crm-label-name">{row.name}</div>
      <Barcode text={row.sku} />
      <div className="crm-label-foot"><span>{row.sku}</span>{price !== null && <span>{row.mrp !== null ? 'MRP ' : ''}{formatRupees(price)}</span>}</div>
    </div>
  )
}
