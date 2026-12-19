// /items/new and /items/:id.
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAccess } from '../../lib/access'
import { canBarcode, newSku } from '../../lib/barcode'
import {
  copyOf, DECIMALS, DESCRIPTION_MAX, formToItem, gstLabel, GST_RATES, ITEM_NAME_MAX, itemProblems, itemToForm, KINDS, newItem, pricesOf, SKU_MAX, unitLabel, workedOut,
} from '../../lib/itemRecord'
import { groupLabel } from '../../lib/ledgerRecord'
import { Icon } from '../../components/Icon'
import { SearchableSelect } from '../../components/SearchableSelect'
import { CheckToggle, Field, Segmented, Toast } from '../../components/crm/CrmUi'
import FormPage, { FormCard, FormLoading } from '../../components/crm/FormPage'
import DeleteRows from '../ledgers/DeleteRows'
import GroupDialog from '../ledgers/GroupDialog'
import { LEDGER_GROUPS } from '../ledgers/ledgerApi'
import QuickLedger from '../ledgers/QuickLedger'
import { errorText } from '../parties/partyApi'
import Barcode from './Barcode'
import ItemImages from './ItemImages'
import { deleteItems, fetchChoices, fetchItem, ITEM_GROUPS, saveImages, saveItem } from './itemApi'
import UnitDialog from './UnitDialog'

const HSN_SEARCH = 'https://services.gst.gov.in/services/searchhsnsac'
const byName = (a, b) => a.name.localeCompare(b.name)
const WITH_GST = [{ value: false, label: 'Without GST' }, { value: true, label: 'With GST' }]

export default function ItemForm() {
  const { id } = useParams()
  const { state } = useLocation()
  const navigate = useNavigate()
  const copyId = id ? null : state?.copyId
  const [loaded, setLoaded] = useState(null)
  const [error, setError] = useState('')
  const [again, setAgain] = useState(0)

  useEffect(() => {
    let cancelled = false
    setLoaded(null)
    setError('')
    // From the database, not from the list: saving replaces the whole item.
    Promise.all([fetchChoices(), id || copyId ? fetchItem(id || copyId) : null])
      .then(([choices, row]) => { if (!cancelled) setLoaded({ choices, row }) })
      .catch((problem) => { console.error(problem); if (!cancelled) setError(errorText(problem)) })
    return () => { cancelled = true }
  }, [id, copyId, again])

  if (!loaded) return <FormLoading title={id ? 'Edit item' : 'New item'} error={error} onRetry={() => setAgain(again + 1)} onBack={() => navigate('/items', { state: { back: true } })} />
  return <Form key={id || copyId || 'new'} choices={loaded.choices} item={id ? loaded.row : null} source={id ? null : loaded.row} />
}

