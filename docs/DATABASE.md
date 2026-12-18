# Database and Storage Guide

Last updated: 2026-10-21

Dikho uses two databases for different responsibilities:

- Supabase PostgreSQL stores CRM, vendor, sales, purchase, invoice, payment,
  device and public-lead records.
- Cloudflare D1 stores WhatsApp contacts, conversations, messages, campaigns,
  webhook events, budgets, cooldowns and delayed-send work.

Supabase Storage contains business documents. Cloudflare R2 contains re-hosted
WhatsApp media and avatars.

This guide describes the intended schema from repository migrations. Always
inspect the effective production schema and policies before making access-control
decisions.

## Supabase PostgreSQL

The browser accesses many business tables through PostgREST with its Supabase
session. PostgreSQL RLS is therefore a primary security boundary.

### Main domains

| Domain | Representative objects | Purpose |
| --- | --- | --- |
| CRM | `clients`, `client_addresses`, `client_opening_bills`, `client_documents`, `vendors`, `vendor_addresses` | Client/vendor master records. The client's billing address in use is in `clients`; further billing addresses and all shipping addresses are in `client_addresses`. The dashboard saves and deletes clients through `save_client()` and `delete_clients()` (`20261217120000_client_details.sql`), which run as the caller |
| Books | `ledger_groups`, `ledgers`, `vouchers`, `voucher_lines`, `voucher_history`, `books_lock` | Every account and the entries on it (`20261217180000_ledgers.sql`, ADR 0015). A client's or vendor's ledger takes its name, status and opening balance from that table on every write. Balances are signed: above zero is debit. A receipt has one bank or cash line coming in; other debit lines are what it adjusts on invoices, such as TDS. `save_voucher()`, `delete_vouchers()`, `set_books_lock()` and `ledger_balances()` run as their owner and check permissions themselves; the voucher tables are read-only to everyone else |
| Items | `items`, `item_units`, `item_groups`, `item_prices`, `item_images` | What is bought and sold (`20261217210000_items.sql`). Goods or a service, up to two units with a conversion, GST, prices per unit, opening stock. 54 units and "Default Group" are built in and cannot be changed. `save_item()` runs as the caller and saves an item with its prices; `item_ledgers()` runs as its owner, checks `items.view` itself and gives only the names of income and expense ledgers. Order lines pick items |
| Number series | `number_series` | How sales orders and purchase orders are numbered (`20261217230000_number_series.sql`): method, prefix, start number, suffix, one default for each kind. A trigger on `salesorder` gives out the number when an order is saved. `next_order_number()` shows the next one and reserves nothing. Each kind starts with a manual series, so numbers are typed as before until that is changed. Tax invoices and quotes are numbered the same way (`document = 'sales_invoice'`, ADR 0017; `document = 'quote'`, ADR 0018) |
| Reference data | `media`, `sub_media`, `vendor_media` | Advertising categories |
| Settings | `organization_settings`, `option_lists`, `staff_members.preferences` | Display formats, dropdown values and each person's preferences |
| Orders, as in HisabKitab | `order_charges`, `order_files`, `order_settings`, new columns on `salesorder` and `salesorderdocument` | `20261218120000_orders.sql`, ADR 0016. `save_order()` works out every amount and writes the order, lines and charges at once; `get_order()`, `set_order_state()` (close, reopen, cancel) and `order_choices()` (company, settings, ledgers, banks) run as their owner and check permissions themselves. An order with a `layout` was made this way: Android may change its dates, stage and notes, not its money. Closed and cancelled orders do not change. Up to 10 files of 2 MB under Storage `order_files/<order id>/` |
| Sales/procurement | `salesorders`, `salesorder`, `salesorderdocument`, `purchaseorders` | Orders and line items across schema generations. The app reads and writes sales **and** purchase orders in `salesorder` (a row with `vendor_address_id` is a purchase order, as the RLS policies assume) and their lines in `salesorderdocument`. `purchaseorders` is a flattened, all-text table from an older generation; nothing writes to it and the app no longer reads it. |
| Tax invoices, as in HisabKitab | `sales_invoices`, `sales_invoice_lines`, `invoice_charges`, `invoice_files`, `invoice_history`, `invoice_settlements`; `vouchers.kind = 'sale'` and `vouchers.from_invoice_id`; `ledgers.system_key` | `20261219120000_invoices.sql`, ADR 0017. `save_invoice()` works out every amount (with line discounts), saves the invoice and posts its `sale` voucher at once, copying a changed invoice into `invoice_history` first; money received on the form becomes receipts that settle it. `save_receipt()` saves a receipt with the invoices it settles. `get_invoice()`, `invoice_choices()`, `open_invoices()`, `cancel_invoices()` and `delete_invoices()` run as their owner and check permissions themselves; the tables are read-only to everyone else. Output GST, cess and round off post to the ledgers with a `system_key`. Up to 10 files of 2 MB under Storage `invoice_files/<invoice id>/` |
| Estimates and quotes, as in HisabKitab | `quotes`, `quote_lines`, `quote_charges`, `quote_files`; `sales_invoices.quote_id` and `sales_invoice_lines.quote_line_id` | `20261220120000_quotes.sql`, ADR 0018. Not in the books. `save_quote()` works out every amount and `valid_until`, keeping line ids so what invoices bill of a line stays with it; `get_quote()`, `quote_choices()`, `quote_progress()` (quantity, billed and invoices per quote), `set_quote_state()` (close, reopen, cancel) and `delete_quotes()` run as their owner and check permissions themselves. Triggers keep an invoice's quote for the same client and not closed or cancelled when linked. A quote that invoices were made from is closed, not cancelled or deleted. Up to 10 files of 2 MB under Storage `quote_files/<quote id>/` |
| Finance (older) | `organization_profiles`, `invoices`, `invoice_lines`, `payments`, `payment_allocations`, `invoice_sequences`, `document_events` | The first invoice and payment tables. Empty in production on 2026-12-18 and no longer used by the app; `organization_profiles` still holds the company details |
| Public intake | `cg_leads` and public-write RPCs | Corporate-gifting leads and vendor registration |
| Login audit | `user_devices`, `login_events` | Per-user device and sign-in records |

