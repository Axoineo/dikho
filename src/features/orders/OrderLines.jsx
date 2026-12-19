import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, ConfirmDialog, Field, Segmented } from '../../components/crm/CrmUi'
import { FormCard } from '../../components/crm/FormPage'
import { useAccess } from '../../lib/access'
import { formatCount, formatRupees } from '../../lib/format'
import { SO_COURIER_STATUS_OPTIONS, SO_ITEM_TYPE_OPTIONS } from '../../lib/gst'
import { DISCOUNTS } from '../../lib/invoiceRecord'
import { GST_RATES, unitLabel } from '../../lib/itemRecord'
import { blankOrderLine, changeLayout, DESCRIPTION_MAX, isEmptyLine, isPurchase, LAYOUTS, MAX_LINES, pickItem, totalQuantity, withEmptyLine } from '../../lib/orderRecord'
import { listOptions, listValues } from '../../lib/settings'
import QuickItem from './QuickItem'

/** The rates to choose from, with one an old order has and the list does not. */
const rateChoices = (current) => (current && !GST_RATES.some((rate) => rate.value === current) ? [...GST_RATES, { value: current, label: `${current}%` }] : GST_RATES)

/** The lines of an order. `catalogue` is { items, units, ledgers, groups }, `totals` what formTotals() says. */
export default function OrderLines({ headingIcon, kind, form, amend, totals, shown, catalogue, salesLines, readOnly, onAddLedger, onItemAdded, onOpened }) {
  const { can } = useAccess()
  const [open, setOpen] = useState(() => new Set())
  const [adding, setAdding] = useState(null)
  const [nextLayout, setNextLayout] = useState(null)
  const account = form.layout === 'account'
  // An invoice or quote line can have a discount, and has none of Dikho's own order fields.
  const invoice = Boolean(kind.discounts)
  const { items, units, ledgers } = catalogue
  const firstType = listValues('item_type', SO_ITEM_TYPE_OPTIONS)[0] || ''

  const used = new Set(form.lines.map((line) => (account ? line.ledger_id : line.item_id)))
  const usedKey = [...used].join()
  const choices = useMemo(() => (account
    ? ledgers.filter((ledger) => ['income', 'expense'].includes(ledger.nature) && (ledger.active || used.has(ledger.id))).map((ledger) => ({ value: ledger.id, label: ledger.name }))
    : items.filter((item) => item.active || used.has(item.id)).map((item) => ({ value: item.id, label: item.sku ? `${item.name} (${item.sku})` : item.name }))
        .sort((a, b) => a.label.localeCompare(b.label))),
  // `used` by its contents.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [account, items, ledgers, usedKey])

  const setLines = (change) => amend((current) => ({ lines: change(current.lines) }))
  const put = (key, changes) => setLines((lines) => lines.map((line) => (line.key === key ? { ...line, ...changes } : line)))
  const chooseItem = (key, item) => amend((current) => ({ lines: withEmptyLine(current.lines.map((line) => (line.key === key ? pickItem(line, item, kind, current.price_with_tax) : line)), firstType) }))
  const chooseLedger = (key, ledger) => setLines((lines) => withEmptyLine(lines.map((line) => (line.key === key ? { ...line, ledger_id: ledger.id, name: ledger.name } : line)), firstType))
  const remove = (key) => setLines((lines) => { const left = lines.filter((line) => line.key !== key); return left.length ? left : [blankOrderLine(firstType)] })
  const toggle = (key) => setOpen((old) => { const next = new Set(old); if (!next.delete(key)) next.add(key); return next })
  const askLayout = (layout) => {
    if (layout === form.layout) return
    if (form.lines.every(isEmptyLine)) amend((current) => changeLayout(current, layout, firstType))
    else setNextLayout(layout)
  }

  return (
    <FormCard icon={headingIcon} title={account ? 'Amounts' : 'Items'}>
      <div className="crm-order-tools">
        <Segmented label="Layout" value={form.layout} options={LAYOUTS} onChange={askLayout} />
        <Field label={account ? 'Amounts are' : 'Prices are'} htmlFor="order-with-tax">
          <select id="order-with-tax" className="crm-select" value={form.price_with_tax ? 'with' : 'without'} onChange={(event) => amend(() => ({ price_with_tax: event.target.value === 'with' }))}>
            <option value="without">Without tax</option><option value="with">With tax</option>
          </select>
        </Field>
        <Field label="GST rate for all lines" htmlFor="order-all-rates">
          <select id="order-all-rates" className="crm-select" value="" onChange={(event) => { const gst = event.target.value; setLines((lines) => lines.map((line) => (isEmptyLine(line) ? line : { ...line, gst }))) }}>
            <option value="" disabled>Choose</option>
            {GST_RATES.map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
          </select>
        </Field>
        {account && (
          <SearchableSelect label="Ledger for all lines" value="" options={choices} placeholder="Choose" searchPlaceholder="Search ledgers"
            onChange={(id) => { const ledger = ledgers.find((row) => row.id === id); setLines((lines) => lines.map((line) => (isEmptyLine(line) ? line : { ...line, ledger_id: id, name: ledger.name }))) }} />
        )}
      </div>

      <div className={`crm-order-lines${account ? ' is-account' : ''}${invoice ? ' has-discount' : ''}`}>
        <div className="crm-order-head" aria-hidden="true">
          <span>#</span><span>{account ? 'Ledger' : 'Item'}</span><span>HSN/SAC</span>
          {!account && <><span>Quantity</span><span>Unit</span></>}
          <span>{account ? 'Amount' : 'Unit price'}</span>{invoice && <span>Discount</span>}<span>GST rate</span><span className="is-end">Before tax</span><span />
        </div>
        {form.lines.map((line, index) => {
          const id = (name) => `order-line-${line.key}-${name}`
          const wrong = (name) => shown[`line:${line.key}:${name}`]
          const at = `line ${index + 1}`
          const item = items.find((row) => row.id === line.item_id)
          const field = (name) => ({ id: id(name), value: line[name], autoComplete: 'off', onChange: (event) => put(line.key, { [name]: event.target.value }), 'aria-invalid': Boolean(wrong(name)) })
          const label = (name, words) => ({ label: words, htmlFor: id(name), hint: wrong(name), hintTone: 'error' })
          const value = account ? line.ledger_id : line.item_id
          // A line from before there were items has only its name, and one that is hidden keeps it.
          const known = value === null || choices.some((choice) => choice.value === value)
          const options = known ? choices : [{ value, label: line.name }, ...choices]
          const isOpen = open.has(line.key) || Boolean(wrong('cess_rate'))
          return (
            <div className="crm-order-line" key={line.key} role="group" aria-label={`Line ${index + 1}${line.name ? `: ${line.name}` : ''}`}>
              <span className="crm-order-number">{index + 1}</span>
              <div className="crm-order-what">
                <Field hint={wrong('what')} hintTone="error">
                  <div className="crm-with-add">
                    <SearchableSelect label={account ? `Ledger of ${at}` : `Item of ${at}`} labelHidden value={value} options={options} hasError={Boolean(wrong('what'))}
                      placeholder={line.name || (account ? 'Choose a ledger' : 'Choose an item')} searchPlaceholder={account ? 'Search ledgers' : 'Search items'}
                      onChange={(chosen) => { const row = (account ? ledgers : items).find((other) => other.id === chosen); if (row) (account ? chooseLedger : chooseItem)(line.key, row) }} />
                    {!readOnly && item && can('items.edit') && (
                      <a className="crm-icon-btn" href={`/items/${item.id}`} target="_blank" rel="noreferrer" onClick={onOpened} aria-label={`Open the item of ${at}`} title="Open this item in a new tab"><Icon name="edit" size={16} /></a>
                    )}
                    {!readOnly && !value && can(account ? 'ledgers.create' : 'items.create') && (
                      <button type="button" className="crm-btn crm-btn--secondary" aria-label={account ? `Add a ledger for ${at}` : `Add an item for ${at}`} title={account ? 'Add a ledger' : 'Add an item'}
                        onClick={() => (account ? onAddLedger((ledger) => chooseLedger(line.key, ledger)) : setAdding(line.key))}><Icon name="plus" size={16} /></button>
                    )}
                  </div>
                </Field>
                {(readOnly ? line.description : value !== null || line.name || line.description) && (
                  <textarea className="crm-input crm-textarea" rows={1} aria-label={`Description of ${at}`} placeholder="Description" maxLength={DESCRIPTION_MAX} value={line.description} onChange={(event) => put(line.key, { description: event.target.value })} />
                )}
                {isPurchase(kind) && form.sales_order_id && !isEmptyLine(line) && (
                  <select className="crm-select" aria-label={`Sales order line of ${at}`} value={line.so_item_id ?? ''} onChange={(event) => put(line.key, { so_item_id: event.target.value ? Number(event.target.value) : null })}>
                    <option value="">Not linked to a line of the sales order</option>
                    {line.so_item_id && !salesLines.some((row) => row.id === line.so_item_id) && <option value={line.so_item_id}>A line you may not see</option>}
                    {salesLines.map((row) => <option key={row.id} value={row.id}>For {row.name} ({formatRupees(row.taxable_amount)})</option>)}
                  </select>
                )}
              </div>
              <Field {...label('hsn_code', 'HSN/SAC')}><input className="crm-input crm-mono-input" inputMode="numeric" maxLength={8} {...field('hsn_code')} /></Field>
              {!account && (
                <>
                  <Field {...label('quantity', 'Quantity')}><input className="crm-input" inputMode="decimal" maxLength={16} {...field('quantity')} /></Field>
                  <Field {...label('unit_id', 'Unit')}>
                    <select id={id('unit_id')} className="crm-select" value={line.unit_id ?? ''} onChange={(event) => put(line.key, { unit_id: event.target.value ? Number(event.target.value) : null })}>
                      <option value="">None</option>
                      {/* Its own units first: they are what its prices are for. */}
                      {item && [item.unit_id, item.second_unit_id].filter(Boolean).map((own) => units.find((unit) => unit.id === own)).filter(Boolean).map((unit) => <option key={`own-${unit.id}`} value={unit.id}>{unit.code}</option>)}
                      {units.filter((unit) => !item || (unit.id !== item.unit_id && unit.id !== item.second_unit_id)).map((unit) => <option key={unit.id} value={unit.id}>{unitLabel(unit)}</option>)}
                    </select>
                  </Field>
                </>
              )}
              <Field {...label('unit_price', account ? 'Amount' : 'Unit price')}><input className="crm-input" inputMode="decimal" maxLength={20} {...field('unit_price')} /></Field>
              {invoice && (
                <Field {...label('discount', 'Discount')}>
                  <div className="crm-affix-edit">
                    <input className="crm-input" inputMode="decimal" maxLength={16} {...field('discount')} value={line.discount ?? ''} />
                    {!account && (
                      <select className="crm-select" aria-label={`Kind of discount of ${at}`} value={line.discount_kind || 'amount'} onChange={(event) => put(line.key, { discount_kind: event.target.value })}>
                        {DISCOUNTS.map((kindOf) => <option key={kindOf.value} value={kindOf.value} title={kindOf.title}>{kindOf.label}</option>)}
                      </select>
                    )}
                  </div>
                </Field>
              )}
              <Field {...label('gst', 'GST rate')}>
                <select id={id('gst')} className="crm-select" value={line.gst} onChange={(event) => put(line.key, { gst: event.target.value })}>
                  <option value="">None</option>
                  {rateChoices(line.gst).map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
                </select>
              </Field>
              <div className="crm-order-sum"><span className="crm-sr-only">Before tax </span>{formatRupees(totals.lines[index]?.taxable_amount ?? 0)}</div>
              <div className="crm-order-acts">
                {!isEmptyLine(line) && <button type="button" className="crm-icon-btn" aria-expanded={isOpen} onClick={() => toggle(line.key)} aria-label={`More about ${at}`} title="More details"><Icon name="sliders" size={16} /></button>}
                {!readOnly && <button type="button" className="crm-icon-btn" onClick={() => remove(line.key)} disabled={form.lines.length === 1 && isEmptyLine(line)} aria-label={`Remove ${at}`} title="Remove"><Icon name="trash" size={16} /></button>}
              </div>
              {isOpen && !isEmptyLine(line) && <LineDetails line={line} id={id} field={field} label={label} put={(changes) => put(line.key, changes)} onlyCess={invoice} />}
            </div>
          )
        })}
      </div>
      <div className="crm-order-foot">
        {!readOnly && (
          <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" disabled={form.lines.length >= MAX_LINES} onClick={() => setLines((lines) => [...lines, blankOrderLine(firstType)])}><Icon name="plus" size={15} /> Add line</button>
        )}
        {!account && <span>Total quantity <strong>{formatCount(totalQuantity(form))}</strong></span>}
        <span className="is-end">Before tax <strong>{formatRupees(totals.gross)}</strong></span>
      </div>

      {adding && createPortal(
        <QuickItem kind={kind} catalogue={catalogue} onClose={() => setAdding(null)} onSaved={(item) => { onItemAdded(item); chooseItem(adding, item); setAdding(null) }} />, document.body)}
      {nextLayout && createPortal(
        <ConfirmDialog title="Start again with empty lines?" cancelLabel="Keep the lines" confirmLabel="Change layout" onClose={() => setNextLayout(null)}
          onConfirm={() => { amend((current) => changeLayout(current, nextLayout, firstType)); setNextLayout(null) }}>
          <p>The other layout has other lines, so the ones here are removed. Charges and amounts added or taken off stay.</p>
        </ConfirmDialog>, document.body)}
    </FormCard>
  )
}

/** Dikho's own fields of a line. */
function LineDetails({ line, id, field, label, put, onlyCess }) {
  const select = (name, words, options, none = 'Not set') => (
    <Field {...label(name, words)}>
      <select id={id(name)} className="crm-select" value={line[name]} onChange={(event) => put({ [name]: event.target.value })}>
        <option value="">{none}</option>
        {options.map((option) => (typeof option === 'string' ? <option key={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>))}
      </select>
    </Field>
  )
  const cess = <Field {...label('cess_rate', 'Cess %')}><input className="crm-input" inputMode="decimal" maxLength={8} {...field('cess_rate')} /></Field>
  if (onlyCess) return <div className="crm-order-more"><div className="crm-grid crm-grid--4">{cess}</div></div>
  return (
    <div className="crm-order-more">
      <div className="crm-grid crm-grid--4">
        {cess}
        {select('type', 'Type', listValues('item_type', SO_ITEM_TYPE_OPTIONS, line.type))}
        <Field {...label('date', 'Date')}><input type="date" className="crm-input" {...field('date')} /></Field>
        <Field {...label('invoice_number', 'Invoice number')}><input className="crm-input" maxLength={100} {...field('invoice_number')} /></Field>
        <Field {...label('short_name', 'Short name')}><input className="crm-input" maxLength={200} {...field('short_name')} /></Field>
        <Field {...label('label', 'Label')}><input className="crm-input" maxLength={200} {...field('label')} /></Field>
        <Field {...label('document_courier', 'Document courier')}><input className="crm-input" maxLength={200} {...field('document_courier')} /></Field>
        {select('courier_status', 'Courier status', listValues('courier_status', SO_COURIER_STATUS_OPTIONS, line.courier_status))}
        {select('document_color', 'Colour', listOptions('row_color', [], line.document_color), 'None')}
        <Field {...label('file_url', 'Attachment link')} className="crm-span-2"><input type="url" className="crm-input" maxLength={2000} {...field('file_url')} /></Field>
        <Field label="Audit"><CheckToggle checked={line.self_audit_completed} onChange={(on) => put({ self_audit_completed: on })}>Self audit done</CheckToggle></Field>
        <Field {...label('document_note', 'Note for the team')} className="crm-span-all"><textarea className="crm-input crm-textarea" rows={2} maxLength={2000} {...field('document_note')} /></Field>
      </div>
    </div>
  )
}
