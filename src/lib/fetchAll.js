const CHUNK = 1000
const MAX_ROWS = 50000

/**
 * Every row of a list. PostgREST caps rows per response, so this pages until a
 * request comes back empty rather than trusting one request to return everything.
 * `buildRequest(from, to)` makes one page's request; `noun` names the rows.
 */
export async function fetchAll(buildRequest, noun) {
  const rows = []
  for (;;) {
    const { data, error } = await buildRequest(rows.length, rows.length + CHUNK - 1)
    if (error) throw error
    if (!data || data.length === 0) return rows
    rows.push(...data)
    if (rows.length >= MAX_ROWS) {
      throw new Error(`This matches over ${MAX_ROWS.toLocaleString()} ${noun}. Narrow the filters and try again.`)
    }
  }
}
