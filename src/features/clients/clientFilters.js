// What narrows and orders the client list, for the page and for its export.
import { containsAny, escapeLike } from '../../lib/postgrestSearch'

export const CLIENT_FILTERS = [
  { key: 'company_name', label: 'Company' },
  { key: 'contact_person', label: 'Contact person' },
  { key: 'email', label: 'Email' },
  { key: 'gstin', label: 'GSTIN' },
  { key: 'pan_number', label: 'PAN' },
  { key: 'city', label: 'City' },
  { key: 'state', label: 'State' },
  { key: 'registration', label: 'GST registration' },
  { key: 'status', label: 'Status' },
]
export const NO_CRITERIA = { search: '', filters: Object.fromEntries(CLIENT_FILTERS.map(({ key }) => [key, ''])) }
export const NOT_SET = 'none'

const SEARCHED = ['company_name', 'contact_person', 'email', 'gstin', 'pan_number']

/** Adds { search, filters } and `sort` ({ column, ascending }, or null for newest first) to a request. */
export function narrowClients(request, { search, filters }, sort) {
  const text = search.trim()
  if (text) {
    // The phone is a number in the database, so only a whole one can be found.
    const digits = /^[+\d\s()-]+$/.test(text) ? text.replace(/\D/g, '') : ''
    request = request.or(containsAny(SEARCHED, text) + (digits.length >= 7 ? `,contact.eq.${digits.slice(-10)}` : ''))
  }
  for (const [key, value] of Object.entries(filters)) {
    const wanted = value.trim()
    if (!wanted) continue
    if (key === 'status') request = wanted === '1' ? request.eq('status', 1) : request.or('status.is.null,status.neq.1')
    else if (key === 'registration') request = wanted === NOT_SET ? request.is(key, null) : request.eq(key, wanted)
    else request = request.ilike(key, `%${escapeLike(wanted)}%`)
  }
  if (sort) request = request.order(sort.column, { ascending: sort.ascending, nullsFirst: false })
  return request.order('id', { ascending: false })
}
