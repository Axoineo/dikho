// Search text for PostgREST's `or=(column.ilike.value,...)`, where a comma or a
// bracket in the value would end it early and % or _ would match anything.

/** LIKE has three special characters; a backslash makes each one plain. */
export function escapeLike(text) {
  return String(text ?? '').replace(/[\\%_]/g, '\\$&')
}

/** An `or` filter: any of `columns` contains `text`, exactly as it was typed. */
export function containsAny(columns, text) {
  const value = `"%${escapeLike(text).replace(/["\\]/g, '\\$&')}%"`
  return columns.map((column) => `${column}.ilike.${value}`).join(',')
}
