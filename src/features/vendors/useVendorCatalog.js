import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchAll } from '../../lib/fetchAll'
import { supabase } from '../../lib/supabase'
import { errorText } from '../parties/partyApi'

const NOTHING = { media: [], subMedia: [], facets: [] }
// select('*') so this works with or without the `hidden` column.
const named = (table) => fetchAll((from, to) => supabase.from(table).select('*').order('name').order('id').range(from, to), 'media')
const places = () => fetchAll((from, to) => supabase.from('vendor_addresses').select('state,city,country').order('id').range(from, to), 'places')

/**
 * What vendors are sorted by: { media, subMedia }, and with `withPlaces` also `facets`,
 * the place of every vendor address. `ready` once the answer is there, `error` when it is
 * not coming. `reload()` after a change that may have brought a new place.
 */
export function useVendorCatalog({ withPlaces = false } = {}) {
  const [answer, setAnswer] = useState({ ...NOTHING, ready: false, error: '' })
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let stale = false
    Promise.all([named('media'), named('sub_media'), withPlaces ? places() : []]).then(
      ([media, subMedia, facets]) => { if (!stale) setAnswer({ media, subMedia, facets, ready: true, error: '' }) },
      (problem) => {
        console.error(problem)
        if (!stale) setAnswer((current) => ({ ...current, ready: true, error: errorText(problem) }))
      },
    )
    return () => { stale = true }
  }, [withPlaces, again])
  const reload = useCallback(() => setAgain((count) => count + 1), [])
  return useMemo(() => ({ ...answer, reload }), [answer, reload])
}
