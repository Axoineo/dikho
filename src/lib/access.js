import { createContext, useContext } from 'react'

// The signed-in person's access, as public.my_access() returned it on load:
// { status, user_id, session_id, full_name, system_role, developer_level,
//   theme, permissions: { 'clients.view': 'all', 'sales_orders.view': 'own', ... } }
//
// Everything here decides what to SHOW. It is not a security boundary: the
// database (RLS) and the API Worker check the same permissions on every
// request, so a hidden button that is forced back into the page still fails.
// See docs/decisions/0007-user-management-and-permissions.md.
export const AccessContext = createContext(null)

export function hasPermission(access, key) {
  const scope = access?.permissions?.[key]
  return typeof scope === 'string' && scope !== 'none'
}

/** 'own' | 'team' | 'department' | 'all' | 'none' */
export function scopeOf(access, key) {
  return access?.permissions?.[key] ?? 'none'
}

export function hasAny(access, keys) {
  return keys.some((key) => hasPermission(access, key))
}

// Mirrors staff_rank() in the database, only to decide what to show: the
// server applies the real rule (la_can_help in
// supabase/migrations/20261008040426_live_assist_peer_help.sql).
export function staffRank(role, developerLevel) {
  if (role === 'owner') return 40
  if (developerLevel) return 30
  if (role === 'admin') return 20
  if (role === 'manager') return 10
  return 0
}

/** Whether to offer Live Assist with this person: at your level or below. */
export function canAssist(access, member) {
  if (!access || !member || member.user_id === access.user_id) return false
  return hasPermission(access, 'live_assist.use')
    && staffRank(access.system_role, access.developer_level) >= staffRank(member.system_role, member.developer_level)
}

export function useAccess() {
  const access = useContext(AccessContext)
  return {
    access,
    can: (key) => hasPermission(access, key),
    canAny: (...keys) => hasAny(access, keys),
    scope: (key) => scopeOf(access, key),
  }
}

// The Email Hub ships behind a build flag: navigation and routes exist only
// in builds with VITE_EMAIL_HUB=true. Not a security boundary (VITE_ values are
// public): the API refuses the module unless the Worker has
// EMAIL_HUB_ENABLED=true, and every mailbox needs its own membership.
export const EMAIL_HUB_BUILD = import.meta.env.VITE_EMAIL_HUB === 'true'

// What each page needs (any one of the listed permissions). Sidebar entries,
// route guards and the default landing page all read this one table.
export const PAGE_ACCESS = [
  { path: '/clients', section: 'clients', any: ['clients.view'] },
  { path: '/leads', section: 'leads', any: ['leads.view'] },
  { path: '/vendors', section: 'vendors', any: ['vendors.view'] },
  { path: '/sales-orders', section: 'sales-orders', any: ['sales_orders.view'] },
  { path: '/purchase-orders', section: 'purchase-orders', any: ['purchase_orders.view'] },
  { path: '/items', section: 'items', any: ['items.view'] },
  { path: '/item-groups', section: 'items', any: ['items.view'] },
  { path: '/item-units', section: 'items', any: ['items.view'] },
  { path: '/ledgers', section: 'ledgers', any: ['ledgers.view'] },
  { path: '/ledger-groups', section: 'ledgers', any: ['ledgers.view'] },
  { path: '/receipts', section: 'receipts', any: ['payments.view'] },
  { path: '/payments', section: 'payments', any: ['payments.view'] },
  { path: '/journals', section: 'journals', any: ['journals.view'] },
  { path: '/invoices', section: 'invoices', any: ['invoices.view'] },
  { path: '/quotes', section: 'quotes', any: ['quotes.view'] },
  { path: '/advance-payments', section: 'payments', any: ['payments.view'] },
  { path: '/payment-receipts', section: 'payments', any: ['payments.view'] },
  { path: '/payment-requests', section: 'payments', any: ['payments.view'] },
  { path: '/courier', section: 'courier', any: ['sales_orders.view', 'purchase_orders.view'] },
  { path: '/whatsapp/inbox', section: 'whatsapp-inbox', any: ['inbox.view'] },
  { path: '/whatsapp/contacts', section: 'whatsapp-contacts', any: ['wa_contacts.view'] },
  { path: '/whatsapp/campaigns', section: 'whatsapp-campaigns', any: ['campaigns.view', 'campaigns.send'] },
  { path: '/whatsapp/templates', section: 'whatsapp-templates', any: ['wa_templates.view', 'campaigns.view'] },
  { path: '/whatsapp', section: 'whatsapp', any: ['campaigns.view', 'campaigns.send'], exact: true },
  { path: '/email/inbox', section: 'email-inbox', any: ['email_inbox.view'] },
  { path: '/email/settings', section: 'email-settings', any: ['email_inbox.view', 'email_mailboxes.manage'] },
  { path: '/email/connect', section: 'email-settings', any: ['email_inbox.view', 'email_mailboxes.manage'] },
  { path: '/email/campaigns', section: 'email-campaigns', any: ['email_campaigns.view', 'email_campaigns.create', 'email_campaigns.approve'] },
  { path: '/email/templates', section: 'email-templates', any: ['email_templates.manage', 'email_campaigns.create', 'email_campaigns.view'] },
  { path: '/email/consent', section: 'email-consent', any: ['email_consent.manage', 'email_campaigns.create'] },
  { path: '/email/analytics', section: 'email-analytics', any: ['email_campaigns.view', 'email_campaigns.approve'] },
  { path: '/email', section: 'email', any: ['email_inbox.view', 'email_mailboxes.manage', 'email_campaigns.view', 'email_campaigns.create', 'email_campaigns.approve'], exact: true },
  { path: '/users', section: 'users', any: ['users.view'] },
  { path: '/dashboard', section: 'dashboard', any: [] },
  { path: '/settings', section: 'settings', any: [] },
]

