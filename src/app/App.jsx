import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { nativeScreens, NativeHandoff } from '../lib/androidShell'
import { useOutletContext } from 'react-router-dom'
import { INVOICE } from '../lib/invoiceRecord'
import { QUOTE } from '../lib/quoteRecord'
import { PURCHASE, SALES } from '../lib/orderRecord'
import { landingPath, canOpen, EMAIL_HUB_BUILD } from '../lib/access'
import { VOUCHER_KINDS } from '../lib/voucherRecord'
import { getSettings } from '../lib/settings'
import AuthenticatedLayout from '../layouts/AuthenticatedLayout'
import PublicLayout from '../layouts/PublicLayout'
import { PlaceholderPage } from '../components/PlaceholderPage'
import {
  ClientsPage,
  ClientForm,
  LeadsPage,
  VendorsPage,
  VendorForm,
  LedgersPage,
  LedgerForm,
  LedgerGroupsPage,
  ItemsPage,
  ItemForm,
  ItemGroupsPage,
  UnitsPage,
  VouchersPage,
  VoucherForm,
  OrdersPage,
  OrderFormPage,
  OrderPrintPage,
  SalesOrderInvoicePage,
  InvoicesPage,
  InvoiceFormPage,
  QuotesPage,
  QuoteFormPage,
  SettingsPage,
  UsersPage,
  UserProfilePage,
  PublicVendorForm,
  PublicClientWelcome,
  PrivacyPage,
  WhatsAppInbox,
  WhatsAppDashboard,
  WhatsAppContacts,
  WhatsAppCampaigns,
  CampaignPerformance,
  WhatsAppTemplates,
  EmailOverview,
  EmailInbox,
  EmailSettings,
  EmailConnect,
  EmailCampaigns,
  EmailTemplates,
  EmailConsent,
  EmailAnalytics
} from '../routes'

/* ── Wrapper components that read outlet context ────────────────────────── */

function SettingsRoute() {
  const { themeMode, onThemeChange } = useOutletContext()
  return <SettingsPage themeMode={themeMode} onThemeChange={onThemeChange} />
}

// The first page this person may open, so nobody lands on a page they
// cannot use (a finance user has no Clients page, for example).
function Landing() {
  const { access } = useOutletContext()
  // Their own start page (Settings > Preferences), while they can still open it.
  const start = getSettings().preferences.start_page
  return <Navigate to={start && canOpen(access, start) ? start : landingPath(access)} replace />
}

