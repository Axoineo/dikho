import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../../components/Icon'
import { PageHeader } from '../../components/crm/CrmUi'
import { useAccess } from '../../lib/access'
import { supabase } from '../../lib/supabase'
import { errorText } from '../parties/partyApi'

// The tax invoice of a sales order (/sales-orders/:id/invoice). Tax invoices are numbered
// documents of their own now (docs/decisions/0017): this opens the PDF of the latest one
// made for the order, or a new invoice filled in from it. Old links and the order list
// come here.
export default function SalesOrderInvoicePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { can } = useAccess()
  const mayCreate = can('invoices.create')
  const [problem, setProblem] = useState('')

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      if (!/^\d{1,18}$/.test(id || '')) throw new Error('This link does not name a sales order.')
      const { data, error } = await supabase.from('sales_invoices').select('id').eq('sales_order_id', Number(id)).is('cancelled_at', null).order('id', { ascending: false }).limit(1)
      if (error) throw error
      if (cancelled) return
      if (data.length) navigate(`/invoices/${data[0].id}/print`, { replace: true })
      else if (mayCreate) navigate('/invoices/new', { replace: true, state: { fromOrder: Number(id) } })
      else setProblem('No invoice has been made for this order yet, and you may not add one.')
    })().catch((found) => { console.error(found); if (!cancelled) setProblem(errorText(found)) })
    return () => { cancelled = true }
  }, [id, mayCreate, navigate])

  return (
    <div className="crm-page">
      <PageHeader title="Tax invoice" subtitle="Sales order" />
      <section className="crm-card" style={{ padding: 20, display: 'grid', gap: 16, maxWidth: 560 }}>
        {problem ? (
          <div className="crm-note crm-note--danger" role="alert">
            <Icon name="alert" size={17} />
            <div><strong>Could not open the tax invoice.</strong> {problem}</div>
          </div>
        ) : <p className="crm-section-note" role="status">Looking for the invoice of this order…</p>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <Link to="/sales-orders" className="crm-btn crm-btn--secondary">Back to sales orders</Link>
        </div>
      </section>
    </div>
  )
}