Some legacy and newer object names coexist. Check the feature query and the
ordered migrations before renaming or removing an object.

### Public write RPCs

Public vendor and corporate-gifting submissions use narrow `SECURITY DEFINER`
functions. They:

- whitelist inserted columns;
- assign server-controlled defaults;
- use an empty `search_path` and qualified object names;
- are executable by the service role, not browser-facing roles, after the
  Turnstile lockdown migration.

The API Worker verifies Turnstile before calling these functions. Re-granting
anonymous execution would bypass that control.

### RLS baseline

- RLS must remain enabled on all browser-exposed business tables.
- `user_devices` and `login_events` allow users to view only their own rows;
  writes are performed by the Edge Function service role.
- Public reference tables may allow anonymous read when the data is intentionally
  public and needed by a public form.
- Direct anonymous mutation of vendor/client/lead tables is removed by the
  lockdown migrations.
- Being signed in is not enough. Every `public` table carries a RESTRICTIVE
  policy, `staff members only`, that requires `public.is_staff()` for the
  `authenticated` role ([ADR 0006](decisions/0006-staff-membership-in-app-metadata.md),
  `20261006143107_staff_membership.sql`). Since
  `20261006150000_user_management.sql`, `is_staff()` reads an active
  `staff_members` row and also requires the token's session to exist in
  `auth.sessions`, so a signed-out or suspended person is refused at once.
- Business tables also carry per-action RESTRICTIVE policies named
  `permission: read/add/change/remove` that call
  `public.has_permission('<module>.<action>')` or `public.permission_scope(...)`
  ([ADR 0007](decisions/0007-user-management-and-permissions.md),
  [Permissions](PERMISSIONS.md)). They can only narrow access. Create them for a
  new business table with `public.apply_crud_policies(table, view, create, edit, delete)`.
- `salesorder.created_by_id` defaults to `auth.uid()` and cannot be changed
  once set (trigger `salesorder_creator_is_fixed`); the `own` scope relies on it.
- **Every new table needs the same restrictive policy in its own migration.**
  The staff migration covered only the tables that existed when it ran:

  ```sql
  create policy "staff members only" on public.<table> as restrictive for all
    to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
  ```
- `SECURITY DEFINER` functions skip RLS, so any one callable by
  `authenticated` must check `public.is_staff()` and the relevant permission
  itself, as `issue_invoice` does (`invoices.issue`).

### User management tables

