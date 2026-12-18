const plain = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Whether the post office knows this PIN code in this city: [words, tone] for AddressFields. */
export async function checkPin(pincode, city) {
  try {
    const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`PIN lookup failed: ${response.status}`)
    const offices = (await response.json())?.[0]?.PostOffice || []
    if (!offices.length) return ['PIN code not found. Check it for a typo.', 'warn']
    const wanted = plain(city)
    const known = offices.flatMap((office) => [plain(office.Name), plain(office.District)]).filter(Boolean)
    return known.some((place) => place.includes(wanted) || wanted.includes(place))
      ? ['The PIN code matches the city.', 'ok'] : [`This PIN code does not seem to be in ${city.trim()}.`, 'warn']
  } catch {
    return ['Could not check the PIN code right now. You can still save.']
  }
}