function Form({ choices: loadedChoices, item, source }) {
  const { can } = useAccess()
  const navigate = useNavigate()
  const [choices, setChoices] = useState(loadedChoices)
  const { groups, units, ledgers } = choices
  const [record, setRecord] = useState(item)
  const [before, setBefore] = useState(() => (item ? itemToForm(item) : { ...itemToForm(null), ...newItem(loadedChoices) }))
  const [form, setForm] = useState(() => (source ? copyOf(itemToForm(source)) : before))
  const [files, setFiles] = useState([])
  const [removed, setRemoved] = useState([])
  const [sameText, setSameText] = useState(() => Boolean(form.name) && form.description === form.name)
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState({ title: '', text: '' })
  // { kind: 'group' | 'unit' | 'ledger', ... } while a window to add one is open.
  const [adding, setAdding] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [notice, setNotice] = useState('')
  const formRef = useRef(null)
  const nameRef = useRef(null)
  useEffect(() => { nameRef.current?.focus() }, [])

  const mayEdit = can(record ? 'items.edit' : 'items.create')
  const goods = form.kind === 'goods'
  const problems = itemProblems(form)
  const shown = tried ? problems : {}
  const unit = units.find((row) => row.id === form.unit_id)
  const second = units.find((row) => row.id === form.second_unit_id)
  const dirty = mayEdit && (files.length > 0 || removed.length > 0 || JSON.stringify(form) !== JSON.stringify(before))
  const put = (changes) => setForm((current) => ({ ...current, ...changes }))
  const putPrice = (index, changes) => setForm((current) => ({ ...current, prices: current.prices.map((price, at) => (at === index ? { ...price, ...changes } : price)) }))
  const back = (state) => navigate('/items', { state: { back: true, ...state } })

  async function save(another) {
    setTried(true)
    setError({ title: '', text: '' })
    if (Object.keys(problems).length) {
      // After the marks are drawn: the first one, top to bottom.
      setTimeout(() => formRef.current?.querySelector('[aria-invalid="true"], .has-error button')?.focus(), 0)
      return
    }
    setBusy(true)
    let saved
    try {
      saved = await saveItem(record?.id ?? null, formToItem(form))
    } catch (problem) {
      console.error(problem)
      setBusy(false)
      setError({ title: 'Could not save the item', text: errorText(problem) })
      return
    }
    // The images hang on the saved item, so each that fails is told on its own.
    const { images, failed } = await saveImages(saved, files, removed)
    setBusy(false)
    if (failed.length) {
      setRecord({ ...saved, item_images: images })
      setBefore(itemToForm(saved))
      setForm(itemToForm(saved))
      setFiles(files.filter(({ key }) => failed.some((one) => one.key === key)))
      setRemoved(failed.filter((one) => one.row).map((one) => one.row))
      setError({ title: 'The item is saved, but not every image', text: failed.map((one) => `${one.name}: ${errorText(one.error)}`).join(' ') })
      return
    }
    if (!another) {
      back({ notice: item ? 'Item saved' : `${saved.name} added` })
      return
    }
    // The next one is often of the same kind, in the same group.
    const next = { ...itemToForm(null), ...newItem(choices), kind: form.kind, group_id: form.group_id, unit_id: form.unit_id }
    setRecord(null)
    setBefore(next)
    setForm(next)
    setFiles([])
    setRemoved([])
    setSameText(false)
    setTried(false)
    setNotice(`${saved.name} added`)
    nameRef.current?.focus()
  }

  async function addLedger(nature, key) {
    setError({ title: '', text: '' })
    try {
      setAdding({ kind: 'ledger', nature, key, groups: await LEDGER_GROUPS.fetch() })
    } catch (problem) {
      setError({ title: 'Could not open the ledger window', text: errorText(problem) })
    }
  }

  /* ── Fields ───────────────────────────────────────────────────────────── */

  const text = (key, label, { hint, required, ...input } = {}) => (
    <Field label={label} htmlFor={`item-${key}`} required={required} hint={shown[key] || hint} hintTone={shown[key] ? 'error' : undefined}>
      <input id={`item-${key}`} className="crm-input" value={form[key]} autoComplete="off" aria-invalid={Boolean(shown[key])} onChange={(event) => put({ [key]: event.target.value })} {...input} />
    </Field>
  )
  const decimals = (key, label) => (
    <Field label={label} htmlFor={`item-${key}`}>
      <select id={`item-${key}`} className="crm-select" value={form[key]} onChange={(event) => put({ [key]: Number(event.target.value) })}>
        {DECIMALS.map((count) => <option key={count} value={count}>{count}</option>)}
      </select>
    </Field>
  )
  const pick = (key, label, options, { required, onAdd, addLabel, onPick = (value) => put({ [key]: value }) } = {}) => (
    <Field hint={shown[key]} hintTone="error">
      <div className="crm-with-add">
        <SearchableSelect label={label} required={required} value={form[key]} onChange={onPick} options={options} placeholder="Choose" hasError={Boolean(shown[key])} />
        {mayEdit && onAdd && <button type="button" className="crm-btn crm-btn--secondary" onClick={onAdd} aria-label={addLabel} title={addLabel}><Icon name="plus" size={16} /></button>}
      </div>
    </Field>
  )
  /** Which of the item's two units something is in. */
  const whichUnit = (key, label) => (
    <Field label={label} htmlFor={`item-${key}`}>
      <select id={`item-${key}`} className="crm-select" value={second && form[key] ? 'second' : 'first'} onChange={(event) => put({ [key]: event.target.value === 'second' })}>
        <option value="first">{unitLabel(unit) || 'Primary unit'}</option>
        {second && <option value="second">{unitLabel(second)}</option>}
      </select>
    </Field>
  )
  const unitOptions = units.map((row) => ({ value: row.id, label: unitLabel(row) }))
  const mayAddUnit = can('items.create')
  const mayAddLedger = can('ledgers.create') && can('ledgers.view')
  const ledgerOptions = (nature, chosen) => ledgers.filter((ledger) => ledger.nature === nature && (ledger.active || ledger.id === chosen)).map((ledger) => ({ value: ledger.id, label: ledger.name }))
  // A rate that came from elsewhere stays what it is until someone changes it.
  const rates = GST_RATES.some((rate) => rate.value === form.gst) || !form.gst ? GST_RATES : [...GST_RATES, { value: form.gst, label: gstLabel(form.gst) }]

  const prices = (index) => {
    const worked = index === 1 && form.second_prices_worked_out
    const values = worked ? workedOut(form) : form.prices[index]
    const name = index ? second : unit
    return (
      <div className="crm-grid crm-grid--3">
        {pricesOf(form.kind).map(({ key, discount, label }) => {
          const problem = shown[`${index}.${key}`] || shown[`${index}.${discount}`]
          const about = `${label} for ${name?.code || 'the primary unit'}`
          return (
            <Field key={key} label={label} htmlFor={`item-${index}-${key}`} hint={problem} hintTone="error">
              <div className="crm-price">
                <input id={`item-${index}-${key}`} className="crm-input" inputMode="decimal" autoComplete="off" maxLength={20} value={values[key]} readOnly={worked} aria-label={about}
                  aria-invalid={Boolean(shown[`${index}.${key}`])} onChange={(event) => putPrice(index, { [key]: event.target.value })} />
                <input className="crm-input" inputMode="decimal" autoComplete="off" maxLength={20} placeholder="Discount" value={values[discount]} readOnly={worked} aria-label={`Discount on ${about}`}
                  aria-invalid={Boolean(shown[`${index}.${discount}`])} onChange={(event) => putPrice(index, { [discount]: event.target.value })} />
                <select className="crm-select" aria-label={`Discount on ${about} in rupees or percent`} value={values[`${discount}_percent`] ? '%' : '₹'} disabled={worked} onChange={(event) => putPrice(index, { [`${discount}_percent`]: event.target.value === '%' })}>
                  <option>₹</option><option>%</option>
                </select>
              </div>
            </Field>
          )
        })}
      </div>
    )
  }

  return (
    <>
      <FormPage className="record-editor item-editor" title={record ? (mayEdit ? 'Edit item' : 'Item') : 'New item'} subtitle={record?.name} formRef={formRef} onBack={() => back()} onSave={save} canRepeat={!record} dirty={dirty} busy={busy} readOnly={!mayEdit}
        onDelete={record && can('items.delete') ? () => setDeleting(true) : null} error={error.text} errorTitle={error.title} problems={Object.keys(shown).length}>
        <FormCard title="Item details" icon="items">
          <div className="crm-grid crm-grid--3">
            {text('name', goods ? 'Item name' : 'Service name', {
              required: true, ref: nameRef, maxLength: ITEM_NAME_MAX,
              onChange: (event) => put({ name: event.target.value, ...(sameText ? { description: event.target.value } : {}) }),
            })}
            {pick('group_id', 'Item category', groups.map((row) => ({ value: row.id, label: groupLabel(groups, row.id) })), { required: true, onAdd: mayAddUnit ? () => setAdding({ kind: 'group' }) : null, addLabel: 'Add a category' })}
            <Field label="Item type"><Segmented label="Item type" value={form.kind} options={KINDS} onChange={(kind) => put({ kind })} /></Field>
          </div>
          <div className="crm-grid crm-grid--3">
            {pick('unit_id', 'Primary unit', unitOptions, { required: true, onAdd: mayAddUnit ? () => setAdding({ kind: 'unit', key: 'unit_id' }) : null, addLabel: 'Add a primary unit' })}
            {pick('second_unit_id', 'Secondary unit', [{ value: null, label: 'None' }, ...unitOptions], {
              onAdd: mayAddUnit ? () => setAdding({ kind: 'unit', key: 'second_unit_id' }) : null, addLabel: 'Add a secondary unit', onPick: pickSecond,
            })}
            {decimals('quantity_decimals', 'Decimal places for quantity')}
          </div>
          {second && (
            <Field label="Conversion rate" htmlFor="item-unit_parts" hint={shown.conversion || 'How many of each make the same amount.'} hintTone={shown.conversion ? 'error' : undefined}>
              <div className="crm-conversion">
                <input id="item-unit_parts" className="crm-input" inputMode="decimal" autoComplete="off" maxLength={20} value={form.unit_parts} aria-invalid={Boolean(shown.conversion)} onChange={(event) => put({ unit_parts: event.target.value })} />
                <span>{unit?.code || 'primary'} =</span>
                <input className="crm-input" inputMode="decimal" autoComplete="off" maxLength={20} value={form.second_unit_parts} aria-label={`How many ${second.code}`} aria-invalid={Boolean(shown.conversion)} onChange={(event) => put({ second_unit_parts: event.target.value })} />
                <span>{second.code}</span>
              </div>
            </Field>
          )}
          <Field label="Description" htmlFor="item-description" hint={shown.description} hintTone="error">
            <textarea id="item-description" className="crm-input crm-textarea" rows={3} value={form.description} maxLength={DESCRIPTION_MAX} readOnly={sameText} aria-invalid={Boolean(shown.description)} onChange={(event) => put({ description: event.target.value })} />
          </Field>
          <div className="crm-form-add">
            <CheckToggle checked={sameText} onChange={(on) => { setSameText(on); if (on) put({ description: form.name }) }}>Same as the name</CheckToggle>
            <CheckToggle checked={form.active} onChange={(active) => put({ active })}>Active</CheckToggle>
          </div>
        </FormCard>

        <div className="item-extras">
          {goods && (
            <FormCard title="SKU and reorder level" icon="listNumber">
              <div className="crm-grid crm-grid--3">
                <Field label="SKU" htmlFor="item-sku" hint={shown.sku || (form.sku.trim() && !canBarcode(form.sku.trim()) ? 'A barcode takes plain letters, digits and signs only.' : null)} hintTone={shown.sku ? 'error' : undefined}>
                  <div className="crm-with-text">
                    <input id="item-sku" className="crm-input" value={form.sku} maxLength={SKU_MAX} autoComplete="off" aria-invalid={Boolean(shown.sku)} onChange={(event) => put({ sku: event.target.value })} />
                    {mayEdit && <button type="button" className="crm-btn crm-btn--secondary" onClick={() => put({ sku: newSku() })}>Generate</button>}
                  </div>
                </Field>
                {form.has_reorder && text('reorder_level', 'Re-order level', { inputMode: 'decimal', maxLength: 20, required: true })}
                {form.has_reorder && whichUnit('reorder_in_second', 'Re-order unit')}
              </div>
              {form.sku.trim() && canBarcode(form.sku.trim()) && <div className="crm-form-add"><Barcode text={form.sku.trim()} /></div>}
              <div className="crm-form-add"><CheckToggle checked={form.has_reorder} onChange={(has_reorder) => put({ has_reorder })}>Set a re-order level</CheckToggle></div>
            </FormCard>
          )}

          {(goods || record?.item_images?.length > 0) && (
            <FormCard title="Images" icon="paperclip">
              <ItemImages saved={(record?.item_images || []).filter((row) => !removed.some((gone) => gone.id === row.id))} files={files} readOnly={!mayEdit}
                onAdd={(added, gone) => { setFiles((current) => [...(added[0].isMain ? current.filter((one) => !one.isMain) : current), ...added]); if (gone) setRemoved((current) => [...current, gone]) }}
                onRemoveFile={(key) => setFiles((current) => current.filter((one) => one.key !== key))} onRemoveSaved={(row) => setRemoved((current) => [...current, row])} />
            </FormCard>
          )}
        </div>

        <FormCard title="GST details" icon="receipt">
          <div className="crm-form-add"><CheckToggle checked={form.gst_applicable} onChange={(gst_applicable) => put({ gst_applicable })}>GST is applicable</CheckToggle></div>
          {form.gst_applicable && (
            <div className="crm-grid crm-grid--4">
              <Field label="GST rate" htmlFor="item-gst" required hint={shown.gst} hintTone="error">
                <select id="item-gst" className="crm-select" value={form.gst} aria-invalid={Boolean(shown.gst)} onChange={(event) => put({ gst: event.target.value })}>
                  <option value="">Choose</option>
                  {rates.map((rate) => <option key={rate.value} value={rate.value}>{rate.label}</option>)}
                </select>
              </Field>
              <Field label={goods ? 'HSN code' : 'SAC code'} htmlFor="item-hsn_code" hint={shown.hsn_code || <a className="crm-link" href={HSN_SEARCH} target="_blank" rel="noreferrer">Search on the GST site</a>} hintTone={shown.hsn_code ? 'error' : undefined}>
                <input id="item-hsn_code" className="crm-input" inputMode="numeric" value={form.hsn_code} maxLength={8} autoComplete="off" aria-invalid={Boolean(shown.hsn_code)} onChange={(event) => put({ hsn_code: event.target.value.trim() })} />
              </Field>
              {text('cess_rate', 'GST cess rate (%)', { inputMode: 'decimal', maxLength: 8 })}
              <Field label="Reverse charge (RCM)">
                <Segmented label="Reverse charge" value={form.reverse_charge} options={[{ value: false, label: 'No' }, { value: true, label: 'Yes' }]} onChange={(reverse_charge) => put({ reverse_charge })} />
              </Field>
            </div>
          )}
        </FormCard>

        <FormCard title="Pricing" icon="wallet">
          <div className="crm-grid crm-grid--3">
            <Field label="Sale price is"><Segmented label="Sale price is" value={form.sale_with_gst} options={WITH_GST} onChange={(sale_with_gst) => put({ sale_with_gst })} /></Field>
            <Field label="Purchase price is"><Segmented label="Purchase price is" value={form.purchase_with_gst} options={WITH_GST} onChange={(purchase_with_gst) => put({ purchase_with_gst })} /></Field>
            {decimals('rate_decimals', 'Decimal places for rate')}
          </div>
          <h3 className="crm-unit-title">{second ? `For 1 ${unitLabel(unit) || 'primary unit'}` : unitLabel(unit)}</h3>
          {prices(0)}
          {second && (
            <>
              <div className="crm-unit-title"><h3>For 1 {unitLabel(second)}</h3><CheckToggle checked={form.second_prices_worked_out} onChange={workOut}>Work out from the primary unit</CheckToggle></div>
              {prices(1)}
            </>
          )}
        </FormCard>

        <FormCard title="Sale and purchase ledgers" icon="ledgers">
          <div className="crm-grid crm-grid--4">
            {pick('income_ledger_id', 'Income ledger', ledgerOptions('income', form.income_ledger_id), { required: true, onAdd: mayAddLedger ? () => addLedger('income', 'income_ledger_id') : null, addLabel: 'Add an income ledger' })}
            {whichUnit('income_in_second', 'Unit when selling')}
            {pick('expense_ledger_id', 'Expense ledger', ledgerOptions('expense', form.expense_ledger_id), { required: true, onAdd: mayAddLedger ? () => addLedger('expense', 'expense_ledger_id') : null, addLabel: 'Add an expense ledger' })}
            {whichUnit('expense_in_second', 'Unit when buying')}
          </div>
        </FormCard>

        {goods && (
          <FormCard title="Opening stock" icon="items">
            <div className="crm-grid crm-grid--4">
              {whichUnit('opening_in_second', 'Quantity unit')}
              {text('opening_quantity', 'Quantity', { inputMode: 'decimal', maxLength: 20 })}
              {text('opening_rate', 'Rate (₹)', { inputMode: 'decimal', maxLength: 20 })}
              <Field label="Rate is"><Segmented label="Rate is" value={form.opening_with_gst} options={WITH_GST} onChange={(opening_with_gst) => put({ opening_with_gst })} /></Field>
            </div>
          </FormCard>
        )}
      </FormPage>

      {adding?.kind === 'group' && (
        <GroupDialog of={ITEM_GROUPS} groups={groups} parentId={form.group_id} onClose={() => setAdding(null)}
          onSaved={(saved) => { setChoices({ ...choices, groups: [...groups, saved].sort(byName) }); put({ group_id: saved.id }); setAdding(null) }} />
      )}
      {adding?.kind === 'unit' && (
        <UnitDialog units={units} onClose={() => setAdding(null)}
          onSaved={(saved) => {
            setChoices({ ...choices, units: [...units, saved].sort(byName) })
            if (adding.key === 'second_unit_id') pickSecond(saved.id)
            else put({ unit_id: saved.id })
            setAdding(null)
          }} />
      )}
      {adding?.kind === 'ledger' && (
        <QuickLedger groups={adding.groups} roots={[adding.nature]} onClose={() => setAdding(null)}
          onSaved={(saved) => { setChoices({ ...choices, ledgers: [...ledgers, { id: saved.id, name: saved.name, nature: adding.nature, active: true }].sort(byName) }); put({ [adding.key]: saved.id }); setAdding(null) }} />
      )}
      {deleting && <DeleteRows noun="item" rows={[record]} remove={deleteItems} onClose={() => setDeleting(false)} onDeleted={(ids) => { if (ids.length) back({ notice: 'Item deleted' }) }} />}
      <Toast message={notice} onDone={() => setNotice('')} />
    </>
  )

  /** A first second unit starts as one to one, with its prices worked out. */
  function pickSecond(id) {
    setForm((current) => ({
      ...current, second_unit_id: id,
      ...(id && !current.second_unit_id ? { unit_parts: current.unit_parts || '1', second_unit_parts: current.second_unit_parts || '1', second_prices_worked_out: true } : {}),
    }))
  }
  /** Turned off, what was worked out stays in the fields to start from. */
  function workOut(on) {
    if (!on) putPrice(1, workedOut(form))
    put({ second_prices_worked_out: on })
  }
}