export function pageFor(pathname) {
  return PAGE_ACCESS.find((page) => (page.exact
    ? pathname === page.path
    : pathname === page.path || pathname.startsWith(`${page.path}/`)))
}

export function canOpen(access, path) {
  // Your own profile (sessions, what you can do) needs no users.* permission.
  if (access?.user_id && path === `/users/${access.user_id}`) return true
  const page = pageFor(path)
  if (!page) return true
  return page.any.length === 0 || hasAny(access, page.any)
}

// Where to land after sign-in or when a page is out of reach: the first page
// in the sidebar's order this person may open. No placeholder pages (see
// Sidebar.jsx): landing on "This section will be added next." is a dead end,
// and Settings is a better fallback.
const LANDING_ORDER = ['/clients', '/sales-orders', '/purchase-orders', '/vendors', '/leads', '/whatsapp/inbox', '/whatsapp', '/users']
export function landingPath(access) {
  return LANDING_ORDER.find((path) => canOpen(access, path)) ?? '/settings'
}

// Short route key for the activity heartbeat ("which section are they in").
// Never the full URL: ids in paths would leak which record is open.
export function sectionFor(pathname) {
  return pageFor(pathname)?.section ?? null
}

export const SECTION_LABELS = {
  clients: 'Clients', leads: 'Leads', vendors: 'Vendors', 'sales-orders': 'Sales orders',
  'purchase-orders': 'Purchase orders', items: 'Items', ledgers: 'Ledgers', receipts: 'Receipts', journals: 'Journals', invoices: 'Invoices', quotes: 'Estimates and quotes', payments: 'Payments', courier: 'Document courier',
  whatsapp: 'WhatsApp overview', 'whatsapp-inbox': 'WhatsApp inbox', 'whatsapp-contacts': 'WhatsApp contacts',
  'whatsapp-campaigns': 'WhatsApp campaigns', 'whatsapp-templates': 'WhatsApp templates', users: 'Users',
  email: 'Email overview', 'email-inbox': 'Email inbox', 'email-settings': 'Email settings',
  'email-campaigns': 'Email campaigns', 'email-templates': 'Email templates', 'email-consent': 'Email consent',
  'email-analytics': 'Email analytics',
  dashboard: 'Dashboard', settings: 'Settings',
}

export const ROLE_LABELS = { staff: 'Staff', manager: 'Manager', admin: 'Admin', owner: 'Owner' }
export const DEVELOPER_LABELS = {
  developer: 'Developer', senior_developer: 'Senior Developer', lead_developer: 'Lead Developer', system_owner: 'System Administrator',
}
