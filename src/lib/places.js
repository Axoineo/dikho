import { Country, State } from 'country-state-city'

/** "GJ" → "Gujarat"; '' for a code that is no Indian state. */
export function indianStateName(isoCode) {
  return State.getStateByCodeAndCountry(isoCode, 'IN')?.name || ''
}

const letters = (text) => String(text ?? '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '')
// Older names and number plate codes that people still write.
const ALSO = {
  orissa: 'OR', od: 'OR', pondicherry: 'PY', uttaranchal: 'UT', uk: 'UT', cg: 'CT', ts: 'TG',
  newdelhi: 'DL', nctofdelhi: 'DL', dadraandnagarhaveli: 'DH', damananddiu: 'DH',
}

/** "GUJARAT", "24-Gujarat" or "GJ" → "Gujarat"; '' when it names no Indian state. Only for Indian addresses: "GA" is also Georgia. */
export function indianStateNamed(text) {
  const wanted = letters(text)
  return State.getStatesOfCountry('IN').find(({ isoCode, name }) => letters(name) === wanted
    || isoCode.toLowerCase() === wanted || ALSO[wanted] === isoCode)?.name || ''
}

/** "India" → "IN"; null for a name that is no country. */
export function countryCode(name) {
  const wanted = letters(name)
  return (wanted && Country.getAllCountries().find((item) => letters(item.name) === wanted)?.isoCode) || null
}
