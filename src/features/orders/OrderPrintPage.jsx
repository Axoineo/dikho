import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { PageHeader, Segmented, Toast } from '../../components/crm/CrmUi'
import { useAccess } from '../../lib/access'
import { capital } from '../../lib/format'
import { COPIES, invoiceAsOrder, isInvoice } from '../../lib/invoiceRecord'
import { isQuote, quoteAsOrder } from '../../lib/quoteRecord'
import { fetchInvoice, fetchInvoiceChoices } from '../invoices/invoiceApi'
import { fetchQuote, fetchQuoteChoices } from '../quotes/quoteApi'
import { fetchUnits } from '../items/itemApi'
import { errorText } from '../parties/partyApi'
import { fetchOrder, fetchOrderChoices } from './orderApi'

const SIZES = [{ value: 'A4', label: 'A4' }, { value: 'A5', label: 'A5' }]

/** An order's, invoice's or quote's PDF: seen here, printed or downloaded. The PDF is made in this page. */
export default function OrderPrintPage({ kind }) {
  const { id } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const { can } = useAccess()
  const [size, setSize] = useState(() => { try { return localStorage.getItem('dikho-order-pdf-size') || 'A4' } catch { return 'A4' } })
  const [state, setState] = useState({ status: 'working', url: '', order: null, error: '' })
  const [attempt, setAttempt] = useState(0)
  const [notice, setNotice] = useState(location.state?.notice || '')
  const [copy, setCopy] = useState('original')
  const frame = useRef(null)
  const invoice = isInvoice(kind)
  const quote = isQuote(kind)

  useEffect(() => {
    let cancelled = false
    let url = ''
    setState((old) => ({ ...old, status: 'working', error: '' }))
    ;(async () => {
      const [row, choices, units, { buildOrderPdf }] = await Promise.all([
        invoice ? fetchInvoice(id) : quote ? fetchQuote(id) : fetchOrder(kind, id), invoice ? fetchInvoiceChoices() : quote ? fetchQuoteChoices() : fetchOrderChoices(kind),
        fetchUnits().catch(() => []), import('./orderPdf'),
      ])
      const order = invoice ? invoiceAsOrder(row) : quote ? quoteAsOrder(row) : row
      const bytes = await buildOrderPdf({
        kind, order, choices, units, size,
        ...(invoice && { invoice: true, copy: order.cancelled_at ? 'Cancelled' : COPIES.find((item) => item.value === copy).label, paid: Number(order.settled) }),
      })
      url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      if (cancelled) URL.revokeObjectURL(url)
      else setState({ status: 'done', url, order, error: '' })
    })().catch((problem) => {
      console.error(problem)
      if (!cancelled) setState({ status: 'failed', url: '', order: null, error: errorText(problem) })
    })
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url) }
  }, [kind, id, size, copy, invoice, quote, attempt])

  const { order } = state
  const name = order ? `${(order.order_number || `${kind.one} ${order.id}`).replace(/[\\/:*?"<>|]+/g, '-')}.pdf` : ''
  const download = () => {
    const link = document.createElement('a')
    link.href = state.url
    link.download = name
    document.body.appendChild(link)
    link.click()
    link.remove()
  }
  const chooseSize = (value) => { setSize(value); try { localStorage.setItem('dikho-order-pdf-size', value) } catch { /* for this visit only */ } }

  return (
    <div className="crm-page">
      <PageHeader title={order ? `${capital(kind.one)} ${order.order_number || ''}`.trim() : `${capital(kind.one)} PDF`} subtitle={order?.company}>
        {invoice && (
          <select className="crm-select crm-toolbar-select" aria-label="Copy" value={copy} onChange={(event) => setCopy(event.target.value)}>
            {COPIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        )}
        <Segmented label="Paper size" value={size} options={SIZES} onChange={chooseSize} />
        <button type="button" className="crm-btn crm-btn--secondary" disabled={state.status !== 'done'} onClick={() => frame.current?.contentWindow?.print()}><Icon name="printer" size={16} /> Print</button>
        <button type="button" className="crm-btn crm-btn--primary" disabled={state.status !== 'done'} onClick={download}><Icon name="download" size={16} /> Download</button>
      </PageHeader>
      <div className="crm-toolbar">
        <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => navigate(kind.path)}><Icon name="back" size={15} /> {kind.title}</button>
        {order && can(`${kind.module}.view`) && <Link className="crm-btn crm-btn--ghost crm-btn--sm" to={`${kind.path}/${order.id}`}><Icon name="edit" size={15} /> Open the {kind.one}</Link>}
      </div>
      {state.status === 'failed' && (
        <div className="crm-note crm-note--danger" role="alert">
          <Icon name="alert" size={17} />
          <div><strong>The PDF could not be made.</strong> {state.error} <button type="button" className="crm-btn crm-btn--ghost crm-btn--sm" onClick={() => setAttempt(attempt + 1)}>Try again</button></div>
        </div>
      )}
      <section className="crm-card" aria-busy={state.status === 'working'}>
        {state.url
          ? <iframe ref={frame} className="crm-pdf" src={state.url} title={`PDF of ${kind.one} ${order?.order_number || ''}`} />
          : state.status === 'working' && <div className="crm-pdf crm-pdf--wait" role="status">Making the PDF…</div>}
      </section>
      <p className="crm-hint">If the PDF does not show here, use Download.</p>
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
