import { useNavigate } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { CLIENT } from '../../lib/clientRecord'
import PartyDetails from '../parties/PartyDetails'

export default function ClientDetails({ row, ...actions }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const newOrder = can('sales_orders.create') && {
    label: 'New order',
    onClick: () => navigate('/sales-orders/new', { state: { newOrderFor: { id: row.id, company: row.company_name, contact: row.contact_person } } }),
  }
  return (
    <PartyDetails kind={CLIENT} row={row} {...actions} newOrder={newOrder}
      contact={(client) => [{ label: 'Designation', value: client.designation }]} />
  )
}
