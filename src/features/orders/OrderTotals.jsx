import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, Field } from '../../components/crm/CrmUi'
import { FormCard } from '../../components/crm/FormPage'
import { useAccess } from '../../lib/access'
import { signedRupees as formatRupees } from '../../lib/format'
import { GST_RATES } from '../../lib/itemRecord'
import { BASES, blankCharge, GST_TYPES, MAX_CHARGES, ROUND_METHODS } from '../../lib/orderRecord'

/** Charges, what is added or taken off after tax, and what it all comes to. */
export default function OrderTotals({ headingRef, recalculated, form, amend, totals, shown, ledgers, readOnly, onAddLedger, assessable = false }) {
  const { can } = useAccess()
  const changeRow = (list, key, changes) => amend((current) => ({ [list]: current[list].map((row) => (row.key === key ? { ...row, ...changes } : row)) }))
  const used = new Set([...form.charges, ...form.adjustments].map((row) => row.ledger_id))
  const choicesFor = (list) => ledgers.filter((ledger) => (ledger.active || used.has(ledger.id)) && (list === 'adjustments' || ['income', 'expense'].includes(ledger.nature))).map((ledger) => ({ value: ledger.id, label: ledger.name }))

  const rows = (list, words, amounts) => {
    const choices = choicesFor(list)
    const adjusts = list === 'adjustments'
    return form[list].map((row, index) => {
      const at = `${words} ${index + 1}`
      const id = `order-${list}-${row.key}`
      const wrong = (name) => shown[`charge:${row.key}:${name}`]
      return (
        <div className="crm-charge" key={row.key} role="group" aria-label={row.name ? `${at}: ${row.name}` : at}>
          <Field hint={wrong('ledger_id')} hintTone="error">
            <div className="crm-with-add">
              <SearchableSelect label={`Ledger of ${at.toLowerCase()}`} labelHidden value={row.ledger_id} placeholder={row.name || 'Choose a ledger'} searchPlaceholder="Search ledgers" hasError={Boolean(wrong('ledger_id'))}
                options={row.ledger_id && !choices.some((choice) => choice.value === row.ledger_id) ? [{ value: row.ledger_id, label: row.name }, ...choices] : choices}
                onChange={(ledgerId) => changeRow(list, row.key, { ledger_id: ledgerId, name: ledgers.find((ledger) => ledger.id === ledgerId)?.name || row.name })} />
              {!readOnly && !row.ledger_id && can('ledgers.create') && (
                <button type="button" className="crm-btn crm-btn--secondary" aria-label={`Add a ledger for ${at.toLowerCase()}`} title="Add a ledger" onClick={() => onAddLedger((ledger) => changeRow(list, row.key, { ledger_id: ledger.id, name: ledger.name }), adjusts ? null : undefined)}><Icon name="plus" size={16} /></button>
              )}
            </div>
          </Field>
          <Field hint={wrong('value')} hintTone="error">
            <input id={id} className="crm-input" inputMode="decimal" maxLength={20} autoComplete="off" aria-label={`Amount of ${at.toLowerCase()}`} placeholder={adjusts ? '-0.00' : '0.00'} value={row.value} aria-invalid={Boolean(wrong('value'))} onChange={(event) => changeRow(list, row.key, { value: event.target.value })} />
          </Field>
          <select className="crm-select" aria-label={`${at}: in rupees or percent`} value={row.is_percent ? '%' : '₹'} onChange={(event) => changeRow(list, row.key, { is_percent: event.target.value === '%' })}><option>₹</option><option>%</option></select>
          {adjusts ? <span className="crm-hide-sm" /> : (
            <select className="crm-select" aria-label={`GST rate of ${at.toLowerCase()}`} value={row.gst} onChange={(event) => changeRow(list, row.key, { gst: event.target.value })}>
              <option value="">No GST</option>
              {GST_RATES.filter((rate) => /\d/.test(rate.value)).map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
            </select>
          )}
          <span className="crm-charge-sum">{formatRupees(amounts[index] ?? 0)}</span>
          {readOnly ? <span /> : <button type="button" className="crm-icon-btn" onClick={() => amend((current) => ({ [list]: current[list].filter((other) => other.key !== row.key) }))} aria-label={`Remove ${at.toLowerCase()}`} title="Remove"><Icon name="trash" size={16} /></button>}
          {adjusts && (
            <div className="crm-span-all">
              {row.is_percent && (
                <label>Calculated on <select className="crm-select" aria-label={`${at}: calculated on`} value={row.base} onChange={(event) => changeRow(list, row.key, { base: event.target.value })}>
                  {BASES.map((base) => <option key={base.value} value={base.value}>{base.label}</option>)}
                </select></label>
              )}
              <CheckToggle checked={row.shown} onChange={(on) => changeRow(list, row.key, { shown: on })}>Show on the PDF</CheckToggle>
              {/* HisabKitab's flag for the GST returns: it changes no amount. */}
              {assessable && <CheckToggle checked={Boolean(row.in_assessable)} onChange={(on) => changeRow(list, row.key, { in_assessable: on })}>Include in assessable value</CheckToggle>}
            </div>
          )}
        </div>
      )
    })
  }
  const addRow = (list, kind, label) => !readOnly && form[list].length < MAX_CHARGES && (
    <button type="button" className="crm-btn crm-btn--secondary crm-btn--sm" onClick={() => amend((current) => ({ [list]: [...current[list], blankCharge(kind)] }))}><Icon name="plus" size={15} /> {label}</button>
  )
  // Worked out, until someone types another amount.
  const typed = (name, label, worked) => (
    <div>
      <label htmlFor={`order-${name}`}>{label}</label>
      <div className="crm-affix-edit">
        {form[name] !== null && !readOnly && <button type="button" className="crm-icon-btn" onClick={() => amend(() => ({ [name]: null }))} aria-label={`Work out ${label.toLowerCase()}`} title="Work it out again"><Icon name="retry" size={15} /></button>}
        <input id={`order-${name}`} className="crm-input" inputMode="decimal" maxLength={16} autoComplete="off" value={form[name] ?? worked.toFixed(2)} aria-invalid={Boolean(shown[name])} onChange={(event) => amend(() => ({ [name]: event.target.value }))} />
      </div>
    </div>
  )
  const line = (label, amount) => <div><span>{label}</span><strong>{formatRupees(amount)}</strong></div>

  return (
    <FormCard headingRef={headingRef} icon={headingRef && 'wallet'} title={recalculated ? 'Recalculated totals' : 'Totals'}>
      {rows('charges', 'Charge', totals.charges.map((row) => row.amount))}
      <p className="crm-sum-sub">{addRow('charges', 'charge', 'Add a charge')}</p>
      <div className="crm-sum-list">
        {line('Taxable value', totals.sub_total)}
        <div>
          <label htmlFor="order-gst-type">GST is for</label>
          <select id="order-gst-type" className="crm-select" style={{ width: 'auto' }} value={form.gst_type} onChange={(event) => amend(() => ({ gst_type: event.target.value }))}>
            {GST_TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
          </select>
        </div>
        {form.gst_type === 'Inter-State' ? line('IGST', totals.igst_total) : (
          <>{line('CGST', totals.cgst_total)}{form.gst_type === 'Union Territory' ? line('UTGST', totals.utgst_total) : line('SGST', totals.sgst_total)}</>
        )}
        {typed('cess', 'Cess', totals.cess_amount)}
        {shown.cess && <span className="crm-hint is-error">{shown.cess}</span>}
      </div>
      {rows('adjustments', 'Add or less', totals.adjustments)}
      <p className="crm-sum-sub">{addRow('adjustments', 'adjustment', 'Add or take off')}</p>
      <div className="crm-sum-list">
        <div>
          <label htmlFor="order-round-method">Rounding</label>
          <select id="order-round-method" className="crm-select" style={{ width: 'auto' }} value={form.round_method} onChange={(event) => amend(() => ({ round_method: event.target.value, round_off: null }))}>
            {ROUND_METHODS.map((method) => <option key={method.value} value={method.value}>{method.label}</option>)}
          </select>
        </div>
        {typed('round_off', 'Round off', totals.round_off)}
        {shown.round_off && <span className="crm-hint is-error">{shown.round_off}</span>}
        <div className="is-grand"><span>{recalculated ? 'Recalculated total' : 'Grand total'}</span><strong>{formatRupees(totals.total)}</strong></div>
        {shown.total && <span className="crm-hint is-error" role="alert">{shown.total}</span>}
      </div>
    </FormCard>
  )
}
