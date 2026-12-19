// Display metadata only. Sidebar filters destinations through canOpen.
// Keep related indexes together even if some destinations are unavailable.
export const workAreas = [
  {
    label: 'Sales',
    items: [
      { to: '/clients', label: 'Clients', icon: 'clients' },
      { to: '/leads', label: 'Leads', icon: 'leads' },
      { to: '/quotes', label: 'Estimates and quotes', icon: 'quote' },
      { to: '/sales-orders', label: 'Sales orders', icon: 'cart' },
      { to: '/invoices', label: 'Invoices', icon: 'invoice' },
    ],
  },
  {
    label: 'Purchasing',
    items: [
      { to: '/vendors', label: 'Vendors', icon: 'vendors' },
      { to: '/purchase-orders', label: 'Purchase orders', icon: 'bag' },
      { to: '/items', label: 'Items', icon: 'items' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { to: '/ledgers', label: 'Ledgers', icon: 'ledgers' },
      { to: '/receipts', label: 'Receipts', icon: 'receipt' },
      { to: '/payments', label: 'Payments', icon: 'wallet' },
      { to: '/journals', label: 'Journals', icon: 'journal' },
    ],
  },
]

export const adminItems = [
  { to: '/users', label: 'Users', icon: 'users' },
  { to: '/settings', label: 'Settings', icon: 'settings' },
]

export const channels = [
  {
    to: '/whatsapp', label: 'WhatsApp', icon: 'whatsapp',
    items: [
      { to: '/whatsapp', label: 'Dashboard', icon: 'pulse', end: true },
      { to: '/whatsapp/inbox', label: 'Inbox', icon: 'inbox' },
      { to: '/whatsapp/contacts', label: 'Contacts', icon: 'contacts' },
      { to: '/whatsapp/campaigns', label: 'Campaigns', icon: 'megaphone' },
      { to: '/whatsapp/templates', label: 'Templates', icon: 'template' },
    ],
  },
  {
    to: '/email', label: 'Email', icon: 'mail',
    items: [
      { to: '/email', label: 'Overview', icon: 'pulse', end: true },
      { to: '/email/inbox', label: 'Inbox', icon: 'inbox' },
      { to: '/email/campaigns', label: 'Campaigns', icon: 'megaphone' },
      { to: '/email/templates', label: 'Templates', icon: 'template' },
      { to: '/email/consent', label: 'Consent', icon: 'consent' },
      { to: '/email/analytics', label: 'Analytics', icon: 'trend' },
      { to: '/email/settings', label: 'Settings', icon: 'settings' },
    ],
  },
]

const destinations = [
  ...workAreas.flatMap(area => area.items),
  ...adminItems,
  ...channels.flatMap(channel => channel.items.filter(item => !item.end)),
  ...channels,
  { to: '/item-groups', icon: 'groups' },
  { to: '/ledger-groups', icon: 'groups' },
  { to: '/item-units', icon: 'ruler' },
]

export function pageIcon(pathname) {
  return destinations.find(({ to }) => pathname === to || pathname.startsWith(to + '/'))?.icon
}
