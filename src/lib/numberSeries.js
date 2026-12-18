// How documents are numbered: prefix, number, suffix. The rules are the database's
// (supabase/migrations/20261217230000_number_series.sql); this is their half for the forms.
import { financialYear } from './voucherRecord.js'

export const DOCUMENTS = [
  { key: 'sales_order', label: 'Sales orders', one: 'sales order' },
  { key: 'purchase_order', label: 'Purchase orders', one: 'purchase order' },
  { key: 'sales_invoice', label: 'Invoices', one: 'invoice' },
  { key: 'quote', label: 'Estimates and quotes', one: 'quote' },
]

// As in HisabKitab, in its order.
export const METHODS = [
  { value: 'manual', label: 'Manual', hint: 'You type every number.' },
  { value: 'automatic', label: 'Automatic', hint: 'The next number is filled in and cannot be changed.' },
  { value: 'automatic_override', label: 'Automatic, can be changed', hint: 'The next number is filled in. You can type another one.' },
  { value: 'automatic_multi_user', label: 'Automatic for several users', hint: 'The number is given when the document is saved, so it is not shown before.' },
]
export const methodLabel = (method) => METHODS.find((item) => item.value === method)?.label || method

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const two = (number) => String(number % 100).padStart(2, '0')

/** What a prefix or suffix can fill in from the order's date. */
const PARTS = {
  '{FY}': { label: 'Financial year', fill: (date) => `${two(financialYear(date))}-${two(financialYear(date) + 1)}` },
  '{FULLFY}': { label: 'Financial year in full', fill: (date) => `${financialYear(date)}-${financialYear(date) + 1}` },
  '{MMM}': { label: 'Month', fill: (date) => MONTHS[Number(date.slice(5, 7)) - 1] },
  '{MM}': { label: 'Month number', fill: (date) => date.slice(5, 7) },
  '{YY}': { label: 'Year', fill: (date) => date.slice(2, 4) },
  '{YYYY}': { label: 'Year in full', fill: (date) => date.slice(0, 4) },
}
export const partChoices = (date) => Object.entries(PARTS).map(([code, { label, fill }]) => ({ code, label: `${label} (${fill(date)})` }))

export const seriesText = (text, date) => String(text || '').replace(/\{[A-Z]+\}/g, (code) => PARTS[code]?.fill(date) ?? code)

/** The first number of a series, as it would be printed for a date. Nobody knows a typed one before. */
export const firstNumber = (series, date) => `${seriesText(series.prefix, date)}${series.method === 'manual' ? '…' : series.start_number}${seriesText(series.suffix, date)}`

export const SERIES_NAME_MAX = 50
export const AFFIX_MAX = 40

export const newSeries = (document) => ({ document, name: '', method: 'automatic_override', start_number: '1', restart_yearly: true, prefix: '', suffix: '' })
export const seriesToForm = ({ document, name, method, start_number, restart_yearly, prefix, suffix }) => ({ document, name, method, start_number, restart_yearly, prefix, suffix })

const nameKey = (name) => name.replace(/\s+/g, ' ').trim().toLowerCase()
const unknownPart = (text) => /[{}]/.test(text.replace(/\{(FY|FULLFY|MMM|MM|YY|YYYY)\}/g, ''))

/** { field: what is wrong }. `others` are the series of every document. */
export function seriesProblems(form, others = [], id = null) {
  const found = {}
  if (!form.name.trim()) found.name = 'Enter the series name.'
  else if (others.some((row) => row.document === form.document && row.id !== id && nameKey(row.name) === nameKey(form.name))) found.name = 'A series with this name already exists.'
  if (!/^\d{1,12}$/.test(form.start_number.trim())) found.start_number = 'Use up to 12 digits.'
  for (const key of ['prefix', 'suffix']) if (unknownPart(form[key])) found[key] = 'Use { and } only for the parts you can insert.'
  return found
}

export const formToSeries = (form) => ({ ...form, name: form.name.replace(/\s+/g, ' ').trim(), start_number: form.start_number.trim() })

/** Is the number given out by the database, so that nobody types it? */
export const isGiven = (series) => ['automatic', 'automatic_multi_user'].includes(series?.method)

/** What is wrong with the number of a new order, or ''. */
export function numberProblem(series, body) {
  if (!series || isGiven(series)) return ''
  const typed = (body || '').trim()
  if (series.method === 'manual') return typed ? '' : 'Enter the number.'
  return !typed || /^\d{1,12}$/.test(typed) ? '' : 'Use up to 12 digits. The text before and after belongs to the series.'
}
