import { Suspense, useState } from 'react'
import { isActiveStatus } from '../../lib/status'
import { capital } from '../../lib/format'
import { Icon } from '../../components/Icon'
import {
  BulkBar, EmptyState, ActionTray, PageHeader, ListLoadError, RecordList, Pagination, ResultCount, RowCheck, RowChevron, RowTitle, ShareLink, SkeletonRows,
  SortHeader, StatusPill, Switch, Toast,
} from '../../components/crm/CrmUi'
import DeleteParties from './DeleteParties'
import { PAGE_SIZES } from './usePartyList'

/**
 * The page of one kind: its list, with everything that can be done to the rows.
 * `list` is what usePartyList() returns.
 * - `share`: { title, description, path } of the public link
 * - `search`: the search field; `filterBoxes`: what the Filters button opens;
 *   `chips`: the row of filters in use, or nothing; `filterCount` for the badge
 * - `narrowed`: whether the search or a filter leaves rows out; `showAll` clears both
 * - `noMatch`: what to try when nothing matches; `empty`: what to say when there is nothing yet
 * - `columns`: [{ key, head, width, className, sort, cell(row) }], between the name and the status
 * - `rowNote(row)`: the line under the name
 * - `Details`, `Import`: this kind's own. They get what ClientDetails and ClientImport
 *   take; `extra` goes to both.
 */
