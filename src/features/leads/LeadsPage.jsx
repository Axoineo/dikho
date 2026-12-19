import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { apiGet } from '../../lib/api'
import { formatCount, formatDisplayDate } from '../../lib/format'
import { preferredPageSize } from '../../lib/settings'
import { leadSearchFilter } from './leadSearch'
import { Icon } from '../../components/Icon'
import {
  ActionTray, ListLoadError, RecordList, PageHeader, SearchField, ResultCount, Pagination, StatusPill, Cell, RowTitle, RowChevron, SkeletonRows, EmptyState,
  Metrics, MetricTile, DetailsPanel, Section, KeyValues,
} from '../../components/crm/CrmUi'

// The manual follow-up message staff send from this page's WhatsApp button —
// separate from the automatic "client_conformation_" confirmation template
// fired on submit (src/api/routes/public/index.js). This one opens a plain
// wa.me chat, so it is free-form text rather than an approved template, and
// only works inside Meta's 24-hour customer-service window like any other
// non-template WhatsApp message.
const FOLLOWUP_MESSAGE = "Hi! I'm reaching out from Dikho. We noticed you were exploring our catalogue, did you find what you were looking for? Let us know if you'd like a quick call from one of our representatives to assist you further."

const PAGE_SIZES = [25, 50, 75, 100]

// Every lead currently comes from the corporate-gifting form (the only
// source that writes to cg_leads), shown as a badge rather than hardcoded
// into the page copy: Leads is meant to grow into a module covering other
// intake forms later (e.g. outdoor advertising enquiries), each presumably
// its own Supabase table read the same way, all landing in this one list.
const LEAD_SOURCE = 'Corporate gifting'

// Same digits-only join key the Worker builds when it sends
// (notifyCgLead in src/api/routes/public/index.js) — country_code + mobile,
// non-digits stripped. The two databases share no id, so phone is the only
// thing to join on.
function leadPhoneKey(lead) {
  return `${lead.country_code ?? ''}${lead.mobile ?? ''}`.replace(/\D/g, '')
}

/* Row actions: small icon links beside the number and the address. */
function RowAction({ kind, href, label, external }) {
  return (
    <a
      className="crm-act"
      href={href}
      title={label}
      aria-label={label}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      onClick={(event) => event.stopPropagation()}
    >
      <Icon name={kind} size={14} />
    </a>
  )
}

const STATUS_LABEL = { sent: 'Sent', delivered: 'Delivered', read: 'Read', failed: 'Failed' }
const STATUS_TONE = { sent: 'pending', delivered: 'active', read: 'active', failed: 'danger' }

function WhatsAppStatusPill({ entry }) {
  if (!entry) return <StatusPill tone="neutral">Not sent</StatusPill>
  const title = entry.status === 'failed' ? (entry.error_message || 'Send failed') : undefined
  return (
    <span title={title}>
      <StatusPill tone={STATUS_TONE[entry.status] || 'neutral'}>{STATUS_LABEL[entry.status] || entry.status}</StatusPill>
    </span>
  )
}

const COLUMNS = 6

function leadPhone(lead) {
  return lead.mobile ? `${lead.country_code || ''} ${lead.mobile}`.trim() : null
}

/* Everything known about one lead, with the ways to reach them. A phone's table
   shows only the company and the WhatsApp state, so without this panel a lead's
   number, email and city could not be seen there at all. */
