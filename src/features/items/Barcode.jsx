import { barcodeShape } from '../../lib/barcode'

/** A barcode, black on white in either theme: a scanner reads it from the screen too. */
export default function Barcode({ text }) {
  const { path, width, height } = barcodeShape(text)
  return (
    <svg className="crm-barcode" viewBox={`0 0 ${width} ${height + 8}`} style={{ aspectRatio: `${width} / ${height + 8}` }} role="img" aria-label={`Barcode ${text}`} preserveAspectRatio="none">
      <rect width={width} height={height + 8} fill="#fff" />
      <path d={path} transform="translate(0 4)" fill="#000" shapeRendering="crispEdges" />
    </svg>
  )
}
