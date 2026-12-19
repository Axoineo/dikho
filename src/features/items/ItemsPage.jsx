import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useRecordColumns } from '../../components/crm/useRecordColumns'
import { useAccess } from '../../lib/access'
import { formatCount } from '../../lib/format'
import { cellText, ITEM_COLUMNS, itemRow, KINDS, narrowItems, NO_ITEM_FILTERS, sortItems } from '../../lib/itemRecord'
import { itemWorkbook } from '../../lib/itemSheet'
import { groupLabel } from '../../lib/ledgerRecord'
import { preferredPageSize, useSettings } from '../../lib/settings'
import { downloadXlsx } from '../../lib/xlsx'
import { countViews } from '../../components/crm/countViews'
import RecordTools from '../../components/crm/RecordTools'
import { Icon } from '../../components/Icon'
import {
  BulkBar, Cell, EmptyState, ActionTray, PageHeader, ListLoadError, RecordList, Pagination, RowCheck, RowChevron, RowTitle, SkeletonRows, SortHeader, StatusPill, Switch, Toast,
} from '../../components/crm/CrmUi'
import DeleteRows from '../ledgers/DeleteRows'
import { errorText } from '../parties/partyApi'
import ColumnsDialog from './ColumnsDialog'
import { deleteItems, fetchChoices, fetchItems, setItemsActive } from './itemApi'
import ItemImport from './ItemImport'
import PrintBarcodes from './PrintBarcodes'

const PAGE_SIZES = [10, 25, 50, 150]
const STANDARD_COLUMNS = ['name', 'group', 'kind', 'unit', 'gst', 'salePrice']
const WIDTHS = { name: 220, group: 128, unit: 72, gst: 86, kind: 86 }
const COLUMNS_KEY = 'dikho-item-columns'
const NONE = { items: [], choices: { groups: [], units: [], ledgers: [] } }
// How the list was left, for whoever comes back from an item.
let left = null