export default function PartyPage({
  list, subtitle, share, search, chips, filterBoxes, filterCount, narrowed, showAll, noMatch, empty, columns, rowNote,
  Details, Import, extra,
}) {
  const { kind, may, rows, total, loading, error, actionError, ticked, selected, deleting, importing, exporting } = list
  const [filtersOpen, setFiltersOpen] = useState(false)
  const canTick = may.edit || may.delete || may.export
  const columnCount = columns.length + (canTick ? 4 : 3)
  const sorting = { sort: list.sort, onSort: list.onSort }
  const tickedIds = ticked.map((row) => row.id)
  const filtersId = `${kind.one}-filters`
  const newButton = may.create && (
    <button type="button" className="crm-btn crm-btn--primary" onClick={list.startNew}>
      <Icon name="plus" size={17} /> New {kind.one}
    </button>
  )

  return (
    <div className="crm-page">
      <PageHeader title={capital(kind.many)} subtitle={subtitle}>
        <ActionTray label="List actions">
          <ShareLink {...share} />
          {may.create && (
            <button type="button" className="crm-btn crm-btn--secondary" onClick={() => list.setImporting(true)}><Icon name="upload" size={16} /> Import</button>
          )}
          {may.export && (
            <button type="button" className="crm-btn crm-btn--secondary" onClick={() => list.exportList(null)} disabled={exporting || total === 0}
              title={narrowed ? `Exports the ${kind.many} this search and these filters match` : `Exports every ${kind.one}`}>
              <Icon name="download" size={16} /> {exporting ? 'Exporting…' : 'Export'}
            </button>
          )}
        </ActionTray>
        {newButton}
      </PageHeader>

      <RecordList tools={
        <>
          {ticked.length > 0 ? (
            <BulkBar count={ticked.length} noun={kind.one} onClear={list.clearTicks}>
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => list.changeStatus(tickedIds, true)}>Make active</button>}
              {may.edit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => list.changeStatus(tickedIds, false)}>Make inactive</button>}
              {may.export && <button type="button" className="crm-btn crm-btn--secondary" disabled={exporting} onClick={() => list.exportList(tickedIds)}><Icon name="download" size={16} /> Export</button>}
              {may.delete && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => list.setDeleting(ticked)}><Icon name="trash" size={16} /> Delete</button>}
            </BulkBar>
          ) : (
            <div className="crm-toolbar">
              {search}
              <button type="button" className={`crm-btn crm-btn--secondary${filtersOpen ? ' is-open' : ''}`} onClick={() => setFiltersOpen((open) => !open)} aria-expanded={filtersOpen} aria-controls={filtersId}>
                <Icon name="filter" size={16} /> Filters
                {filterCount > 0 && <span className="crm-badge">{filterCount}</span>}
              </button>
              {!loading && !error && <ResultCount shown={total} total={total} noun={kind.one} filtered={narrowed} />}
            </div>
          )}

          {chips}
          {filtersOpen && <section className="filter-panel" id={filtersId} aria-label="Filters">{filterBoxes}</section>}

          {(error || actionError) && (
            <div className="crm-note crm-note--danger" role="alert">
              <Icon name="alert" size={17} />
              <div><strong>{error ? `Could not load ${kind.many}.` : 'That did not work.'}</strong> {error || actionError}</div>
            </div>
          )}
        </>
      }>
        <div className="crm-table-scroll">
          <table className="crm-table">
            <thead>
              <tr>
                {canTick && (
                  <th className="crm-col-check crm-hide-sm">
                    <RowCheck label={`Select every ${kind.one} on this page`} checked={rows.length > 0 && ticked.length === rows.length} some={ticked.length > 0}
                      onChange={(on) => list.tick(rows.map((row) => row.id), on)} />
                  </th>
                )}
                <SortHeader column="company_name" {...sorting} className="crm-col-name" style={{ width: '26%' }}>Company</SortHeader>
                {columns.map(({ key, head, width, className = 'crm-hide-sm', sort }) => (sort
                  ? <SortHeader key={key} column={sort} {...sorting} className={className} style={{ width }}>{head}</SortHeader>
                  : <th key={key} className={className} style={{ width }}>{head}</th>))}
                <SortHeader column="status" {...sorting} style={{ width: '104px' }}>Status</SortHeader>
                <th className="crm-col-acts" aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <SkeletonRows rows={8} columns={columnCount} />
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={columnCount} className="crm-empty-cell">
                    {error ? (
                      <ListLoadError onRetry={list.reload} />
                    ) : narrowed ? (
                      <EmptyState title={`No ${kind.many} match`}
                        action={<button type="button" className="crm-btn crm-btn--secondary" onClick={showAll}>Clear search and filters</button>}>
                        {noMatch}
                      </EmptyState>
                    ) : (
                      <EmptyState icon={kind.many} title={`No ${kind.many} yet`} action={newButton}>{empty}</EmptyState>
                    )}
                  </td>
                </tr>
              ) : rows.map((row) => {
                const active = isActiveStatus(row.status)
                const name = row.company_name || `this ${kind.one}`
                const classes = ['crm-row', selected?.id === row.id && 'is-selected', list.isTicked(row) && 'is-checked'].filter(Boolean).join(' ')
                return (
                  <tr key={row.id} className={classes} onClick={() => list.setSelected(row)}>
                    {canTick && (
                      <td className="crm-col-check crm-hide-sm">
                        <RowCheck label={`Select ${name}`} checked={list.isTicked(row)} onChange={(on) => list.tick([row.id], on)} />
                      </td>
                    )}
                    <td><RowTitle name={row.company_name} sub={rowNote(row)} onOpen={() => list.setSelected(row)} /></td>
                    {columns.map(({ key, className = 'crm-hide-sm', cell }) => <td key={key} className={className}>{cell(row)}</td>)}
                    <td>
                      {may.edit ? (
                        <div className="crm-status-cell">
                          <Switch checked={active} onChange={(on) => list.changeStatus([row.id], on)} label={`${name}: active`} />
                          <span className="crm-hide-sm">{active ? 'Active' : 'Inactive'}</span>
                        </div>
                      ) : <StatusPill tone={active ? 'active' : 'inactive'}>{active ? 'Active' : 'Inactive'}</StatusPill>}
                    </td>
                    <td className="crm-col-acts">
                      <div className="crm-row-acts">
                        {may.edit && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); list.openEdit(row) }} aria-label={`Edit ${name}`} title="Edit"><Icon name="edit" size={16} /></button>}
                        {may.delete && <button type="button" className="crm-icon-btn" onClick={(event) => { event.stopPropagation(); list.setDeleting([row]) }} aria-label={`Delete ${name}`} title="Delete"><Icon name="trash" size={16} /></button>}
                        <RowChevron />
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        {!error && (
          <Pagination
            page={list.page}
            totalPages={list.totalPages}
            start={total === 0 ? 0 : (list.page - 1) * list.pageSize + 1}
            end={Math.min(list.page * list.pageSize, total)}
            total={total}
            pageSize={list.pageSize}
            pageSizes={PAGE_SIZES}
            onPage={(next) => list.setPage(Math.max(1, Math.min(next, list.totalPages)))}
            onPageSize={list.setPageSize}
          />
        )}
      </RecordList>

      {selected && (
        <Details
          {...extra}
          row={selected}
          onClose={() => list.setSelected(null)}
          onEdit={may.edit ? () => list.openEdit(selected) : null}
          onDelete={may.delete ? () => list.setDeleting([selected]) : null}
        />
      )}

      {deleting && (
        <DeleteParties kind={kind} rows={deleting} onClose={() => list.setDeleting(null)} onDeleted={list.afterDeleted}
          onMakeInactive={may.edit ? (ids) => list.changeStatus(ids, false) : null} />
      )}

      {importing && (
        <Suspense fallback={null}>
          <Import {...extra} canUpdate={may.edit} onClose={() => list.setImporting(false)} onImported={list.afterImported} />
        </Suspense>
      )}

      <Toast message={list.notice} onDone={() => list.setNotice('')} />
    </div>
  )
}
