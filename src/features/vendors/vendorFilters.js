// What narrows and orders the vendor list, for the page and for its export.
import { containsAny } from '../../lib/postgrestSearch.js'

const PLACE = ['country', 'state', 'city']
export const NOT_SET = 'none'
export const NO_CRITERIA = {
  search: '',
  filters: { media_id: '', sub_media_id: '', country: '', state: '', city: '', registration: '', status: '' },
}
const SEARCHED = ['company_name', 'alias', 'contact_person', 'email', 'gstin', 'pan_number']

/**
 * The columns to read. With a place to look for, only vendors that have one address
 * there: `place` is that address, and vendor_addresses still holds all of them.
 */
export function vendorColumns(columns, filters) {
  return PLACE.some((key) => filters[key]) ? `${columns}, place:vendor_addresses!inner(id)` : columns
}

/** Adds { search, filters } and `sort` ({ column, ascending }, or null for newest first) to a request. */
export function narrowVendors(request, { search, filters }, sort) {
  const text = search.trim()
  if (text) {
    const digits = /^[+\d\s()-]+$/.test(text) ? text.replace(/\D/g, '') : ''
    // With its country code a number is longer than what is saved.
    request = request.or(containsAny(SEARCHED, text) + (digits.length >= 4 ? `,${containsAny(['contact', 'alternate_contact'], digits.slice(-10))}` : ''))
  }
  for (const key of ['media_id', 'sub_media_id']) if (filters[key]) request = request.eq(key, Number(filters[key]))
  for (const key of PLACE) if (filters[key]) request = request.eq(`place.${key}`, filters[key])
  if (filters.registration) request = filters.registration === NOT_SET ? request.is('registration', null) : request.eq('registration', filters.registration)
  if (filters.status) request = filters.status === '1' ? request.eq('status', 1) : request.or('status.is.null,status.neq.1')
  if (sort) request = request.order(sort.column, { ascending: sort.ascending, nullsFirst: false })
  return request.order('id', { ascending: false })
}

export function primaryAddress(vendor) {
  const addresses = Array.isArray(vendor?.vendor_addresses) ? vendor.vendor_addresses : []
  return addresses.find((item) => item.is_default) || addresses[0] || null
}

/* ============================================================
   SLASH-COMMAND SEARCH
   ------------------------------------------------------------
   Typing "/" turns the search bar into a chained filter. Segments map
   positionally onto state → country → media → sub media, so
   "/gujarat/india/hoarding/banner" is the same query as picking those four
   values from the dropdowns. Segments may be partial ("/guj"), the chain may
   stop early ("/gujarat/india"), and every step only offers values that can
   still co-exist with the steps before it.
   ============================================================ */

export const SLASH_CHAIN = [
  { key: 'state', field: 'state', dimension: 'State' },
  { key: 'country', field: 'country', dimension: 'Country' },
  { key: 'media', field: 'media_id', dimension: 'Media' },
  { key: 'sub_media', field: 'sub_media_id', dimension: 'Sub media' },
]

export const SLASH_PATH_HINT = `/${SLASH_CHAIN.map((step) => step.dimension.toLowerCase().replace(' ', '')).join('/')}`

// Fold case, spacing and punctuation so "New Delhi", "new-delhi" and
// "newdelhi" all resolve to the same option.
export function normalizeToken(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function isSlashSearch(input) {
  return typeof input === 'string' && input.trimStart().startsWith('/')
}

export function uniqueOptions(values) {
  return [...new Set(values.filter(Boolean))]
    .sort((a, b) => a.localeCompare(b))
    .map((value) => ({ value, label: value }))
}

// The candidates for one link in the chain, narrowed by the links already
// resolved ahead of it.
export function slashOptions(key, catalog, resolved) {
  if (key === 'state') return uniqueOptions(catalog.facets.map((row) => row.state))
  if (key === 'country') {
    return uniqueOptions(catalog.facets
      .filter((row) => !resolved.state || row.state === resolved.state)
      .map((row) => row.country))
  }
  if (key === 'media') return catalog.media.map((item) => ({ value: item.id, label: item.name }))
  return catalog.subMedia
    .filter((item) => !resolved.media_id || String(item.media_id) === String(resolved.media_id))
    .map((item) => ({ value: item.id, label: item.name }))
}

// Exact match wins, then prefix, then substring — so "/guj" lands on Gujarat
// but "/gujarat" is never dragged onto some unrelated longer name.
export function matchSlashOption(raw, options) {
  const needle = normalizeToken(raw)
  if (!needle) return null
  return options.find((option) => normalizeToken(option.label) === needle)
    || options.find((option) => normalizeToken(option.label).startsWith(needle))
    || options.find((option) => normalizeToken(option.label).includes(needle))
    || null
}

// Returns null for ordinary free-text searches. Otherwise: the filters the
// chain resolves to, one token per segment (for the chips and the suggestion
// list) and the first segment that matched nothing.
export function resolveSlashSearch(input, catalog) {
  if (!isSlashSearch(input)) return null

  const written = input.trimStart().slice(1).split('/').map((part) => part.trim())
  const segments = written.slice(0, SLASH_CHAIN.length)
  const resolved = {}
  const tokens = []
  let unmatched = null

  segments.forEach((raw, index) => {
    const step = SLASH_CHAIN[index]
    // Computed before `resolved` is extended, so a step never narrows itself.
    const options = slashOptions(step.key, catalog, resolved)
    const match = raw ? matchSlashOption(raw, options) : null

    if (match) resolved[step.field] = String(match.value)
    else if (raw && !unmatched) unmatched = { ...step, raw }

    tokens.push({
      ...step,
      raw,
      options,
      match: match && { value: match.value, label: match.label },
      status: !raw ? 'pending' : match ? 'matched' : 'unmatched',
    })
  })

  return {
    filters: resolved,
    tokens,
    unmatched,
    overflow: written.length > SLASH_CHAIN.length,
    activeIndex: tokens.length - 1,
  }
}

// Rebuilds the raw input after a suggestion is picked, normalising every
// already-resolved segment to its canonical label.
export function buildSlashInput(slash, index, label) {
  const parts = slash.tokens.map((token, position) => (
    position === index ? label : (token.match?.label || token.raw)
  ))
  return `/${parts.join('/')}${index < SLASH_CHAIN.length - 1 ? '/' : ''}`
}
