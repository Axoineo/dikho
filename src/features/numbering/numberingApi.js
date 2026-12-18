// Number series. Row rules in 20261217230000_number_series.sql decide who may do what;
// the database gives out the number when an order is saved.
import { supabase } from '../../lib/supabase'
import { one, removeEach, saveRow } from '../ledgers/ledgerApi'

export const fetchSeries = () => one(supabase.from('number_series').select('*').order('document').order('is_default', { ascending: false }).order('name'))
export function saveSeries(id, values) {
  const { document, ...rest } = values
  return saveRow('number_series', id, id ? rest : { document, ...rest }, 'This series was removed, or you may not change it.')
}
export const deleteSeries = (rows) => removeEach('number_series', rows)

/** { prefix, body, suffix } of the next order. Nothing is reserved. */
export const nextNumber = (series, date) => one(supabase.rpc('next_order_number', { p_series: series, p_date: date || null }))