function LeadDetails({ lead, statusEntry, onClose }) {
  const phone = leadPhone(lead)
  const failure = statusEntry?.status === 'failed' ? statusEntry.error_message : null
  return (
    <DetailsPanel
      label="Lead details"
      title={lead.company_name || lead.name || 'Lead'}
      meta={<WhatsAppStatusPill entry={statusEntry} />}
      monogram={lead.company_name || lead.name}
      onClose={onClose}
    >
      {(phone || lead.email) && (
        <Section title="Contact">
          <ActionTray label="Contact lead">
            {phone && (
              <>
                <a className="crm-btn crm-btn--secondary" href={`tel:${phone.replace(/\s/g, '')}`}><Icon name="phone" size={16} /> Call</a>
                <a className="crm-btn crm-btn--secondary" href={`https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(FOLLOWUP_MESSAGE)}`} target="_blank" rel="noopener noreferrer"><Icon name="whatsapp" size={16} /> WhatsApp</a>
              </>
            )}
            {lead.email && <a className="crm-btn crm-btn--secondary" href={`mailto:${lead.email}`}><Icon name="mail" size={16} /> Email</a>}
          </ActionTray>
        </Section>
      )}
      <Section title="Details">
        <KeyValues
          items={[
            { label: 'Name', value: lead.name },
            { label: 'Company', value: lead.company_name },
            { label: 'Mobile', value: phone, mono: true },
            { label: 'Email', value: lead.email, wide: true },
            { label: 'City', value: lead.city },
            { label: 'Source', value: LEAD_SOURCE },
            { label: 'Submitted', value: lead.created_at ? formatDisplayDate(lead.created_at) : null },
          ]}
        />
      </Section>
      {failure && (
        <Section title="WhatsApp confirmation">
          <p className="crm-section-note">{failure}</p>
        </Section>
      )}
    </DetailsPanel>
  )
}