/** Every item in one list. It is loaded whole, so any column can be searched and sorted. */
export default function ItemsPage() {
  const { can } = useAccess()
  const navigate = useNavigate()
  const location = useLocation()
  useSettings()
  const [start] = useState(() => (location.state?.back && left) || {})
  const [data, setData] = useState(NONE)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [filters, setFilters] = useState(start.filters || NO_ITEM_FILTERS)
  const [sort, setSort] = useState(start.sort || null)
  const [page, setPage] = useState(start.page || 1)
  const [pageSize, setPageSize] = useState(() => start.pageSize || preferredPageSize(PAGE_SIZES))
  const { shown, applyColumns } = useRecordColumns({
    store: COLUMNS_KEY, columns: ITEM_COLUMNS, standard: STANDARD_COLUMNS, locked: 'name', setFilters, setSort,
  })
  const [checked, setChecked] = useState(() => new Set())
  // 'columns', 'import' or { deleting | printing: rows } while that window is open.
  const [open, setOpen] = useState(null)
  const [notice, setNotice] = useState(location.state?.notice || '')
  const reload = () => setReloadKey((key) => key + 1)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    Promise.all([fetchItems(), fetchChoices()])
      .then(([items, choices]) => { if (!cancelled) setData({ items, choices }) })
      .catch((problem) => { console.error(problem); if (!cancelled) { setData(NONE); setError(errorText(problem)) } })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [reloadKey])
  useEffect(() => { left = { filters, sort, page, pageSize } }, [filters, sort, page, pageSize])
  // Said once: not again when the page is reloaded.
  useEffect(() => { if (location.state) navigate('/items', { replace: true, state: null }) }, [location.state, navigate])

  const { items, choices } = data
  const { groups } = choices
  const rows = useMemo(() => items.map((row) => itemRow(row, choices)), [items, choices])
  const candidates = useMemo(() => narrowItems(rows, { ...filters, kind: '' }, groups), [rows, filters, groups])
  const counts = useMemo(() => countViews(candidates, (row) => row.kind), [candidates])
  const matching = useMemo(() => sortItems(filters.kind ? candidates.filter((row) => row.kind === filters.kind) : candidates, sort), [candidates, filters.kind, sort])
  const totalPages = Math.max(1, Math.ceil(matching.length / pageSize))
  const current = Math.min(page, totalPages)
  const visible = matching.slice((current - 1) * pageSize, current * pageSize)
  const ticked = visible.filter((row) => checked.has(row.id))
  const columns = ITEM_COLUMNS.filter((column) => shown.includes(column.key))
    .map((column) => ({ ...column, width: WIDTHS[column.key] || column.width }))
  const may = { create: can('items.create'), edit: can('items.edit'), delete: can('items.delete'), export: can('items.export') }
  const columnCount = columns.length + 3
  // On a phone only the name and one price fit.
  const onPhone = ['salePrice', 'mrp', 'gst'].find((key) => shown.includes(key))
  const narrowed = Boolean(filters.search || filters.status || filters.kind || filters.group || Object.values(filters.columns).some(Boolean))

  // What was ticked may no longer be on the page.
  const narrow = (changes) => { setFilters((old) => ({ ...old, ...changes })); setPage(1); setChecked(new Set()) }
  const goTo = (next) => { setPage(Math.max(1, Math.min(next, totalPages))); setChecked(new Set()) }
  const tick = (ids, on) => setChecked((old) => {
    const next = new Set(old)
    ids.forEach((id) => (on ? next.add(id) : next.delete(id)))
    return next
  })

  async function changeStatus(wanted, active) {
    setActionError('')
    try {
      const changed = new Set(await setItemsActive(wanted.map((row) => row.id), active))
      setData((old) => ({ ...old, items: old.items.map((row) => (changed.has(row.id) ? { ...row, active } : row)) }))
      if (changed.size) setNotice(changed.size === 1 ? `Item is now ${active ? 'active' : 'inactive'}` : `${formatCount(changed.size)} items are now ${active ? 'active' : 'inactive'}`)
      if (changed.size < wanted.length) setActionError(`${formatCount(wanted.length - changed.size)} could not be changed. They may have been removed, or you may not have permission to edit them.`)
    } catch (problem) {
      console.error(problem)
      setActionError(errorText(problem))
    }
    setChecked(new Set())
  }

  const exportRows = (chosen) => downloadXlsx(`Items ${new Date().toLocaleDateString('en-CA')}.xlsx`, itemWorkbook(chosen, choices))
  const openItem = (row) => navigate(`/items/${row.id}`)

  const newButton = may.create && (
    <button type="button" className="crm-btn crm-btn--primary" onClick={() => navigate('/items/new')}><Icon name="plus" size={17} /> New item</button>
  )
  const act = (row, label, icon, onClick) => (
    <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); onClick() }} aria-label={`${label} ${row.name}`} title={label}><Icon name={icon} size={16} /></button>
  )

  return (
    <div className="crm-page record-page items-page">
      <PageHeader title="Items">
        <ActionTray label="List actions">
          <button type="button" className="crm-btn crm-btn--secondary" onClick={() => navigate('/item-groups')}><Icon name="groups" size={16} /> Groups</button>
          <button type="button" className="crm-btn crm-btn--secondary" onClick={() => navigate('/item-units')}><Icon name="ruler" size={16} /> Units</button>
          {may.create && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen('import')} disabled={loading || Boolean(error)}><Icon name="upload" size={16} /> Import</button>}
          {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(matching)} disabled={!matching.length} title={narrowed ? 'Exports the items this search and these filters match' : 'Exports every item'}><Icon name="download" size={16} /> Export</button>}
        </ActionTray>
        {newButton}
      </PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun="item" onClear={() => setChecked(new Set())}>
              <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ printing: ticked })}>Print barcodes</button>
              {may.export && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => exportRows(ticked)}><Icon name="download" size={16} /> Export</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => changeStatus(ticked, true)}>Make active</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => changeStatus(ticked, false)}>Make inactive</button>}
              {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => setOpen({ deleting: ticked })}><Icon name="trash" size={16} /> Delete</button>}
            </BulkBar>
          ) : (
            <RecordTools noun="items" views={KINDS} view={filters.kind} viewLabel="Type" onView={(kind) => narrow({ kind })}
              counts={loading || error ? null : counts} filters={filters} columns={columns} narrow={narrow}
              placeholder="Search items or SKU" onColumns={() => setOpen('columns')} reset={narrowed ? () => narrow(NO_ITEM_FILTERS) : null}>
              <select className="crm-select crm-toolbar-select" aria-label="Status" value={filters.status} onChange={(event) => narrow({ status: event.target.value })}>
                <option value="">Any status</option><option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
              <select className="crm-select crm-toolbar-select" aria-label="Group" value={filters.group} onChange={(event) => narrow({ group: event.target.value })}>
                <option value="">Any group</option>
                {groups.map((group) => <option key={group.id} value={group.id}>{groupLabel(groups, group.id)}</option>)}
              </select>
            </RecordTools>
          )}

          {(error || actionError) && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{error ? 'Could not load items.' : 'That did not work.'}</strong> {error || actionError}</div>
            </div>
          )}
        </>
      }>
        <div className="crm-table-scroll">
          <table className="crm-table crm-table--wide" style={{ '--crm-table-min': `${columns.reduce((sum, column) => sum + column.width, 40 + 72 + 116)}px` }}>
            <thead>
              <tr>
                <th className="crm-col-check crm-hide-sm">
                  <RowCheck label="Select every item on this page" checked={visible.length > 0 && ticked.length === visible.length} some={ticked.length > 0} onChange={(on) => tick(visible.map((row) => row.id), on)} />
                </th>
                {columns.map(({ key, head, width, money, number }) => (
                  // 'auto' because an old rule in index.css gives every second column 72px.
                  <SortHeader key={key} column={key} sort={sort} onSort={(next) => { setSort(next); goTo(1) }} style={{ width: key === 'name' ? 'auto' : `${width}px` }}
                    className={`${money || number ? 'crm-num' : ''}${key === 'name' ? ' crm-col-name' : key === onPhone ? '' : ' crm-hide-sm'}`}>{head}</SortHeader>
                ))}
                <SortHeader column="active" sort={sort} onSort={(next) => { setSort(next); goTo(1) }} className="crm-hide-sm" style={{ width: '72px' }}>Status</SortHeader>
                <th className="crm-col-acts crm-col-acts--3" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? <SkeletonRows rows={8} columns={columnCount} /> : visible.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="crm-empty-cell">
                    {error ? (
                      <ListLoadError onRetry={reload} />
                    ) : narrowed ? (
                      <EmptyState title="No items match" action={<button type="button" className="crm-btn crm-btn--secondary" onClick={() => narrow(NO_ITEM_FILTERS)}>Clear search and filters</button>}>Try part of the name, or another group.</EmptyState>
                    ) : (
                      <EmptyState icon="listBullet" title="No items yet" action={newButton}>Add what you buy and sell, or import it from a spreadsheet.</EmptyState>
                    )}
                  </td>
                </tr>
              ) : visible.map((row) => (
                <tr key={row.id} className={`crm-row${checked.has(row.id) ? ' is-checked' : ''}`} onClick={() => openItem(row)}>
                  <td className="crm-col-check crm-hide-sm"><RowCheck label={`Select ${row.name}`} checked={checked.has(row.id)} onChange={(on) => tick([row.id], on)} /></td>
                  {columns.map((column) => (
                    <td key={column.key} className={`${column.money || column.number ? 'crm-num' : ''}${column.key === 'name' ? ' crm-col-name' : column.key === onPhone ? ' record-amount' : ' crm-hide-sm'}`}>
                      {column.key === 'name' ? <div className="record-identity">
                        <span className="record-symbol"><Icon name={row.kind === 'service' ? 'journal' : 'items'} size={17} /></span>
                        <RowTitle name={row.name} sub={row.sku && !shown.includes('sku') ? row.sku : undefined} onOpen={() => openItem(row)} />
                        <span className="record-mobile-meta">{[row.group, row.active ? 'Active' : 'Inactive'].filter(Boolean).join(' · ')}</span>
                      </div> : <Cell mono={column.mono || column.money || column.number} main={cellText(column, row)} title={cellText(column, row)} />}
                    </td>
                  ))}
                  <td className="crm-hide-sm">
                    {may.edit ? <Switch checked={row.active} onChange={(on) => changeStatus([row], on)} label={`${row.name}: active`} />
                      : <StatusPill tone={row.active ? 'active' : 'inactive'}>{row.active ? 'Active' : 'Inactive'}</StatusPill>}
                  </td>
                  <td className="crm-col-acts">
                    <div className="crm-row-acts">
                      {may.edit && act(row, 'Edit', 'edit', () => openItem(row))}
                      {may.create && act(row, 'Duplicate', 'copy', () => navigate('/items/new', { state: { copyId: row.id } }))}
                      {may.delete && act(row, 'Delete', 'trash', () => setOpen({ deleting: [row] }))}
                      <RowChevron />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!error && (
          <Pagination page={current} totalPages={totalPages} start={matching.length === 0 ? 0 : (current - 1) * pageSize + 1} end={Math.min(current * pageSize, matching.length)} total={matching.length}
            pageSize={pageSize} pageSizes={PAGE_SIZES} onPage={goTo} onPageSize={(size) => { setPageSize(size); goTo(1) }} />
        )}
      </RecordList>

      {open === 'columns' && <ColumnsDialog columns={ITEM_COLUMNS} shown={shown} standard={STANDARD_COLUMNS} locked="name" onClose={() => setOpen(null)} onApply={(keys) => { applyColumns(keys); setOpen(null) }} />}
      {open === 'import' && <ItemImport choices={choices} canUpdate={may.edit} onClose={() => setOpen(null)} onImported={reload} />}
      {open?.printing && <PrintBarcodes rows={open.printing} onClose={() => setOpen(null)} />}
      {open?.deleting && (
        <DeleteRows noun="item" rows={open.deleting} remove={deleteItems} onClose={() => setOpen(null)}
          onDeleted={(ids) => {
            if (!ids.length) return
            setChecked(new Set())
            setNotice(ids.length === 1 ? 'Item deleted' : `${formatCount(ids.length)} items deleted`)
            reload()
          }} />
      )}
      <Toast message={notice} onDone={() => setNotice('')} />
    </div>
  )
}