/* ── App ────────────────────────────────────────────────────────────────── */

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public routes — no authentication required */}
        <Route element={<PublicLayout />}>
          <Route path="/vendor/register" element={<PublicVendorForm />} />
          <Route path="/corporategifting" element={<PublicClientWelcome />} />
          <Route path="/Corporategifting" element={<PublicClientWelcome />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<PrivacyPage />} />
        </Route>

        {/* Authenticated routes — login required */}
        <Route element={<AuthenticatedLayout />}>
          <Route index element={<Landing />} />
          <Route path="/dashboard" element={<PlaceholderPage title="Dashboard" />} />
          <Route path="/clients" element={nativeScreens.has('clients') ? <NativeHandoff screen="clients" /> : <ClientsPage />} />
          <Route path="/clients/new" element={<ClientForm />} />
          <Route path="/clients/:id" element={<ClientForm />} />
          <Route path="/leads" element={nativeScreens.has('leads') ? <NativeHandoff screen="leads" /> : <LeadsPage />} />
          <Route path="/vendors" element={nativeScreens.has('vendors') ? <NativeHandoff screen="vendors" /> : <VendorsPage />} />
          <Route path="/vendors/new" element={<VendorForm />} />
          <Route path="/vendors/:id" element={<VendorForm />} />
          {[SALES, PURCHASE].map((kind) => (
            <Route key={kind.path} path={kind.path}>
              <Route index element={nativeScreens.has(kind.path.slice(1)) ? <NativeHandoff screen={kind.path.slice(1)} /> : <OrdersPage key={kind.path} kind={kind} />} />
              <Route path="new" element={<OrderFormPage kind={kind} />} />
              <Route path=":id" element={<OrderFormPage kind={kind} />} />
              <Route path=":id/print" element={<OrderPrintPage kind={kind} />} />
            </Route>
          ))}
          <Route path={INVOICE.path}>
            <Route index element={<InvoicesPage />} />
            <Route path="new" element={<InvoiceFormPage />} />
            <Route path=":id" element={<InvoiceFormPage />} />
            <Route path=":id/print" element={<OrderPrintPage kind={INVOICE} />} />
          </Route>
          <Route path={QUOTE.path}>
            <Route index element={<QuotesPage />} />
            <Route path="new" element={<QuoteFormPage />} />
            <Route path=":id" element={<QuoteFormPage />} />
            <Route path=":id/print" element={<OrderPrintPage kind={QUOTE} />} />
          </Route>
          {/* A sales order's tax invoice: its latest invoice, or a new one for it. */}
          <Route path="/sales-orders/:id/invoice" element={<SalesOrderInvoicePage />} />
          <Route path="/items" element={<ItemsPage />} />
          <Route path="/items/new" element={<ItemForm />} />
          <Route path="/items/:id" element={<ItemForm />} />
          <Route path="/item-groups" element={<ItemGroupsPage />} />
          <Route path="/item-units" element={<UnitsPage />} />
          <Route path="/ledgers" element={<LedgersPage />} />
          <Route path="/ledgers/new" element={<LedgerForm />} />
          <Route path="/ledgers/:id" element={<LedgerForm />} />
          <Route path="/ledger-groups" element={<LedgerGroupsPage />} />
          {Object.values(VOUCHER_KINDS).map((kind) => (
            <Route key={kind.path} path={kind.path}>
              <Route index element={<VouchersPage key={kind.path} kind={kind} />} />
              <Route path="new" element={<VoucherForm kind={kind} />} />
              <Route path=":id" element={<VoucherForm kind={kind} />} />
            </Route>
          ))}
          <Route path="/advance-payments" element={<PlaceholderPage title="Advance Payment Receipt" />} />
          <Route path="/payment-receipts" element={<PlaceholderPage title="Payment Receipt" />} />
          <Route path="/payment-requests" element={<PlaceholderPage title="Payment Request" />} />
          <Route path="/courier" element={<PlaceholderPage title="Document Courier" />} />
          <Route path="/whatsapp" element={nativeScreens.has('dashboard') ? <NativeHandoff screen="dashboard" /> : <WhatsAppDashboard />} />
          <Route path="/whatsapp/inbox" element={nativeScreens.has('inbox') ? <NativeHandoff screen="inbox" /> : <WhatsAppInbox />} />
          <Route path="/whatsapp/contacts" element={nativeScreens.has('whatsapp-contacts') ? <NativeHandoff screen="whatsapp-contacts" /> : <WhatsAppContacts />} />
          {/* The app draws Contacts itself and opens this for importing a spreadsheet. */}
          <Route path="/whatsapp/contacts/import" element={<WhatsAppContacts />} />
          <Route path="/whatsapp/campaigns" element={nativeScreens.has('whatsapp-campaigns') ? <NativeHandoff screen="whatsapp-campaigns" /> : <WhatsAppCampaigns />} />
          {/* Straight into the wizard; the app's native Campaigns list opens this. */}
          <Route path="/whatsapp/campaigns/new" element={<WhatsAppCampaigns startCreating />} />
          <Route path="/whatsapp/campaigns/:id" element={<CampaignPerformance />} />
          <Route path="/whatsapp/templates" element={nativeScreens.has('templates') ? <NativeHandoff screen="templates" /> : <WhatsAppTemplates />} />
          {EMAIL_HUB_BUILD && (
            <>
              <Route path="/email" element={nativeScreens.has('email') ? <NativeHandoff screen="email" /> : <EmailOverview />} />
              <Route path="/email/inbox" element={nativeScreens.has('email-inbox') ? <NativeHandoff screen="email-inbox" /> : <EmailInbox />} />
              <Route path="/email/inbox/:threadId" element={nativeScreens.has('email-inbox') ? <NativeHandoff screen="email-inbox" /> : <EmailInbox />} />
              <Route path="/email/settings" element={nativeScreens.has('email-settings') ? <NativeHandoff screen="email-settings" /> : <EmailSettings />} />
              <Route path="/email/connect" element={<EmailConnect />} />
              <Route path="/email/campaigns" element={nativeScreens.has('email-campaigns') ? <NativeHandoff screen="email-campaigns" /> : <EmailCampaigns />} />
              <Route path="/email/campaigns/:campaignId" element={nativeScreens.has('email-campaigns') ? <NativeHandoff screen="email-campaigns" /> : <EmailCampaigns />} />
              <Route path="/email/templates" element={nativeScreens.has('email-templates') ? <NativeHandoff screen="email-templates" /> : <EmailTemplates />} />
              <Route path="/email/templates/:templateId" element={nativeScreens.has('email-templates') ? <NativeHandoff screen="email-templates" /> : <EmailTemplates />} />
              <Route path="/email/consent" element={nativeScreens.has('email-consent') ? <NativeHandoff screen="email-consent" /> : <EmailConsent />} />
              <Route path="/email/analytics" element={nativeScreens.has('email-analytics') ? <NativeHandoff screen="email-analytics" /> : <EmailAnalytics />} />
            </>
          )}
          <Route path="/users" element={nativeScreens.has('users') ? <NativeHandoff screen="users" /> : <UsersPage />} />
          <Route path="/users/:userId" element={<UserProfilePage />} />
          <Route path="/settings" element={nativeScreens.has('settings') ? <NativeHandoff screen="settings" /> : <SettingsRoute />} />
          <Route path="/settings/:section" element={nativeScreens.has('settings') ? <NativeHandoff screen="settings" /> : <SettingsRoute />} />
          <Route path="*" element={<Landing />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