export default function LeadsPage() {
  const [leads, setLeads] = useState([])
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(() => preferredPageSize(PAGE_SIZES))
  const [totalCount, setTotalCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [selectedLead, setSelectedLead] = useState(null)

  // WhatsApp confirmation status, keyed by the same digits-only phone the
  // Worker sent to. Fetched once (not per page/search) — it's a small, D1-
  // backed lookup (routes/cgLeads/index.js) independent of Supabase paging,
  // and also feeds the summary tiles above the table.
  const [statusByPhone, setStatusByPhone] = useState(new Map())

  useEffect(() => {
    let cancelled = false
    apiGet('/cg-leads/whatsapp-status')
      .then(({ statuses }) => {
        if (cancelled) return
        const map = new Map()
        // Server returns most-recent-first; keep only the first (latest) row
        // per phone, so a lead that resubmitted weeks apart shows its
        // CURRENT status, not a stale earlier attempt.
        for (const row of statuses || []) {
          if (!map.has(row.phone)) map.set(row.phone, row)
        }
        setStatusByPhone(map)
      })
      .catch((err) => {
        // Non-fatal: the lead list itself is unaffected, every status pill
        // and the summary tiles just fall back to zero/"Not sent" until this
        // loads or is retried.
        console.error('Failed to load WhatsApp status', err)
      })
    return () => { cancelled = true }
  }, [])

  const statusCounts = useMemo(() => {
    const counts = { sent: 0, delivered: 0, read: 0, failed: 0 }
    for (const entry of statusByPhone.values()) {
      if (counts[entry.status] !== undefined) counts[entry.status] += 1
    }
    return counts
  }, [statusByPhone])

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(searchInput.trim())
      setPage(1)
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    let cancelled = false

    async function loadLeads() {
      setLoading(true)
      setError('')

      const from = (page - 1) * pageSize
      const to = from + pageSize - 1

      let request = supabase
        .from('cg_leads')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to)

      const filter = query ? leadSearchFilter(query) : null
      if (filter) request = request.or(filter)

      const { data, count, error: fetchError } = await request

      if (cancelled) return

      if (fetchError) {
        console.error(fetchError)
        setLeads([])
        setTotalCount(0)
        setError(fetchError.message)
      } else {
        setLeads(data || [])
        setTotalCount(count || 0)
      }
      setLoading(false)
    }

    loadLeads()
    return () => { cancelled = true }
  }, [page, pageSize, query, attempt])

  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const pageStart = totalCount === 0 ? 0 : (page - 1) * pageSize + 1
  const pageEnd = Math.min(page * pageSize, totalCount)

  function changePage(next) {
    setPage(Math.max(1, Math.min(next, totalPages)))
  }

  return (
    <div className="crm-page">
      <PageHeader title="Leads" subtitle="Enquiries from all intake forms." />

      <p className="crm-metrics-note">WhatsApp confirmations, counted once per number per week</p>
      <Metrics label="WhatsApp confirmations">
        <MetricTile label="Sent" value={formatCount(statusCounts.sent)} />
        <MetricTile label="Delivered" value={formatCount(statusCounts.delivered)} />
        <MetricTile label="Read" value={formatCount(statusCounts.read)} />
        <MetricTile label="Failed" value={formatCount(statusCounts.failed)} tone={statusCounts.failed ? 'danger' : undefined} />
      </Metrics>

      <RecordList tools={
        <>
          <div className="crm-toolbar">
            <SearchField
              value={searchInput}
              onChange={setSearchInput}
              placeholder="Search company, name, email, city or mobile"
              label="Search leads"
            />
            {!loading && !error && <ResultCount shown={totalCount} total={totalCount} noun="lead" filtered={Boolean(query)} />}
          </div>

          {error && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>Could not load leads.</strong> {error}</div>
            </div>
          )}
        </>
      }>
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                <th style={{ width: '28%' }}>Lead</th>
                <th className="crm-hide-sm" style={{ width: '32%' }}>Contact</th>
                <th className="crm-hide-sm" style={{ width: '14%' }}>City</th>
                <th style={{ width: '120px' }}>WhatsApp</th>
                <th className="crm-hide-sm" style={{ width: '120px' }}>Submitted</th>
                <th className="crm-col-tight" style={{ width: '36px' }} aria-label="Open" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <SkeletonRows rows={8} columns={COLUMNS} />
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS} className="crm-empty-cell">
                    {error ? (
                      <ListLoadError onRetry={() => setAttempt(value => value + 1)} />
                    ) : query ? (
                      <EmptyState title="No leads match your search">Try a different company, name, email or city.</EmptyState>
                    ) : (
                      <EmptyState icon="leads" title="No leads yet">Leads arrive here when someone fills in an intake form, such as the corporate gifting page.</EmptyState>
                    )}
                  </td>
                </tr>
              ) : (
                leads.map((lead) => {
                  const phone = leadPhone(lead)
                  const statusEntry = statusByPhone.get(leadPhoneKey(lead))
                  return (
                    <tr
                      key={lead.id}
                      className={`crm-row${selectedLead?.id === lead.id ? ' is-selected' : ''}`}
                      onClick={() => setSelectedLead(lead)}
                    >
                      <td>
                        <RowTitle name={lead.company_name || lead.name} sub={[lead.company_name ? lead.name : null, LEAD_SOURCE].filter(Boolean).join(' · ')} onOpen={() => setSelectedLead(lead)} />
                      </td>
                      <td className="crm-hide-sm">
                        <div className="crm-cell">
                          {phone ? (
                            <div className="crm-acts crm-cell-main">
                              <span className="crm-mono" title={phone}>{phone}</span>
                              <RowAction kind="phone" href={`tel:${phone.replace(/\s/g, '')}`} label={`Call ${phone}`} />
                              <RowAction kind="whatsapp" href={`https://wa.me/${phone.replace(/\D/g, '')}?text=${encodeURIComponent(FOLLOWUP_MESSAGE)}`} label={`WhatsApp ${phone}`} external />
                            </div>
                          ) : <span className="crm-cell-main crm-empty-value">—</span>}
                          {lead.email ? (
                            <div className="crm-acts crm-cell-sub">
                              <span title={lead.email}>{lead.email}</span>
                              <RowAction kind="mail" href={`mailto:${lead.email}`} label={`Email ${lead.email}`} />
                            </div>
                          ) : <span className="crm-cell-sub">—</span>}
                        </div>
                      </td>
                      <td className="crm-hide-sm"><Cell main={lead.city} /></td>
                      <td><WhatsAppStatusPill entry={statusEntry} /></td>
                      <td className="crm-hide-sm"><Cell main={lead.created_at ? formatDisplayDate(lead.created_at) : null} /></td>
                      <td className="crm-col-tight"><RowChevron /></td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {!error && (
          <Pagination
            page={page}
            totalPages={totalPages}
            start={pageStart}
            end={pageEnd}
            total={totalCount}
            pageSize={pageSize}
            pageSizes={PAGE_SIZES}
            onPage={changePage}
            onPageSize={(size) => { setPageSize(size); setPage(1) }}
          />
        )}
      </RecordList>

      {selectedLead && (
        <LeadDetails
          lead={selectedLead}
          statusEntry={statusByPhone.get(leadPhoneKey(selectedLead))}
          onClose={() => setSelectedLead(null)}
        />
      )}
    </div>
  )
}
