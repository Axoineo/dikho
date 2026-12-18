import { useMemo } from 'react'
import { CLIENT } from '../../lib/clientRecord'
import { formatPhone, formatRupees } from '../../lib/format'
import { lazyWithRetry } from '../../lib/lazyWithRetry'
import { REGISTRATIONS } from '../../lib/partyRecord'
import { listValues } from '../../lib/settings'
import { Cell, Field, SearchField } from '../../components/crm/CrmUi'
import FilterChips from '../parties/FilterChips'
import PartyPage from '../parties/PartyPage'
import { useCriteria, usePartyList } from '../parties/usePartyList'
import ClientDetails from './ClientDetails'
import { CLIENT_FILTERS, narrowClients, NO_CRITERIA, NOT_SET } from './clientFilters'

// Brings the spreadsheet reader with it, so it loads when someone imports.
const ClientImport = lazyWithRetry(() => import('./ClientImport.jsx'))

async function workbook(rows) {
  const [{ workbookOf }, { CLIENT_SHEET }] = await Promise.all([import('../../lib/partySheet.js'), import('../../lib/clientSheet.js')])
  return workbookOf(rows, CLIENT_SHEET)
}

const SHARE = {
  title: 'Corporate gifting link',
  description: 'Anyone with this link can send their details without signing in. Submissions arrive as leads for review.',
  path: '/CorporateGifting',
}

const COLUMNS = [
  { key: 'contact', head: 'Contact', width: '20%', cell: (client) => <Cell main={formatPhone(client.country_dialcode, client.contact)} sub={client.email} title={client.email || ''} /> },
  { key: 'city', head: 'Location', width: '13%', sort: 'city', cell: (client) => <Cell main={client.city} sub={client.state || client.country} /> },
  { key: 'gstin', head: 'GSTIN / PAN', width: '156px', sort: 'gstin', className: 'crm-hide-sm crm-hide-lg', cell: (client) => <Cell main={client.gstin} sub={client.pan_number} mono /> },
  {
    key: 'opening_balance', head: 'Opening balance', width: '128px', sort: 'opening_balance', className: 'crm-num crm-hide-sm',
    cell: (client) => <Cell main={client.opening_balance ? formatRupees(client.opening_balance) : ''} sub={client.opening_balance ? (client.opening_balance_type === 'credit' ? 'Credit' : 'Debit') : undefined} mono />,
  },
]

export default function ClientsPage() {
  const { typed, applied, setSearch, setFilters, set } = useCriteria(CLIENT, NO_CRITERIA)
  const showAll = () => set(NO_CRITERIA)
  const request = useMemo(() => ({
    columns: '*', exported: CLIENT.exported, narrow: (query, sort) => narrowClients(query, applied, sort),
  }), [applied])
  const list = usePartyList({ kind: CLIENT, request, workbook })

  const inUse = CLIENT_FILTERS.filter(({ key }) => typed.filters[key].trim())
  const choices = {
    registration: [...listValues('registration', REGISTRATIONS).map((value) => [value, value]), [NOT_SET, 'Not set']],
    status: [['1', 'Active'], ['0', 'Inactive']],
  }

  return (
    <PartyPage
      list={list}
      subtitle="Companies you sell to, with their contacts and tax details."
      share={SHARE}
      search={<SearchField value={typed.search} onChange={setSearch} placeholder="Search by company, contact, phone, email, GSTIN or PAN" label="Search clients" />}
      narrowed={Boolean(applied.search.trim()) || Object.values(applied.filters).some((value) => value.trim())}
      showAll={showAll}
      filterCount={inUse.length}
      chips={inUse.length > 0 && (
        <FilterChips onRemove={(key) => setFilters({ [key]: '' })} onClear={() => setFilters(NO_CRITERIA.filters)}
          chips={inUse.map(({ key, label }) => ({ key, label, value: choices[key]?.find(([value]) => value === typed.filters[key])?.[1] || typed.filters[key] }))} />
      )}
      filterBoxes={(
        <div className="filter-grid is-paired">
          {CLIENT_FILTERS.map(({ key, label }) => (
            <Field key={key} label={label} htmlFor={`client-filter-${key}`}>
              {choices[key] ? (
                <select id={`client-filter-${key}`} className="crm-select" value={typed.filters[key]} onChange={(event) => setFilters({ [key]: event.target.value })}>
                  <option value="">Any</option>
                  {choices[key].map(([value, text]) => <option key={value} value={value}>{text}</option>)}
                </select>
              ) : (
                <input id={`client-filter-${key}`} className="crm-input" value={typed.filters[key]} onChange={(event) => setFilters({ [key]: event.target.value })} autoComplete="off" />
              )}
            </Field>
          ))}
        </div>
      )}
      noMatch="Try part of the company name, a contact, an email address, a GSTIN or a PAN."
      empty="Add the companies you sell to. Sales orders pick their client from this list."
      columns={COLUMNS}
      rowNote={(client) => client.contact_person}
      Details={ClientDetails}
      Import={ClientImport}
    />
  )
}
