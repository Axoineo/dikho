import GroupsPage from '../ledgers/GroupsPage'
import { ITEM_GROUPS } from './itemApi'

export default function ItemGroupsPage() {
  return <GroupsPage of={ITEM_GROUPS} />
}
