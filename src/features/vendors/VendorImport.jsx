import { VENDOR_SHEET } from '../../lib/vendorSheet'
import PartyImport from '../parties/PartyImport'

export default function VendorImport({ catalog, ...props }) {
  return <PartyImport sheet={VENDOR_SHEET} context={catalog} {...props} />
}
