import { CLIENT_SHEET } from '../../lib/clientSheet'
import PartyImport from '../parties/PartyImport'

const NOTHING_MORE = {}

export default function ClientImport(props) {
  return <PartyImport sheet={CLIENT_SHEET} context={NOTHING_MORE} {...props} />
}
