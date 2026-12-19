// Count before applying the selected view. Other filters still narrow every count.
export function countViews(rows, valueOf) {
  const counts = { '': rows.length }
  for (const row of rows) {
    const key = valueOf(row)
    counts[key] = (counts[key] || 0) + 1
  }
  return counts
}
