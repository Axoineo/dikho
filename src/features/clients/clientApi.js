import { supabase } from '../../lib/supabase'

/** How many sales orders name this client (they hold the name, not a link). */
export async function countOrdersOf(companyName) {
  const { count } = await supabase.from('salesorder').select('id', { count: 'exact', head: true })
    .eq('company', companyName).is('vendor_address_id', null)
  return count || 0
}
