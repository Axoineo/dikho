import { useCallback, useMemo } from 'react'
import { formatPhone, formatRupees } from '../../lib/format'
import { lazyWithRetry } from '../../lib/lazyWithRetry'
import { REGISTRATIONS } from '../../lib/partyRecord'
import { listValues } from '../../lib/settings'
import { VENDOR } from '../../lib/vendorRecord'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { Cell, ContactCell } from '../../components/crm/CrmUi'
import FilterChips from '../parties/FilterChips'
import PartyPage from '../parties/PartyPage'
import { useCriteria, usePartyList } from '../parties/usePartyList'
import { useVendorCatalog } from './useVendorCatalog'
import VendorDetails from './VendorDetails'
import { narrowVendors, NO_CRITERIA, NOT_SET, primaryAddress, resolveSlashSearch, uniqueOptions, vendorColumns } from './vendorFilters'
import VendorSearch from './VendorSearch'

// Brings the spreadsheet reader with it, so it loads when someone imports.
const VendorImport = lazyWithRetry(() => import('./VendorImport.jsx'))

const SHARE = {
  title: 'Vendor registration link',
  description: 'Anyone with this link can register as a vendor without signing in. New registrations arrive as Inactive for your review.',
  path: '/vendor/register',
}
const LABELS = { media_id: 'Media', sub_media_id: 'Sub media', country: 'Country', state: 'State', city: 'City', registration: 'GST registration', status: 'Status' }
// What a "/" search decides; the other filters stay in their boxes.
const OF_SLASH = ['media_id', 'sub_media_id', 'country', 'state', 'city']
// Another media has other sub media, and another country other states.
const BELOW = { media_id: ['sub_media_id'], country: ['state', 'city'], state: ['city'] }

const named = (rows) => rows.map((row) => ({ value: String(row.id), label: row.name }))

