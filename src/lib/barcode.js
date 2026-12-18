// Code 128 barcodes (set B: letters, digits and signs), drawn as SVG without a library.
// Each entry is the widths of bar, space, bar, space, bar, space; the last one is the stop.
const WIDTHS = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 '
  + '223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 '
  + '112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 '
  + '311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 '
  + '122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 '
  + '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112').split(' ')
const START_B = 104
const STOP = 106

/** Whether a scanner's alphabet has every character: plain letters, digits and signs. */
export const canBarcode = (text) => /^[ -~]+$/.test(String(text || ''))

/** The symbols of a text, from start to stop, with the check symbol. */
export function code128(text) {
  if (!canBarcode(text)) throw new Error('A barcode takes plain letters, digits and signs only.')
  const values = [...text].map((character) => character.charCodeAt(0) - 32)
  const check = values.reduce((sum, value, index) => sum + value * (index + 1), START_B) % 103
  return [START_B, ...values, check, STOP]
}

/** One path for all bars, in modules: { path, width }, with the quiet zone either side. */
export function barcodeShape(text, height = 40) {
  const QUIET = 10
  let x = QUIET
  let path = ''
  for (const symbol of code128(text)) {
    [...WIDTHS[symbol]].forEach((width, index) => {
      if (index % 2 === 0) path += `M${x} 0h${width}v${height}h-${width}z`
      x += Number(width)
    })
  }
  return { path, width: x + QUIET, height }
}

/** A SKU nobody typed: 12 digits, the first not zero, so Excel keeps all of them. */
export function newSku(taken = []) {
  const used = new Set(taken)
  for (;;) {
    const [first, ...rest] = crypto.getRandomValues(new Uint8Array(12))
    const sku = `${(first % 9) + 1}${rest.map((byte) => byte % 10).join('')}`
    if (!used.has(sku)) return sku
  }
}
