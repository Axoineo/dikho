import { lazyWithRetry } from './lib/lazyWithRetry'
import { canOpen } from './lib/access'
import { nativeScreens } from './lib/androidShell'

/* ── Authenticated routes (lazy-loaded) ────────────────────────────────── */
export const ClientsPage = lazyWithRetry(() => import('./features/clients/ClientsPage'))
export const ClientForm = lazyWithRetry(() => import('./features/clients/ClientForm'))
export const LeadsPage = lazyWithRetry(() => import('./features/leads/LeadsPage'))
export const VendorsPage = lazyWithRetry(() => import('./features/vendors/VendorsPage'))
export const VendorForm = lazyWithRetry(() => import('./features/vendors/VendorForm'))
export const LedgersPage = lazyWithRetry(() => import('./features/ledgers/LedgersPage'))
export const LedgerForm = lazyWithRetry(() => import('./features/ledgers/LedgerForm'))
export const LedgerGroupsPage = lazyWithRetry(() => import('./features/ledgers/GroupsPage'))
export const ItemsPage = lazyWithRetry(() => import('./features/items/ItemsPage'))
export const ItemForm = lazyWithRetry(() => import('./features/items/ItemForm'))
export const ItemGroupsPage = lazyWithRetry(() => import('./features/items/ItemGroupsPage'))
export const UnitsPage = lazyWithRetry(() => import('./features/items/UnitsPage'))
export const VouchersPage = lazyWithRetry(() => import('./features/vouchers/VouchersPage'))
export const VoucherForm = lazyWithRetry(() => import('./features/vouchers/VoucherForm'))
export const OrdersPage = lazyWithRetry(() => import('./features/orders/OrdersPage'))
export const OrderFormPage = lazyWithRetry(() => import('./features/orders/OrderFormPage'))
export const OrderPrintPage = lazyWithRetry(() => import('./features/orders/OrderPrintPage'))
export const SalesOrderInvoicePage = lazyWithRetry(() => import('./features/sales-orders/SalesOrderInvoicePage'))
export const InvoicesPage = lazyWithRetry(() => import('./features/invoices/InvoicesPage'))
export const InvoiceFormPage = lazyWithRetry(() => import('./features/invoices/InvoiceFormPage'))
export const QuotesPage = lazyWithRetry(() => import('./features/quotes/QuotesPage'))
export const QuoteFormPage = lazyWithRetry(() => import('./features/quotes/QuoteFormPage'))
export const SettingsPage = lazyWithRetry(() => import('./features/settings/SettingsPage'))
export const UsersPage = lazyWithRetry(() => import('./features/users/UsersPage'))
export const UserProfilePage = lazyWithRetry(() => import('./features/users/UserProfilePage'))

/* ── WhatsApp Marketing ────────────────────────────────────────────────── */
export const WhatsAppInbox = lazyWithRetry(() => import('./features/whatsapp/inbox/WhatsAppInbox'))
export const WhatsAppDashboard = lazyWithRetry(() => import('./features/whatsapp/WhatsAppDashboard'))
export const WhatsAppContacts = lazyWithRetry(() => import('./features/whatsapp/WhatsAppContacts'))
export const WhatsAppCampaigns = lazyWithRetry(() => import('./features/whatsapp/WhatsAppCampaigns'))
export const CampaignPerformance = lazyWithRetry(() => import('./features/whatsapp/CampaignPerformance'))
export const WhatsAppTemplates = lazyWithRetry(() => import('./features/whatsapp/WhatsAppTemplates'))

/* ── Email Hub (built only with VITE_EMAIL_HUB=true) ───────────────────── */
export const EmailOverview = lazyWithRetry(() => import('./features/email/EmailOverview'))
export const EmailInbox = lazyWithRetry(() => import('./features/email/EmailInbox'))
export const EmailSettings = lazyWithRetry(() => import('./features/email/EmailSettings'))
export const EmailConnect = lazyWithRetry(() => import('./features/email/EmailConnect'))
export const EmailCampaigns = lazyWithRetry(() => import('./features/email/EmailCampaigns'))
export const EmailTemplates = lazyWithRetry(() => import('./features/email/EmailTemplates'))
export const EmailConsent = lazyWithRetry(() => import('./features/email/EmailConsent'))
export const EmailAnalytics = lazyWithRetry(() => import('./features/email/EmailAnalytics'))

/* ── Public routes (lazy-loaded, no auth required) ─────────────────────── */
export const PublicVendorForm = lazyWithRetry(() => import('./features/public/PublicVendorForm'))
export const PublicClientWelcome = lazyWithRetry(() => import('./features/public/PublicClientWelcome'))
export const PrivacyPage = lazyWithRetry(() => import('./features/legal/PrivacyPage'))

/* ── Ahead-of-time chunk loading ───────────────────────────────────────── */

// Only the sections this person may open, in the order the drawer lists them, one
// at a time so a slow connection is never swamped. A failed fetch is left for the
// real visit to retry.
export async function preloadRoutes(access) {
  const sections = [
    ['/clients', ClientsPage], ['/clients', ClientForm], ['/leads', LeadsPage], ['/sales-orders', OrdersPage], ['/sales-orders', OrderFormPage],
    ['/vendors', VendorsPage], ['/vendors', VendorForm], ['/purchase-orders', OrdersPage], ['/purchase-orders', OrderFormPage], ['/invoices', InvoicesPage], ['/invoices', InvoiceFormPage], ['/quotes', QuotesPage], ['/quotes', QuoteFormPage], ['/items', ItemsPage], ['/ledgers', LedgersPage], ['/receipts', VouchersPage], ['/payments', VouchersPage], ['/journals', VouchersPage],
    ['/whatsapp', WhatsAppDashboard], ['/whatsapp/contacts', WhatsAppContacts],
    ['/whatsapp/campaigns', WhatsAppCampaigns], ['/whatsapp/templates', WhatsAppTemplates],
    ['/users', UsersPage], ['/settings', SettingsPage],
  ]
  if (!nativeScreens.has('inbox')) sections.push(['/whatsapp/inbox', WhatsAppInbox])
  for (const [path, page] of sections) {
    // The app draws these itself, so their web code is never needed there.
    const native = { '/clients': 'clients', '/leads': 'leads', '/sales-orders': 'sales-orders', '/vendors': 'vendors', '/purchase-orders': 'purchase-orders', '/users': 'users', '/settings': 'settings', '/whatsapp': 'dashboard', '/whatsapp/contacts': 'whatsapp-contacts', '/whatsapp/campaigns': 'whatsapp-campaigns', '/whatsapp/templates': 'templates' }[path]
    if (native && nativeScreens.has(native)) continue
    if (!canOpen(access, path)) continue
    try { await page.preload() } catch { /* the visit itself retries */ }
  }
}