export default function VendorsPage() {
  const catalog = useVendorCatalog({ withPlaces: true })
  const { media, subMedia, facets, ready, reload } = catalog
  const { typed, applied, setSearch, setFilters, set } = useCriteria(VENDOR, NO_CRITERIA)
  const { filters } = typed
  const typedSlash = useMemo(() => resolveSlashSearch(typed.search, catalog), [typed.search, catalog])
  const slash = useMemo(() => resolveSlashSearch(applied.search, catalog), [applied.search, catalog])

  // Without the names a "/" search would find nothing, or everything.
  const waiting = Boolean(slash) && !ready
  const said = JSON.stringify(slash && [slash.filters, slash.unmatched])
  const request = useMemo(() => {
    if (waiting) return null
    if (slash?.unmatched) return { nothing: true }
    const criteria = slash
      ? { search: '', filters: { ...applied.filters, ...Object.fromEntries(OF_SLASH.map((key) => [key, ''])), ...slash.filters } } : applied
    return {
      columns: vendorColumns('*, vendor_addresses(*)', criteria.filters),
      exported: vendorColumns(VENDOR.exported, criteria.filters),
      narrow: (query, sort) => narrowVendors(query, criteria, sort),
    }
    // `said` for `slash`: new places alone are no reason to ask for the list again.
  }, [applied, waiting, said]) // eslint-disable-line react-hooks/exhaustive-deps

  const workbook = useCallback(async (rows) => {
    const [{ workbookOf }, { VENDOR_SHEET }] = await Promise.all([import('../../lib/partySheet.js'), import('../../lib/vendorSheet.js')])
    if (catalog.error) throw new Error('The names of the media could not be loaded. Reload the page and try again.')
    return workbookOf(rows, VENDOR_SHEET, { media, subMedia })
  }, [catalog.error, media, subMedia])
  const list = usePartyList({ kind: VENDOR, request, workbook, onChanged: reload })

  const nameOf = (rows, id) => rows.find((row) => String(row.id) === String(id))?.name
  const inPlace = (...keys) => facets.filter((row) => keys.every((key) => !filters[key] || row[key] === filters[key]))
  const choices = {
    media_id: named(media),
    sub_media_id: named(subMedia.filter((row) => !filters.media_id || String(row.media_id) === filters.media_id)),
    country: uniqueOptions(facets.map((row) => row.country)),
    state: uniqueOptions(inPlace('country').map((row) => row.state)),
    city: uniqueOptions(inPlace('country', 'state').map((row) => row.city)),
    registration: [...listValues('registration', REGISTRATIONS).map((value) => ({ value, label: value })), { value: NOT_SET, label: 'Not set' }],
    status: [{ value: '1', label: 'Active' }, { value: '0', label: 'Inactive' }],
  }
  const inUse = Object.keys(LABELS).filter((key) => filters[key] && !(typedSlash && OF_SLASH.includes(key)))
  const put = (key, value) => setFilters({ [key]: value, ...Object.fromEntries((BELOW[key] || []).map((below) => [below, ''])) })
  const showAll = () => set(NO_CRITERIA)
  // Back to that step of the chain, to type it again.
  const editStep = (index) => {
    setSearch(`/${typedSlash.tokens.slice(0, index + 1).map((token) => token.match?.label || token.raw).join('/')}`)
    document.querySelector('[aria-controls="vendor-slash-suggestions"]')?.focus()
  }

  const columns = useMemo(() => [
    { key: 'media', head: 'Media', width: '11%', cell: (vendor) => <Cell main={nameOf(media, vendor.media_id)} sub={nameOf(subMedia, vendor.sub_media_id)} /> },
    {
      key: 'city', head: 'Location', width: '12%',
      cell: (vendor) => { const at = primaryAddress(vendor); return <Cell main={at?.city} sub={at?.state || at?.country} title={[at?.state, at?.country].filter(Boolean).join(', ')} /> },
    },
    { key: 'contact', head: 'Contact', width: '16%', cell: (vendor) => <ContactCell phone={formatPhone(vendor.country_dialcode, vendor.contact)} email={vendor.email} /> },
    { key: 'gstin', head: 'GSTIN / PAN', width: '156px', sort: 'gstin', className: 'crm-hide-sm crm-hide-lg', cell: (vendor) => <Cell main={vendor.gstin} sub={vendor.pan_number} mono /> },
    {
      key: 'opening_balance', head: 'Opening balance', width: '128px', sort: 'opening_balance', className: 'crm-num crm-hide-sm',
      cell: (vendor) => {
        const { opening_balance: amount, opening_balance_type: side } = VENDOR.read(vendor)
        return <Cell main={amount ? formatRupees(amount) : ''} sub={amount ? (side === 'debit' ? 'Debit' : 'Credit') : undefined} mono />
      },
    },
  ], [media, subMedia])

  return (
    <PartyPage
      list={list}
      subtitle="Media owners and suppliers you buy from."
      share={SHARE}
      search={<VendorSearch value={typed.search} onChange={setSearch} onPick={(search) => set({ ...typed, search })} slash={typedSlash} ready={ready && !catalog.error} />}
      narrowed={Boolean(applied.search.trim()) || Object.values(applied.filters).some(Boolean)}
      showAll={showAll}
      filterCount={inUse.length}
      chips={(typedSlash || inUse.length > 0) && (
        <FilterChips onRemove={(key) => put(key, '')} onClear={showAll}
          chips={inUse.map((key) => ({ key, label: LABELS[key], value: choices[key].find((option) => option.value === filters[key])?.label || filters[key] }))}>
          {typedSlash?.tokens.map((token, index) => (
            <button type="button" key={token.key} className={`criteria-chip is-slash is-${token.status}`} onClick={() => editStep(index)} title={`Edit the ${token.dimension.toLowerCase()} step`}>
              <span className="criteria-chip-key">{token.dimension}</span>
              <span className="criteria-chip-value">{token.match?.label || token.raw || 'any'}</span>
            </button>
          ))}
        </FilterChips>
      )}
      filterBoxes={(
        <>
          {catalog.error && <p className="filter-panel-note"><Icon name="alert" size={14} /> Media and places could not be loaded: {catalog.error}</p>}
          {typedSlash && <p className="filter-panel-note">State, country, media and sub media are coming from the <code>/</code> search. Clear it to set them here.</p>}
          <div className="filter-grid">
            {Object.entries(LABELS).map(([key, label]) => (
              <SearchableSelect key={key} label={label} value={filters[key]} onChange={(value) => put(key, value)} placeholder="Any" searchPlaceholder="Search…"
                options={[{ value: '', label: 'Any' }, ...choices[key]]} disabled={Boolean(typedSlash) && OF_SLASH.includes(key)} />
            ))}
          </div>
        </>
      )}
      noMatch={slash && catalog.error ? 'Media and places could not be loaded. Reload the page and try again.'
        : slash?.unmatched ? `No ${slash.unmatched.dimension.toLowerCase()} matches “${slash.unmatched.raw}”. Pick a suggestion from the search bar to correct that step.`
          : 'Try part of the company name, an alias, a contact, a phone number, an email address, a GSTIN or a PAN.'}
      empty="Add the companies you buy from. Purchase orders pick their vendor from this list."
      columns={columns}
      rowNote={(vendor) => vendor.alias || vendor.contact_person}
      Details={VendorDetails}
      Import={VendorImport}
      extra={{ catalog }}
    />
  )
}
