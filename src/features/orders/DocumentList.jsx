import { useMemo } from 'react'
import { Cell, EmptyState, ListLoadError, RowCheck, RowChevron, RowTitle, SkeletonRows, SortHeader, StatusPill } from '../../components/crm/CrmUi'
import RecordTools from '../../components/crm/RecordTools'
import { formatCount, formatRupees } from '../../lib/format'
import { orderCell, orderSums, PERIODS } from '../../lib/orderRecord'

export function DocumentTools({ kind, states, counts, period, onPeriod, filters, narrow, columns, onColumns, reset, children }) {
  return (
    <RecordTools noun={kind.many} views={states} view={filters.state} viewLabel={kind.module === 'invoices' ? 'Payment status' : 'Status'}
      placeholder={kind.many.endsWith('orders') ? 'Search orders' : undefined} onView={(state) => narrow({ state })} counts={counts} columns={columns} filters={filters} narrow={narrow}
      reset={reset} onColumns={onColumns}>
      <select className="crm-select crm-toolbar-select" aria-label="Period" value={period.value} onChange={(event) => onPeriod({ ...period, value: event.target.value })}>
        {PERIODS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
      </select>
      {period.value === 'custom' && <>
        <input type="date" className="crm-input crm-toolbar-select" aria-label="From" value={period.from} onChange={(event) => onPeriod({ ...period, from: event.target.value })} />
        <input type="date" className="crm-input crm-toolbar-select" aria-label="To" value={period.to} onChange={(event) => onPeriod({ ...period, to: event.target.value })} />
      </>}
      {children}
    </RecordTools>
  )
}

function DocumentTotals({ matching, columns, kind }) {
  const sums = useMemo(() => orderSums(matching, columns), [matching, columns])
  const amounts = columns.filter((column) => column.total)
  if (!amounts.length) return null
  return (
    <div className="record-totals" aria-live="polite">
      <span>Totals for {formatCount(matching.length)} {matching.length === 1 ? kind.one : kind.many}
        {matching.some((row) => row.cancelled_at) && <small>Amounts exclude cancelled {kind.many}</small>}
      </span>
      <dl>
        {amounts.map(({ key, head }) => (
          <div key={key}><dt>{head}</dt><dd>{formatRupees(sums[key])}</dd></div>
        ))}
      </dl>
    </div>
  )
}

export function DocumentGrid({
  kind, columns, visible, matching, loading, error, reload, narrowed, onClear, period, newButton,
  sort, onSort, checked, tick, onOpen, states, tones, stateOf, day, children,
}) {
  const selected = visible.filter((row) => checked.has(row.id)).length
  const hasParty = columns.some((column) => column.key === 'company')
  const hasTitle = columns.some((column) => column.key === 'title')
  const mobileAmount = columns.some((column) => column.key === 'total') ? 'total' : 'order_number'
  const statusWidth = kind.module === 'quotes' ? 134 : kind.module === 'invoices' ? 120 : 104
  const minWidth = columns.reduce((sum, column) => sum + column.width, 40 + statusWidth + 80)
  const span = columns.length + 3
  const cellClass = ({ key, money }) => [
    money && 'crm-num', key === 'order_number' && 'crm-col-name', key === 'total' && 'record-amount',
    key !== 'order_number' && key !== 'total' && 'crm-hide-sm',
  ].filter(Boolean).join(' ')

  return (
    <>
      <div className="crm-table-scroll">
        <table className={`crm-table crm-table--wide${hasParty ? ' has-party' : ''}`} style={{ '--crm-table-min': `${minWidth}px` }}>
          <thead>
            <tr>
              <th className="crm-col-check crm-hide-sm">
                <RowCheck label={`Select every ${kind.one} on this page`} checked={visible.length > 0 && selected === visible.length} some={selected > 0}
                  onChange={(on) => tick(visible.map((row) => row.id), on)} />
              </th>
              {columns.map((column) => (
                <SortHeader key={column.key} column={column.key} sort={sort} onSort={onSort} className={cellClass(column)}
                  style={{ width: column.key === 'company' ? 'auto' : column.width }}>{column.head}</SortHeader>
              ))}
              <SortHeader column="state" sort={sort} onSort={onSort} className="crm-hide-sm" style={{ width: statusWidth }}>
                {kind.module === 'invoices' ? 'Payment' : 'Status'}
              </SortHeader>
              <th className="crm-col-acts" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {loading ? <SkeletonRows rows={8} columns={span} /> : !visible.length ? (
              <tr><td colSpan={span} className="crm-empty-cell">
                {error ? <ListLoadError onRetry={reload} /> : narrowed ? (
                  <EmptyState title={`No ${kind.many} match`} action={<button type="button" className="crm-btn crm-btn--secondary" onClick={onClear}>Clear search and filters</button>}>
                    Try part of the number or name, or another period.
                  </EmptyState>
                ) : (
                  <EmptyState icon="listBullet" title={period.value === 'all' ? `No ${kind.many} yet` : `No ${kind.many} in this period`} action={newButton}>
                    {period.value === 'all' ? `Add the first ${kind.one}.` : 'Choose another period above, or add one.'}
                  </EmptyState>
                )}
              </td></tr>
            ) : visible.map((row) => {
              const name = row.order_number || `#${row.id}`
              const state = stateOf(row, day)
              const status = <StatusPill tone={tones[state]}>{states.find((item) => item.value === state).label}</StatusPill>
              return (
                <tr key={row.id} className={`crm-row${checked.has(row.id) ? ' is-checked' : ''}`} onClick={() => onOpen(row)}>
                  <td className="crm-col-check crm-hide-sm"><RowCheck label={`Select ${name}`} checked={checked.has(row.id)} onChange={(on) => tick([row.id], on)} /></td>
                  {columns.map((column) => (
                    <td key={column.key} className={cellClass(column)}>
                      {column.key === 'order_number' ? (
                        <>
                          <RowTitle name={name} sub={row.company} onOpen={() => onOpen(row)} />
                          {kind.module === 'quotes' && !hasTitle && row.title && <span className="record-caption crm-hide-sm">{row.title}</span>}
                        </>
                      ) : <Cell mono={column.mono || column.money} main={orderCell(column, row)} title={orderCell(column, row)} />}
                      {column.key === mobileAmount && <div className="record-mobile-state">{status}</div>}
                    </td>
                  ))}
                  <td className="crm-hide-sm">{status}</td>
                  <td className="crm-col-acts"><div className="crm-row-acts is-always">
                    {children(row, state)}
                    <RowChevron />
                  </div></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {!loading && !error && matching.length > 0 && <DocumentTotals kind={kind} matching={matching} columns={columns} />}
    </>
  )
}