`staff_members`, `departments`, `teams`, `permissions`, `permission_templates`,
`template_permissions`, `role_permissions`, `staff_permission_overrides`,
`staff_sessions` and `audit_log` have no table privileges for `anon` or
`authenticated`. The browser reaches them only through `my_access()`,
`touch_session()`, `set_my_theme()` and `set_my_preferences()`; everything else goes through the API
Worker into the `um_*` functions (service role only), which hold the
escalation rules and write `audit_log` in the same transaction.

- `audit_log` is append-only: triggers refuse UPDATE, DELETE and TRUNCATE for
  every role.
- `staff_members.user_id` references `auth.users` with ON DELETE RESTRICT:
  archive people instead of deleting their sign-in account.
- A deferred constraint trigger keeps at least one active Owner. It is
  SECURITY DEFINER because deferred triggers run at COMMIT as the session's
  role.
- Built-in templates are reset to the migration's contents if it is
  re-applied; custom templates are untouched.
- `live_assist_sessions` and `help_requests` (Live Assist, ADR 0008) follow
  the same pattern: no browser privileges, written by the `la_*` functions
  through the Worker. `public.la_can_use_topic()` backs the Realtime policies
  that limit `assist:<session id>` channels to the two participants.
  `la_can_help()` is the rank rule (the helper's level or below),
  `la_may_help()` adds "active" and `live_assist.use`, and `la_busy()` keeps
  each person in at most one live session. `help_requests.helper_id` is the
  one person asked, or null for everyone allowed. Chat and pinned notes are
  never stored.

Avoid new sensitive policies using unconditional `USING (true)` or
`WITH CHECK (true)`.

### Settings tables

Migration `20261028120000_settings.sql`, applied 2026-10-28.

- `organization_settings` (one row: the date format and number style screens
  use) and `option_lists` (dropdown values, seeded with the values that were
  fixed in code) follow the user-management pattern: RLS on, the restrictive
  "staff members only" policy, no privileges for `anon` or `authenticated`.
  Staff read both through `get_settings()`. Changes go through SECURITY
  DEFINER functions that require `settings.manage` and write `audit_log`.
- `staff_members.preferences` (jsonb, at most 2 KB) holds a person's table
  density, rows per page and start page. `set_my_preferences()` accepts only
  those keys and values, and `my_access()` returns them.
- List values are never deleted or renamed, because orders store the value
  text: a value is hidden instead and records that have it keep it.
- `media.hidden` and `sub_media.hidden` take a value out of pickers without
  deleting it (vendors point at media by id). `save_media()` and
  `save_sub_media()` add, rename and hide; neither table has a direct write
  policy.
- Company details stay in `organization_profiles`, read and written through
  `get_organization_profile()` and `update_organization_profile()`. The bank
  account number is masked in the audit log.
- Until the migration is applied the dashboard uses the built-in values: it
  treats PostgREST's PGRST202 (function not found) as "not there yet".

### Email Hub tables (not yet applied)

Migrations `20261021120000_email_hub_mailboxes.sql` and
`20261021130000_email_hub_campaigns.sql` are in the repository only. They
follow the user-management pattern: RLS on, the restrictive "staff members
only" policy, no privileges for `anon` or `authenticated`, and every rule in
`em_*` SECURITY DEFINER functions (`search_path = ''`, qualified names,
`EXECUTE` for `service_role` only) called by the API Worker with the
authenticated person as `p_actor`. Changes are written to `audit_log` in the
same transaction. Design: [ADR 0009](decisions/0009-email-hub.md).

| Table | Holds | Does not hold |
| --- | --- | --- |
| `email_accounts`, `email_account_members` | Connected mailboxes and who may use each (viewer, responder, manager, admin) | |
| `email_oauth_credentials` | One refresh token per mailbox, encrypted by the Worker (AES-256-GCM) | Access tokens, plaintext tokens |
| `email_oauth_states` | Hash of a pending OAuth state and its PKCE verifier; one use, ten minutes | The state itself |
| `email_threads` | Thread metadata: subject, participants, dates, labels, unread, attachment flag, Dikho assignee and status | Message bodies, attachments, raw MIME |
| `email_thread_notes`, `email_thread_links` | Internal notes; links to clients, vendors and leads | |
| `email_mailbox_sends` | Composer send ids, so a repeated submit sends nothing (kept 30 days) | Content |
| `email_preferences` | Per address: marketing consent and how it was given, unsubscribes, suppression | |
| `email_delivery_events` | Normalized SES events, deduplicated by SNS message id (kept 180 days) | Raw payloads, addresses |
| `email_templates`, `email_template_versions` | Templates and every saved version | |
| `email_campaigns`, `email_campaign_recipients` | Campaigns, their snapshot and approval hashes, and the frozen recipient list with each outcome | |
| `email_send_budget` | Campaign emails per UTC day | Addresses |
| `email_provider_messages` | Hostinger mailboxes only: per message, folder, UID, Message-ID, In-Reply-To, date, subject, sender, recipients, attachment names and ids, read and flagged state; conversations are derived from it | Message bodies, attachment content |
| `email_mailbox_budget` | Campaign emails per sender mailbox per UTC day | Addresses |

Migration `20261027120000_email_hub_providers.sql` ([ADR 0010](decisions/0010-email-hub-providers.md))
adds the last two tables, `email_accounts.provider` = `hostinger`,
`provider_account_id` (the Hostinger resource id, taken only from Hostinger's
`GET /me`), the per-mailbox campaign settings (`campaign_sender`,
`campaign_daily_cap`, `campaign_cooldown_until`) and
`email_campaigns.sender_account_id`. It changes no existing row; functions
whose parameters grew default to their previous behaviour. Apply it before the
API that uses it. Not yet applied.

Removing a mailbox deletes its cached metadata, notes and links (cascade);
disconnecting deletes only the token. Message content stays in Gmail.
Campaign recipient rows are the record of who was sent what, so a campaign
that has started cannot be edited, only duplicated.

`scripts/db/verify-local.sh` applies every migration to a throwaway local
PostgreSQL with Supabase stand-ins and runs `supabase/tests/*.sql`, which
include allow and deny cases for all three email migrations
([Testing](TESTING.md)).

### Finance invariants

Monetary columns use fixed-precision numeric values. Application and database
logic should preserve:

- line total = taxable amount + tax amount;
- tax amount = CGST + SGST + IGST + UTGST;
- order subtotal = sum of line taxable amounts;
- order tax total = sum of line tax amounts;
- order grand total = subtotal + tax total;
- a tax invoice changes only through `save_invoice()`, which keeps what it was in
  `invoice_history` and stops at the books lock; a cancelled one keeps its
  number and does not change again;
- a tax invoice that is not cancelled has one `sale` voucher, which balances and
  debits the client with the invoice total;
- a receipt settles no more of a client's invoices than it credits them, and an
  invoice is settled no more than its total (deferred constraint triggers).

Security-definer financial functions must verify `auth.uid()` and any required
organization/role before reading or mutating rows.

## Cloudflare D1

D1 migrations are in the top-level `migrations/` directory and are applied to
the API Worker's configured database.

### Core tables

| Table | Purpose | Sensitive content |
| --- | --- | --- |
| `contacts` | Campaign/import contacts and template attributes | Phone, name, email, company |
| `campaigns` | Template campaign metadata and stored audience | Sender identity, audience IDs |
| `messages` | Campaign and conversational messages/status; `payload` holds the structured form of locations, contact cards, buttons, lists, chosen options, addresses, referrals and templates | Phones, message bodies, media metadata, shared contact details and addresses |
| `conversations` | One WhatsApp thread per phone; also the clear boundary and block state | Phone, profile name, activity summary |
| `conversation_events` | Who cleared, deleted or blocked a chat, or deleted a message | Staff user id |
| `message_stars` | Each agent's own starred messages | Staff user id |
| `webhook_events` | Idempotency/reconciliation ledger | Provider payload fragments |
| `gstn_lookup_budget` | Global daily GST lookup count | Aggregate only |
| `template_send_cooldowns` | Per-number/template send suppression | Phone and template |
| `cg_lead_whatsapp_budget` | Global daily confirmation-send count | Aggregate only |
| `cg_lead_outbox` | Delayed confirmation queue | Phone and lead name |

Clear chat, Delete chat and deleting one message hide rows rather than remove
them (`conversations.cleared_through_id`, `status = 'deleted'`,
`messages.hidden_at`), so the record stays and the D1 write cost is one row;
migration 0011 explains the choice and how to restore.

D1 has no browser-facing SQL endpoint. All access passes through the API Worker,
so route authentication and authorization are its row-access boundary.

### Idempotency and message ordering

- Campaign sends claim recipient rows before calling Meta.
- A unique campaign/contact constraint prevents duplicate sends for the same
  campaign recipient.
- Webhook events use stable idempotency keys.
- Delivery receipts can precede storage of the provider message ID; unmatched
  receipts are retained and reconciled later.
- Campaign audience IDs are stored so interrupted sends can identify recipients
  never attempted.

### Budgets

Daily budget tables place a hard upper bound on upstream requests/sends. Their
updates are guarded so a reached cap stops additional writes and spend. A
per-IP edge limiter is a useful brake but is not treated as an accounting-grade
global limit.

## Storage

### Supabase Storage

The business-document bucket (`Dikho`) is private and consumers generate
short-lived signed URLs. After `20261006160000_vendor_document_storage.sql`:

| Who | Access |
| --- | --- |
| `anon` | none |
| Public vendor form | `POST /api/public/vendor`; the Worker verifies Turnstile and the file's real type and size, then writes `vendors_documents/public/<uuid>.<ext>` with the service role |
| Staff, read | any object under `vendors_documents/` |
| Staff, upload | only `vendors_documents/<existing vendor id>/<file>` (the dashboard's vendor form) |
| Staff, update | nobody |
| Staff, delete | only objects they uploaded themselves |
| Staff, client documents | after `20261217120000_client_details.sql`: read `clients_documents/` with `clients.view`; upload only `clients_documents/<existing client id>/<file>` with `clients.create` or `.edit`; delete with `clients.edit` or `.delete`; nobody can overwrite |
| Bucket | 10 MB per object; PDF, JPEG, PNG, WEBP only |

Not yet done: per-role read scoping (waits for the permission matrix) and
retention/orphan cleanup. Orphans can predate the Worker path, when the
browser uploaded first and a failed registration left the file behind. List
candidates (names only) with:

```sql
select o.name, o.created_at
from storage.objects o
where o.bucket_id = 'Dikho'
  and o.name like 'vendors_documents/%'
  and not exists (select 1 from public.vendors v where v.vendor_document_file_path = o.name)
order by o.created_at;
```

Deleting any of them is a production data change and needs the owner's
approval.

### Cloudflare R2

R2 stores WhatsApp media and avatars. WhatsApp objects are returned only with a
valid short-lived media ticket. Avatar reads are public but can address only a
validated user UUID under the fixed avatar prefix.

Media tickets are bearer capabilities. Do not store them in logs, analytics,
referrers or permanent database fields.

## Migration directories and order

- `supabase/migrations/`: ordered Postgres, RLS and Storage changes.
- `migrations/`: ordered Cloudflare D1 changes.
- `remote_schema.sql` and imported remote-schema migrations: historical
  snapshots used for reference/bootstrap, not proof of current production state.
  The root `remote_schema.sql` still contains the broad Storage and
  `USING (true)` policies; never apply it to an existing database.
- `supabase/seed/`: development/seed material, not production migrations.

Never edit an already-deployed migration. Add a forward migration with explicit
rollback guidance. Policy migrations coupled to new code require a staged
rollout so the old client is not cut off before the new server path is live.

## Secure migration checklist

- [ ] Back up affected data and document rollback.
- [ ] Use the correct database/environment and verify the target before apply.
- [ ] Enable RLS before granting browser-facing table access.
- [ ] Test allowed and denied operations as `anon` and `authenticated`.
- [ ] Scope policies by organization, owner and role where data is sensitive.
- [ ] Revoke implicit `PUBLIC` execution from security-definer functions.
- [ ] Use an explicit safe `search_path` and qualified object names.
- [ ] Avoid logging migration output containing row data or credentials.
- [ ] Confirm effective policies after deployment, not only migration success.
- [ ] Run public-form and authenticated smoke tests after policy changes.

## Data retention and privacy

`staff_sessions` (sign-in IP, approximate city, device) is purged after 180
days, each time the same person signs in again. `audit_log` is kept.
Email Hub: OAuth states expire after ten minutes, composer send ids after 30
days and SES delivery events after 180 days (each pruned on the next write);
cached thread metadata is kept until its mailbox is removed.

Define retention for webhook ledgers, login events, failed outbox rows, imported
contacts, WhatsApp media and orphan documents. Logs and operational tables
should retain only what is needed for reconciliation, compliance and incident
response. Any deletion process must preserve required financial audit records.

See [Security audit](SECURITY-AUDIT.md) for the open database/storage actions.
