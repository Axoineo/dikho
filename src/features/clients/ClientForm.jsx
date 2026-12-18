import { useEffect, useState } from 'react'
import { CLIENT } from '../../lib/clientRecord'
import { formatCount } from '../../lib/format'
import { Field } from '../../components/crm/CrmUi'
import { NameCard, OpeningCard, OtherCard, PartyCard, TaxCard } from '../parties/PartyForm'
import PartyFormPage from '../parties/PartyFormPage'
import { countOrdersOf } from './clientApi'

function ClientCards({ party }) {
  const { isEdit, before, renamed, input, label } = party

  const [orders, setOrders] = useState(0)
  useEffect(() => {
    if (!isEdit || !renamed) return undefined
    let stale = false
    countOrdersOf(before.company_name).then((count) => { if (!stale) setOrders(count) })
    return () => { stale = true }
  }, [isEdit, renamed, before.company_name])
  const nameNote = renamed && orders > 0 ? `${formatCount(orders)} sales ${orders === 1 ? 'order keeps' : 'orders keep'} the old name.` : ''

  return (
    <>
      <NameCard party={party} nameNote={nameNote} />
      <PartyCard party={party} contact={<Field {...label('designation', 'Designation')}><input {...input('designation')} maxLength={100} /></Field>} />
      <TaxCard party={party} />
      <OtherCard party={party} creditWords="Credit period" />
      <OpeningCard party={party} />
    </>
  )
}

export default function ClientForm() {
  return <PartyFormPage kind={CLIENT} Cards={ClientCards} />
}
