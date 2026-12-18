-- Sales invoices, as in HisabKitab
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 5, and docs/decisions/0017).
--
--   1. Permissions: invoices.edit, invoices.delete and invoices.export. invoices.issue
--      goes: saving an invoice gives it its number.
--   2. Number series and the settings a new invoice starts with.
--   3. sales_invoices, sales_invoice_lines, invoice_charges, invoice_files and
--      invoice_history. The tables of the first schema (invoices, invoice_lines,
--      invoice_sequences, payments, payment_allocations) are empty and stay unused.
--   4. The books. Every invoice that is not cancelled posts one entry of the kind 'sale':
--      the client owes the total; sales, charges, GST, add / less and round off take
--      their share. Built-in ledgers for output GST, cess and round off.
--   5. invoice_settlements: which receipt pays how much of which invoice. Receipts made
--      on the invoice form belong to it (vouchers.from_invoice_id).
--   6. Guards, then save_invoice(), get_invoice(), cancel_invoices(), delete_invoices(),
--      invoice_choices(), open_invoices() and save_receipt().
--
-- A saved invoice can be changed by whoever may edit invoices, until the books are locked
-- for its date (the owner's decision of 2026-12-18). Every change, cancellation and
-- deletion keeps the invoice as it was before in invoice_history.
--
-- ORDER: after 20261218120000_orders.sql, before the dashboard that uses it.
--
-- ROLLBACK: revert the dashboard. The tables can stay; to take invoices out of the books,
-- delete the vouchers of kind 'sale'.

-- ── 1. Permissions ──────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('invoices.edit',   'Invoices', 'edit',   'Edit and cancel invoices', 'Until the books are locked for the invoice date. Every change is kept.', array['all'], false, null, 152),
  ('invoices.delete', 'Invoices', 'delete', 'Delete invoices',          'Only an invoice that no receipt pays. What it was is kept.',          array['all'], false, null, 153),
  ('invoices.export', 'Invoices', 'export', 'Export invoices',          null,                                                                  array['all'], false, null, 154)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

update public.permissions set label = 'Add invoices', description = 'Saving an invoice gives it its number and enters it in the books.'
where key = 'invoices.create';

-- Whoever could issue invoices may now edit them.
insert into public.template_permissions (template_id, permission_key, scope)
select tp.template_id, 'invoices.edit', 'all'
from public.template_permissions tp where tp.permission_key = 'invoices.issue'
on conflict do nothing;
insert into public.template_permissions (template_id, permission_key, scope)
select t.id, p.key, 'all'
from public.permission_templates t
join public.permissions p on p.key in ('invoices.edit', 'invoices.delete', 'invoices.export')
where t.key in ('administrator', 'finance')
on conflict do nothing;
insert into public.template_permissions (template_id, permission_key, scope)
select t.id, 'invoices.export', 'all' from public.permission_templates t where t.key = 'management'
on conflict do nothing;
-- The lines of an invoice pick items.
insert into public.template_permissions (template_id, permission_key, scope)
select distinct tp.template_id, 'items.view', 'all'
from public.template_permissions tp where tp.permission_key in ('invoices.create', 'invoices.edit')
on conflict do nothing;

-- Grants of single people and templates go with it.
delete from public.permissions where key = 'invoices.issue';

-- ── 2. Numbering and settings ───────────────────────────────────────────────

alter table public.number_series drop constraint if exists number_series_document_check;
alter table public.number_series
  add constraint number_series_document_check check (document in ('sales_order', 'purchase_order', 'sales_invoice'));

insert into public.number_series (document, name, method, is_default)
select 'sales_invoice', 'Default series', 'manual', true
where not exists (select 1 from public.number_series s where s.document = 'sales_invoice' and s.is_default);

select public.apply_crud_policies('number_series',
  $p$((select public.has_permission('settings.manage'))
      or (document = 'sales_order' and ((select public.has_permission('sales_orders.view')) or (select public.has_permission('sales_orders.create'))))
      or (document = 'purchase_order' and ((select public.has_permission('purchase_orders.view')) or (select public.has_permission('purchase_orders.create'))))
      or (document = 'sales_invoice' and ((select public.has_permission('invoices.view')) or (select public.has_permission('invoices.create')))))$p$,
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))');

alter table public.order_settings drop constraint if exists order_settings_document_check;
alter table public.order_settings
  add constraint order_settings_document_check check (document in ('sales_order', 'purchase_order', 'sales_invoice'));
insert into public.order_settings (document, title) values ('sales_invoice', 'Tax Invoice') on conflict do nothing;

select public.apply_crud_policies('order_settings',
  $p$((select public.has_permission('settings.manage'))
      or (select public.has_permission(case document when 'sales_invoice' then 'invoices.view' else document || 's.view' end))
      or (select public.has_permission(case document when 'sales_invoice' then 'invoices.create' else document || 's.create' end)))$p$,
  'false', '(select public.has_permission(''settings.manage''))', 'false');

-- ── 3. Invoices ─────────────────────────────────────────────────────────────

-- The vouchers first: an invoice names the entry it posted.
alter table public.vouchers drop constraint if exists vouchers_kind_check;
alter table public.vouchers drop constraint if exists vouchers_number_check;
alter table public.vouchers
  add constraint vouchers_kind_check check (kind in ('receipt', 'payment', 'journal', 'sale')),
  -- An invoice number can be longer than a typed voucher number.
  add constraint vouchers_number_check check (number = btrim(number) and char_length(number) between 1 and 100);

create table if not exists public.sales_invoices (
  id               bigint        generated always as identity primary key,
  number_series_id bigint        references public.number_series (id),
  number_body      text,
  invoice_number   text          not null check (invoice_number = btrim(invoice_number) and char_length(invoice_number) between 1 and 100),
  invoice_date     date          not null check (invoice_date between '2000-01-01' and '2100-12-31'),
  -- The year the financial year starts in, as on vouchers.
  financial_year   integer       generated always as (extract(year from (invoice_date - interval '3 months'))::integer) stored,
  client_id        bigint        not null references public.clients (id) on delete restrict,
  -- The client as it was on the day of the invoice.
  party_name       text          not null check (char_length(party_name) between 1 and 300),
  party_gstin      text          check (party_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$'),
  party_pan        text          check (party_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  contact_person   text          check (char_length(contact_person) <= 150),
  billing_address  jsonb         check (jsonb_typeof(billing_address) = 'object' and pg_column_size(billing_address) <= 4096),
  shipping_address jsonb         check (jsonb_typeof(shipping_address) = 'object' and pg_column_size(shipping_address) <= 4096),
  place_of_supply  text          check (char_length(place_of_supply) <= 60),
  sales_order_id   bigint        references public.salesorder (id) on delete set null,
  -- The estimate or quote it was made from; its foreign key and checks come with the
  -- quotes (20261220120000_quotes.sql).
  quote_id         bigint,
  po_number        text          check (char_length(po_number) <= 60),
  po_date          date          check (po_date between '2000-01-01' and '2100-12-31'),
  title            text          check (char_length(title) <= 100),
  -- 'item': lines with quantity and price. 'account': amounts on a ledger.
  layout           text          not null check (layout in ('item', 'account')),
  price_with_tax   boolean       not null default false,
  gst_type         text          not null check (gst_type in ('Intra-State', 'Inter-State', 'Union Territory')),
  terms            text          check (char_length(terms) <= 5000),
  bank_ledger_id   bigint        references public.ledgers (id) on delete restrict,
  round_method     text          not null default 'normal' check (round_method in ('none', 'down', 'normal', 'up')),
  -- Typed instead of worked out.
  cess_typed       boolean       not null default false,
  round_typed      boolean       not null default false,
  -- gross: the lines. sub_total: with the charges, the taxable value. tax_total: GST and
  -- cess. total = sub_total + tax_total + adjustment_total + round_off.
  gross            numeric(14,2) not null default 0,
  charges_total    numeric(14,2) not null default 0,
  sub_total        numeric(14,2) not null default 0,
  cgst_total       numeric(14,2) not null default 0,
  sgst_total       numeric(14,2) not null default 0,
  igst_total       numeric(14,2) not null default 0,
  utgst_total      numeric(14,2) not null default 0,
  cess_amount      numeric(14,2) not null default 0,
  tax_total        numeric(14,2) not null default 0,
  adjustment_total numeric(14,2) not null default 0,
  round_off        numeric(14,2) not null default 0,
  total            numeric(14,2) not null default 0,
  -- The entry in the books; none once cancelled.
  voucher_id       bigint        unique references public.vouchers (id) on delete restrict,
  cancelled_at     timestamptz,
  cancelled_by     uuid          references auth.users (id) on delete set null,
  cancel_reason    text          check (char_length(cancel_reason) <= 500),
  -- One per opened form: sending the same form twice saves one invoice.
  request_id       uuid          unique,
  created_by       uuid          references auth.users (id) on delete set null,
  updated_by       uuid          references auth.users (id) on delete set null,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now(),
  constraint sales_invoices_adds_up check (
    total = sub_total + tax_total + adjustment_total + round_off and total >= 0 and total < 1e12
    and sub_total = gross + charges_total
    and tax_total = cgst_total + sgst_total + igst_total + utgst_total + cess_amount),
  constraint sales_invoices_posted_unless_cancelled check ((cancelled_at is null) = (voucher_id is not null))
);
create unique index if not exists sales_invoices_number_once on public.sales_invoices (financial_year, lower(regexp_replace(invoice_number, '\s+', '', 'g')));
create index if not exists sales_invoices_list_idx on public.sales_invoices (invoice_date desc, id desc);
create index if not exists sales_invoices_client_idx on public.sales_invoices (client_id);
create index if not exists sales_invoices_order_idx on public.sales_invoices (sales_order_id) where sales_order_id is not null;
create index if not exists sales_invoices_series_idx on public.sales_invoices (number_series_id, id) where number_series_id is not null;
create index if not exists sales_invoices_bank_idx on public.sales_invoices (bank_ledger_id) where bank_ledger_id is not null;

create table if not exists public.sales_invoice_lines (
  id                  bigint        generated always as identity primary key,
  invoice_id          bigint        not null references public.sales_invoices (id) on delete cascade,
  position            integer       not null,
  item_id             bigint        references public.items (id) on delete restrict,
  -- The sales ledger the line posts to: the one chosen, or the item's.
  ledger_id           bigint        not null references public.ledgers (id) on delete restrict,
  -- The item's or ledger's name on the day.
  name                text          not null check (char_length(name) between 1 and 300),
  description         text          check (char_length(description) <= 5000),
  hsn_code            text          check (hsn_code ~ '^[0-9]{1,8}$'),
  unit_id             bigint        references public.item_units (id) on delete restrict,
  -- Null in the amounts-only layout.
  quantity            numeric(16,4) check (quantity > 0 and quantity < 1e9),
  -- As typed: with tax in it when the invoice says price_with_tax.
  unit_price          numeric(16,4) not null check (unit_price >= 0 and unit_price < 1e12),
  -- 'amount' off each unit, 'percent' of the price, or 'total' off the line.
  discount_kind       text          check (discount_kind in ('amount', 'percent', 'total')),
  discount_value      numeric(16,4) check (discount_value > 0 and discount_value < 1e12),
  gst_kind            text          not null check (gst_kind in ('taxable', 'exempt', 'no_supply', 'na')),
  gst_rate            numeric(5,2)  check (gst_rate between 0 and 100),
  cess_rate           numeric(6,2)  check (cess_rate between 0 and 1000),
  sales_order_line_id bigint        references public.salesorderdocument (id) on delete set null,
  -- The line of the quote it bills (20261220120000_quotes.sql).
  quote_line_id       bigint,
  taxable_amount      numeric(14,2) not null,
  cgst_amount         numeric(14,2) not null default 0,
  sgst_amount         numeric(14,2) not null default 0,
  igst_amount         numeric(14,2) not null default 0,
  utgst_amount        numeric(14,2) not null default 0,
  tax_amount          numeric(14,2) not null default 0,
  cess_amount         numeric(14,2) not null default 0,
  constraint sales_invoice_lines_rate_by_kind check ((gst_kind = 'taxable') = (gst_rate is not null)),
  constraint sales_invoice_lines_discount_whole check ((discount_kind is null) = (discount_value is null)),
  constraint sales_invoice_lines_item_or_amount check (item_id is null or quantity is not null),
  constraint sales_invoice_lines_tax_adds_up check (tax_amount = cgst_amount + sgst_amount + igst_amount + utgst_amount),
  unique (invoice_id, position)
);
create index if not exists sales_invoice_lines_item_idx on public.sales_invoice_lines (item_id) where item_id is not null;
create index if not exists sales_invoice_lines_ledger_idx on public.sales_invoice_lines (ledger_id);
create index if not exists sales_invoice_lines_unit_idx on public.sales_invoice_lines (unit_id) where unit_id is not null;
create index if not exists sales_invoice_lines_so_line_idx on public.sales_invoice_lines (sales_order_line_id) where sales_order_line_id is not null;

create table if not exists public.invoice_charges (
  id           bigint        generated always as identity primary key,
  invoice_id   bigint        not null references public.sales_invoices (id) on delete cascade,
  -- 'charge': before tax, with GST of its own. 'adjustment': add / less after tax.
  kind         text          not null check (kind in ('charge', 'adjustment')),
  position     integer       not null,
  ledger_id    bigint        not null references public.ledgers (id) on delete restrict,
  name         text          not null,
  value        numeric(16,4) not null check (value > -1e12 and value < 1e12),
  is_percent   boolean       not null default false,
  base         text          check (base in ('taxable_and_gst', 'taxable', 'gross')),
  gst_rate     numeric(5,2)  check (gst_rate between 0 and 100),
  shown        boolean       not null default true,
  -- HisabKitab's "Include in assessable value": noted for the GST returns, it changes no amount.
  in_assessable boolean      not null default false,
  amount       numeric(14,2) not null,
  cgst_amount  numeric(14,2) not null default 0,
  sgst_amount  numeric(14,2) not null default 0,
  igst_amount  numeric(14,2) not null default 0,
  utgst_amount numeric(14,2) not null default 0,
  tax_amount   numeric(14,2) not null default 0,
  constraint invoice_charges_by_kind check (
    (kind = 'charge' and value >= 0 and base is null and not in_assessable)
    or (kind = 'adjustment' and base is not null and gst_rate is null and tax_amount = 0)),
  constraint invoice_charges_tax_adds_up check (tax_amount = cgst_amount + sgst_amount + igst_amount + utgst_amount)
);
create index if not exists invoice_charges_invoice_idx on public.invoice_charges (invoice_id);
create index if not exists invoice_charges_ledger_idx on public.invoice_charges (ledger_id);

create table if not exists public.invoice_files (
  id          bigint      generated always as identity primary key,
  invoice_id  bigint      not null references public.sales_invoices (id) on delete cascade,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 2097152),
  mime_type   text        not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint invoice_files_own_folder check (starts_with(file_path, 'invoice_files/' || invoice_id::text || '/'))
);
create index if not exists invoice_files_invoice_idx on public.invoice_files (invoice_id);

create table if not exists public.invoice_history (
  id         bigint      generated always as identity primary key,
  -- No foreign key: the history of a deleted invoice stays.
  invoice_id bigint      not null,
  action     text        not null check (action in ('changed', 'cancelled', 'deleted')),
  before     jsonb       not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists invoice_history_invoice_idx on public.invoice_history (invoice_id, id);

-- ── 4. The books ────────────────────────────────────────────────────────────

-- Ledgers the database posts to by itself. The key stays when someone renames one.
alter table public.ledgers add column if not exists system_key text unique
  check (system_key in ('output_cgst', 'output_sgst', 'output_igst', 'output_utgst', 'output_cess', 'round_off'));

-- A ledger of that name that exists already is taken, if it is in the right kind of group.
with wanted (key, name, root) as (values
  ('output_cgst', 'Output CGST', 'taxes_gst'), ('output_sgst', 'Output SGST', 'taxes_gst'), ('output_igst', 'Output IGST', 'taxes_gst'),
  ('output_utgst', 'Output UTGST', 'taxes_gst'), ('output_cess', 'Output Cess', 'taxes_gst'), ('round_off', 'Round Off', 'expense'))
update public.ledgers l set system_key = w.key
from wanted w, public.ledger_groups g
where g.id = l.group_id and g.root_code = w.root and l.client_id is null and l.vendor_id is null and l.system_key is null
  and public.party_name_key(l.name) = public.party_name_key(w.name)
  and not exists (select 1 from public.ledgers o where o.system_key = w.key);

insert into public.ledgers (group_id, name)
select g.id, w.name
from (values
  ('output_cgst', 'Output CGST', 'taxes_gst'), ('output_sgst', 'Output SGST', 'taxes_gst'), ('output_igst', 'Output IGST', 'taxes_gst'),
  ('output_utgst', 'Output UTGST', 'taxes_gst'), ('output_cess', 'Output Cess', 'taxes_gst'), ('round_off', 'Round Off', 'expense')) as w (key, name, root)
join public.ledger_groups g on g.code = w.root
where not exists (select 1 from public.ledgers l where l.system_key = w.key)
  and not exists (select 1 from public.ledgers l where l.client_id is null and l.vendor_id is null and public.party_name_key(l.name) = public.party_name_key(w.name));
update public.ledgers l set system_key = w.key
from (values ('output_cgst', 'Output CGST'), ('output_sgst', 'Output SGST'), ('output_igst', 'Output IGST'),
  ('output_utgst', 'Output UTGST'), ('output_cess', 'Output Cess'), ('round_off', 'Round Off')) as w (key, name)
where l.system_key is null and l.client_id is null and l.vendor_id is null
  and public.party_name_key(l.name) = public.party_name_key(w.name)
  and not exists (select 1 from public.ledgers o where o.system_key = w.key);

create or replace function public.system_ledgers_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception '"%" is used for invoices, so it cannot be deleted.', old.name using errcode = 'PT409';
  end if;
  if (select g.root_code from public.ledger_groups g where g.id = new.group_id)
     is distinct from (select g.root_code from public.ledger_groups g where g.id = old.group_id) then
    raise exception '"%" is used for invoices, so it stays in its main group.', old.name using errcode = 'PT409';
  end if;
  if not new.active then
    raise exception '"%" is used for invoices, so it stays active.', old.name using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.system_ledgers_stay() from public, anon, authenticated;
drop trigger if exists system_ledgers_stay on public.ledgers;
create trigger system_ledgers_stay
  before delete or update of group_id, active on public.ledgers
  for each row when (old.system_key is not null) execute function public.system_ledgers_stay();

-- Receipts made on the invoice form.
alter table public.vouchers add column if not exists from_invoice_id bigint references public.sales_invoices (id) on delete set null;
create index if not exists vouchers_from_invoice_idx on public.vouchers (from_invoice_id) where from_invoice_id is not null;

-- ── 5. Receipts settle invoices ─────────────────────────────────────────────

create table if not exists public.invoice_settlements (
  id               bigint        generated always as identity primary key,
  invoice_id       bigint        not null references public.sales_invoices (id) on delete restrict,
  voucher_id       bigint        not null references public.vouchers (id) on delete cascade,
  -- What this receipt takes off the invoice: received plus adjusted.
  amount           numeric(14,2) not null check (amount > 0 and amount < 1e12),
  -- Part of it booked to another ledger, such as TDS the client kept.
  adjust_ledger_id bigint        references public.ledgers (id) on delete restrict,
  adjust_amount    numeric(14,2) check (adjust_amount > 0),
  constraint invoice_settlements_adjust_whole check ((adjust_ledger_id is null) = (adjust_amount is null) and coalesce(adjust_amount, 0) <= amount),
  unique (invoice_id, voucher_id)
);
create index if not exists invoice_settlements_voucher_idx on public.invoice_settlements (voucher_id);
create index if not exists invoice_settlements_adjust_idx on public.invoice_settlements (adjust_ledger_id) where adjust_ledger_id is not null;

-- ── Who may do what ─────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['sales_invoices', 'sales_invoice_lines', 'invoice_charges', 'invoice_files', 'invoice_history', 'invoice_settlements'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    execute format('drop policy if exists "staff use invoices" on public.%I', t);
    execute format(
      'create policy "staff use invoices" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;
-- Invoices are written by the functions below only. Files are added in one's own name
-- or removed, never rewritten.
grant insert (invoice_id, file_name, file_path, file_size, mime_type), delete on public.invoice_files to authenticated;

select public.apply_crud_policies(t, '(select public.has_permission(''invoices.view''))', 'false', 'false', 'false')
from unnest(array['sales_invoices', 'sales_invoice_lines', 'invoice_charges', 'invoice_history']) as t;
select public.apply_crud_policies('invoice_settlements',
  '((select public.has_permission(''invoices.view'')) or (select public.has_permission(''payments.view'')))', 'false', 'false', 'false');
select public.apply_crud_policies('invoice_files',
  '(select public.has_permission(''invoices.view''))',
  $p$(uploaded_by = (select auth.uid()) and ((select public.has_permission('invoices.create')) or (select public.has_permission('invoices.edit'))))$p$,
  'false',
  '(select public.has_permission(''invoices.edit''))');

-- Sale entries are seen by whoever may see invoices.
select public.apply_crud_policies(t,
  $p$(case kind when 'journal' then (select public.has_permission('journals.view'))
               when 'sale' then (select public.has_permission('invoices.view'))
               else (select public.has_permission('payments.view')) end)$p$,
  'false', 'false', 'false')
from unnest(array['vouchers', 'voucher_history']) as t;

-- A file that no row names and whose invoice is gone: what deleting an invoice leaves behind.
create or replace function public.invoice_file_is_loose(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.invoice_files f where f.file_path = p_path)
    and not exists (select 1 from public.sales_invoices i where i.id::text = split_part(p_path, '/', 2))
$$;
revoke all on function public.invoice_file_is_loose(text) from public, anon;
grant execute on function public.invoice_file_is_loose(text) to authenticated;

-- Storage: invoice_files/<existing invoice id>/<file>. Nobody can overwrite a file.
drop policy if exists "staff read invoice files" on storage.objects;
create policy "staff read invoice files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'invoice_files'
    and (select public.is_staff())
    and (((select public.has_permission('invoices.view'))
          and exists (select 1 from public.sales_invoices i where i.id::text = (storage.foldername(objects.name))[2]))
      or ((select public.has_permission('invoices.delete')) and public.invoice_file_is_loose(objects.name)))
  );

drop policy if exists "staff upload files for a known invoice" on storage.objects;
create policy "staff upload files for a known invoice" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'invoice_files'
    and array_length(storage.foldername(name), 1) = 2
    and (select public.is_staff())
    and ((select public.has_permission('invoices.create')) or (select public.has_permission('invoices.edit')))
    and exists (select 1 from public.sales_invoices i where i.id::text = (storage.foldername(objects.name))[2])
  );

drop policy if exists "staff delete invoice files" on storage.objects;
create policy "staff delete invoice files" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'invoice_files'
    and (select public.is_staff())
    and (((select public.has_permission('invoices.edit'))
          and exists (select 1 from public.sales_invoices i where i.id::text = (storage.foldername(objects.name))[2]))
      or ((select public.has_permission('invoices.delete')) and public.invoice_file_is_loose(objects.name)))
  );

-- At most 10 files on one invoice.
create or replace function public.invoice_files_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.sales_invoices i where i.id = new.invoice_id for update;
  if (select count(*) from public.invoice_files f where f.invoice_id = new.invoice_id) >= 10 then
    raise exception 'An invoice can have at most 10 files.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.invoice_files_limit() from public, anon, authenticated;
drop trigger if exists invoice_files_limit on public.invoice_files;
create trigger invoice_files_limit
  before insert on public.invoice_files
  for each row execute function public.invoice_files_limit();

-- ── 6a. Numbers ─────────────────────────────────────────────────────────────

-- Is this number used by another document of the same kind in the same financial year?
create or replace function public.document_number_is_used(p_document text, p_number text, p_date date, p_except bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_document = 'sales_invoice' then exists (
      select 1 from public.sales_invoices i
      where lower(regexp_replace(i.invoice_number, '\s+', '', 'g')) = lower(regexp_replace(p_number, '\s+', '', 'g'))
        and i.financial_year = public.financial_year_of(p_date)
        and i.id is distinct from p_except)
    else public.order_number_is_used(p_document, p_number, p_date, p_except) end
$$;
revoke all on function public.document_number_is_used(text, text, date, bigint) from public, anon, authenticated;

-- The next free number of a series, without prefix and suffix: of orders or of invoices.
create or replace function public.number_series_next(p_series public.number_series, p_date date)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_last text;
  v_next bigint;
  v_body text;
  v_before text := public.number_series_text(p_series.prefix, p_date);
  v_after text := public.number_series_text(p_series.suffix, p_date);
begin
  if p_series.document = 'sales_invoice' then
    select i.number_body into v_last
    from public.sales_invoices i
    where i.number_series_id = p_series.id and i.number_body ~ '^[0-9]{1,15}$'
      and (not p_series.restart_yearly or i.financial_year = public.financial_year_of(p_date))
    order by i.id desc
    limit 1;
  else
    select s.number_body into v_last
    from public.salesorder s
    where s.number_series_id = p_series.id and s.number_body ~ '^[0-9]{1,15}$'
      and (not p_series.restart_yearly
           or public.financial_year_of(coalesce(s.order_date, (s.created_at at time zone 'Asia/Kolkata')::date)) = public.financial_year_of(p_date))
    order by s.id desc
    limit 1;
  end if;
  v_next := coalesce(v_last::bigint + 1, p_series.start_number::bigint);
  loop
    v_body := case when length(v_next::text) < length(p_series.start_number)
      then lpad(v_next::text, length(p_series.start_number), '0') else v_next::text end;
    exit when not public.document_number_is_used(p_series.document, v_before || v_body || v_after, p_date, null);
    v_next := v_next + 1;
  end loop;
  return v_body;
end
$$;
revoke all on function public.number_series_next(public.number_series, date) from public, anon, authenticated;

create or replace function public.number_series_in_use_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.is_default then
    raise exception 'The default series cannot be deleted. Choose another default first.' using errcode = 'PT409';
  end if;
  if exists (select 1 from public.salesorder s where s.number_series_id = old.id)
     or exists (select 1 from public.sales_invoices i where i.number_series_id = old.id) then
    raise exception '% numbered with "%", so it cannot be deleted. Make it inactive instead.',
      case when old.document = 'sales_invoice' then 'Invoices are' else 'Orders are' end, old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.number_series_in_use_stay() from public, anon, authenticated;

-- What the form shows before saving. Nothing is reserved: the number is given out on save.
create or replace function public.next_order_number(p_series bigint, p_date date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_series public.number_series;
  v_date date := coalesce(p_date, (now() at time zone 'Asia/Kolkata')::date);
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  select * into v_series from public.number_series s where s.id = p_series;
  if v_series.id is null then
    raise exception 'This number series was removed.' using errcode = 'PT404';
  end if;
  if not public.has_permission('settings.manage')
     and not public.has_permission(case when v_series.document = 'sales_invoice' then 'invoices.create' else v_series.document || 's.create' end)
     and not (v_series.document = 'sales_invoice' and public.has_permission('invoices.edit')) then
    raise exception 'You do not have permission to add these documents.' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'prefix', public.number_series_text(v_series.prefix, v_date),
    'body', case when v_series.method = 'manual' then null else public.number_series_next(v_series, v_date) end,
    'suffix', public.number_series_text(v_series.suffix, v_date));
end
$$;
revoke all on function public.next_order_number(bigint, date) from public, anon;
grant execute on function public.next_order_number(bigint, date) to authenticated;

-- Gives a new invoice its number, and checks a changed one: as salesorder_number() does
-- for orders.
create or replace function public.sales_invoice_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_series public.number_series;
  v_before text;
  v_after text;
begin
  if tg_op = 'UPDATE' then
    if new.number_series_id is distinct from old.number_series_id then
      raise exception 'The number series of a saved invoice cannot be changed.' using errcode = 'PT400';
    end if;
    new.number_body := old.number_body;
    if new.invoice_number is not distinct from old.invoice_number and new.financial_year = old.financial_year then
      return new;
    end if;
  end if;

  -- One invoice at a time, so that two people never get the same number.
  perform pg_advisory_xact_lock(hashtextextended('sales_invoices.number', 0));
  if new.number_series_id is not null then
    select * into v_series from public.number_series s where s.id = new.number_series_id;
  end if;

  if tg_op = 'INSERT' and new.number_series_id is not null then
    if v_series.id is null or not v_series.active or v_series.document <> 'sales_invoice' then
      raise exception 'This number series is not in use. Choose another one.' using errcode = 'PT409';
    end if;
    new.number_body := nullif(btrim(coalesce(new.number_body, '')), '');
    if v_series.method in ('automatic', 'automatic_multi_user') then
      new.number_body := null;
    elsif v_series.method = 'manual' and new.number_body is null then
      raise exception 'Enter the invoice number.' using errcode = 'PT400';
    elsif v_series.method = 'automatic_override' and new.number_body !~ '^[0-9]{1,12}$' then
      raise exception 'The number between prefix and suffix has up to 12 digits.' using errcode = 'PT400';
    elsif char_length(new.number_body) > 50 then
      raise exception 'The invoice number has up to 50 characters.' using errcode = 'PT400';
    end if;
    new.number_body := coalesce(new.number_body, public.number_series_next(v_series, new.invoice_date));
    new.invoice_number := public.number_series_text(v_series.prefix, new.invoice_date) || new.number_body || public.number_series_text(v_series.suffix, new.invoice_date);
  elsif tg_op = 'INSERT' then
    new.number_body := null;
  end if;

  new.invoice_number := btrim(coalesce(new.invoice_number, ''));
  if new.invoice_number = '' then
    raise exception 'Enter the invoice number.' using errcode = 'PT400';
  end if;
  if char_length(new.invoice_number) > 100 then
    raise exception 'The invoice number has up to 100 characters.' using errcode = 'PT400';
  end if;

  if tg_op = 'UPDATE' and v_series.id is not null and new.invoice_number is distinct from old.invoice_number then
    if v_series.method in ('automatic', 'automatic_multi_user') then
      raise exception 'This number was given out automatically, so it cannot be changed.' using errcode = 'PT409';
    end if;
    v_before := public.number_series_text(v_series.prefix, new.invoice_date);
    v_after := public.number_series_text(v_series.suffix, new.invoice_date);
    new.number_body := case
      when char_length(new.invoice_number) > char_length(v_before) + char_length(v_after)
        and left(new.invoice_number, char_length(v_before)) = v_before and right(new.invoice_number, char_length(v_after)) = v_after
      then substr(new.invoice_number, char_length(v_before) + 1, char_length(new.invoice_number) - char_length(v_before) - char_length(v_after)) end;
  end if;

  if public.document_number_is_used('sales_invoice', new.invoice_number, new.invoice_date, new.id) then
    raise exception 'The number % is already used in this financial year.', new.invoice_number using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.sales_invoice_number() from public, anon, authenticated;
drop trigger if exists sales_invoice_number on public.sales_invoices;
create trigger sales_invoice_number
  before insert or update of invoice_number, number_series_id, number_body, invoice_date on public.sales_invoices
  for each row execute function public.sales_invoice_number();

-- ── 6b. Settlements stay within what was received and what is owed ──────────

-- Checked at the end of the transaction, whoever changed the receipt, the invoice or
-- the settlement: a receipt settles at most what it credits the client, an invoice is
-- settled at most up to its total, and both are of the same client.
create or replace function public.invoice_settlements_fit(p_voucher bigint, p_invoice bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_bad text;
begin
  if p_voucher is not null then
    if exists (select 1 from public.invoice_settlements x join public.vouchers v on v.id = x.voucher_id where x.voucher_id = p_voucher and v.kind <> 'receipt') then
      raise exception 'Only a receipt settles invoices.' using errcode = 'PT409';
    end if;
    -- For every client: what the receipt settles of their invoices, against what it
    -- credits them. A client it credits nothing has nothing settled.
    select 'Receipt ' || (select v.number from public.vouchers v where v.id = p_voucher) || ' settles ' || s.settled
        || ' of invoices of ' || (select c.company_name from public.clients c where c.id = s.client_id) || ', more than it received from them.' into v_bad
    from (
      select i.client_id, sum(x.amount) as settled
      from public.invoice_settlements x join public.sales_invoices i on i.id = x.invoice_id
      where x.voucher_id = p_voucher group by i.client_id) s
    where s.settled > coalesce((
      select sum(l.credit) - sum(l.debit) from public.voucher_lines l
      join public.ledgers pl on pl.id = l.ledger_id where l.voucher_id = p_voucher and pl.client_id = s.client_id), 0)
    limit 1;
    if v_bad is not null then
      raise exception '%', v_bad using errcode = 'PT409';
    end if;
    if exists (
      select 1 from public.invoice_settlements x
      where x.voucher_id = p_voucher and x.adjust_ledger_id is not null
      group by x.adjust_ledger_id
      having sum(x.adjust_amount) > coalesce((select sum(l.debit) from public.voucher_lines l where l.voucher_id = p_voucher and l.ledger_id = x.adjust_ledger_id), 0)) then
      raise exception 'What is adjusted on invoices must be entered on that ledger in the receipt.' using errcode = 'PT409';
    end if;
  end if;
  if p_invoice is not null then
    select 'Receipts already settle ' || s.settled || ' of invoice ' || i.invoice_number || ', more than its total of ' || i.total || '.' into v_bad
    from public.sales_invoices i
    join lateral (select sum(x.amount) as settled from public.invoice_settlements x where x.invoice_id = i.id) s on true
    where i.id = p_invoice and s.settled > i.total;
    if v_bad is not null then
      raise exception '%', v_bad using errcode = 'PT409';
    end if;
    if exists (select 1 from public.sales_invoices i where i.id = p_invoice and i.cancelled_at is not null
               and exists (select 1 from public.invoice_settlements x where x.invoice_id = i.id)) then
      raise exception 'A cancelled invoice cannot be settled.' using errcode = 'PT409';
    end if;
  end if;
end
$$;
revoke all on function public.invoice_settlements_fit(bigint, bigint) from public, anon, authenticated;

create or replace function public.invoice_settlements_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'invoice_settlements' then
    perform public.invoice_settlements_fit(coalesce(new.voucher_id, old.voucher_id), coalesce(new.invoice_id, old.invoice_id));
  elsif tg_table_name = 'voucher_lines' then
    if exists (select 1 from public.vouchers v where v.id = coalesce(new.voucher_id, old.voucher_id)) then
      perform public.invoice_settlements_fit(coalesce(new.voucher_id, old.voucher_id), null);
    end if;
  else
    perform public.invoice_settlements_fit(null, coalesce(new.id, old.id));
  end if;
  return null;
end
$$;
revoke all on function public.invoice_settlements_check() from public, anon, authenticated;

drop trigger if exists invoice_settlements_check on public.invoice_settlements;
create constraint trigger invoice_settlements_check
  after insert or update on public.invoice_settlements
  deferrable initially deferred
  for each row execute function public.invoice_settlements_check();
drop trigger if exists invoice_settlements_check on public.voucher_lines;
create constraint trigger invoice_settlements_check
  after insert or update or delete on public.voucher_lines
  deferrable initially deferred
  for each row execute function public.invoice_settlements_check();
drop trigger if exists invoice_settlements_check on public.sales_invoices;
create constraint trigger invoice_settlements_check
  after update of total, client_id, cancelled_at on public.sales_invoices
  deferrable initially deferred
  for each row execute function public.invoice_settlements_check();

-- A sale entry is the invoice's: save_voucher() and delete_vouchers() never touch one.
create or replace function public.delete_vouchers(p_ids bigint[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_row public.vouchers;
  v_deleted jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  if not (public.has_permission('payments.delete') or public.has_permission('journals.delete')) then
    raise exception 'You do not have permission to delete entries.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 entries to delete.' using errcode = 'PT400';
  end if;
  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select * into v_row from public.vouchers v where v.id = v_id for update;
    continue when not found;
    if v_row.kind = 'sale' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.number, 'reason', 'An invoice made this entry. Change or cancel the invoice instead.'));
      continue;
    end if;
    perform public.voucher_require(v_row.kind, 'delete');
    begin
      perform public.voucher_date_is_open(v_row.voucher_date);
      insert into public.voucher_history (voucher_id, kind, action, before, changed_by)
      values (v_id, v_row.kind, 'deleted', public.voucher_json(v_id), auth.uid());
      delete from public.vouchers where id = v_id;
      v_deleted := v_deleted || to_jsonb(v_id);
    exception when sqlstate 'PT409' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.number, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept);
end
$$;
revoke all on function public.delete_vouchers(bigint[]) from public, anon;
grant execute on function public.delete_vouchers(bigint[]) to authenticated;

-- ── 6c. Reading ─────────────────────────────────────────────────────────────

-- An invoice with everything that belongs to it. No permission check: the callers do that.
create or replace function public.invoice_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(i) || jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(l) order by l.position) from public.sales_invoice_lines l where l.invoice_id = i.id), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(to_jsonb(c) order by c.kind desc, c.position) from public.invoice_charges c where c.invoice_id = i.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.id) from public.invoice_files f where f.invoice_id = i.id), '[]'::jsonb),
    -- Received on the invoice form.
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'voucher_date', v.voucher_date, 'payment_mode', v.payment_mode,
        'reference_number', v.reference_number, 'updated_at', v.updated_at,
        'ledger_id', (select l.ledger_id from public.voucher_lines l where l.voucher_id = v.id and l.debit > 0 order by l.position limit 1),
        'amount', coalesce((select sum(x.amount) from public.invoice_settlements x where x.voucher_id = v.id and x.invoice_id = i.id), 0)) order by v.voucher_date, v.id)
      from public.vouchers v where v.from_invoice_id = i.id and v.kind = 'receipt'), '[]'::jsonb),
    -- Every receipt that settles some of it.
    'settlements', coalesce((
      select jsonb_agg(jsonb_build_object('voucher_id', v.id, 'number', v.number, 'voucher_date', v.voucher_date, 'amount', x.amount,
        'adjust_amount', x.adjust_amount, 'from_invoice', v.from_invoice_id = i.id) order by v.voucher_date, v.id)
      from public.invoice_settlements x join public.vouchers v on v.id = x.voucher_id where x.invoice_id = i.id), '[]'::jsonb),
    'settled', coalesce((select sum(x.amount) from public.invoice_settlements x where x.invoice_id = i.id), 0),
    'changes', (select count(*) from public.invoice_history h where h.invoice_id = i.id))
  from public.sales_invoices i
  where i.id = p_id
$$;
revoke all on function public.invoice_json(bigint) from public, anon, authenticated;

create or replace function public.get_invoice(p_id bigint)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('invoices.view') then
    raise exception 'You do not have permission to view invoices.' using errcode = 'PT403';
  end if;
  return public.invoice_json(p_id);
end
$$;
revoke all on function public.get_invoice(bigint) from public, anon;
grant execute on function public.get_invoice(bigint) to authenticated;

-- What the invoice form and PDF need that few people may open themselves: our company,
-- the settings, ledgers to book on (by name only), bank accounts for the PDF and the bank
-- and cash ledgers money can be received in.
create or replace function public.invoice_choices()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not (public.has_permission('invoices.view') or public.has_permission('invoices.create')) then
    raise exception 'You do not have permission to view invoices.' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'company', (
      select to_jsonb(p) - 'id' - 'profile_code' - 'created_at' - 'updated_at' - 'invoice_prefix' - 'invoice_terms_days'
      from public.organization_profiles p order by p.created_at, p.id limit 1),
    'settings', (select to_jsonb(o) from public.order_settings o where o.document = 'sales_invoice'),
    'ledgers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'nature', g.nature, 'root', g.root_code, 'active', l.active) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where l.client_id is null and l.vendor_id is null),
    'banks', (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'active', l.active, 'bank_name', l.bank_name, 'account_holder', l.account_holder,
        'account_number', l.account_number, 'ifsc', l.ifsc, 'bank_branch', l.bank_branch, 'upi_id', l.upi_id) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where g.root_code = 'bank' and l.client_id is null and l.vendor_id is null),
    'locked_until', (select b.locked_until from public.books_lock b));
end
$$;
revoke all on function public.invoice_choices() from public, anon;
grant execute on function public.invoice_choices() to authenticated;

-- The invoices of a client that are not cancelled, with what is still owed: for settling
-- them on a receipt. p_voucher: the receipt being changed, whose own settlements count
-- as not made.
create or replace function public.open_invoices(p_client bigint, p_voucher bigint default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not (public.has_permission('payments.record') or public.has_permission('payments.edit')) then
    raise exception 'You do not have permission to add receipts.' using errcode = 'PT403';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'invoice_date', i.invoice_date, 'total', i.total,
      'settled', s.settled, 'due', i.total - s.settled) order by i.invoice_date, i.id)
    from public.sales_invoices i
    join lateral (select coalesce(sum(x.amount), 0) as settled from public.invoice_settlements x where x.invoice_id = i.id and x.voucher_id is distinct from p_voucher) s on true
    where i.client_id = p_client and i.cancelled_at is null
      and (i.total > s.settled or exists (select 1 from public.invoice_settlements x where x.invoice_id = i.id and x.voucher_id = p_voucher))), '[]'::jsonb);
end
$$;
revoke all on function public.open_invoices(bigint, bigint) from public, anon;
grant execute on function public.open_invoices(bigint, bigint) to authenticated;

-- ── 6d. Posting ─────────────────────────────────────────────────────────────

-- The next free number of a kind of voucher in a financial year: one more than the
-- highest number made of digits only.
create or replace function public.voucher_next_number(p_kind text, p_year integer)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce(max(v.number::bigint), 0) + 1)::text
  from public.vouchers v
  where v.kind = p_kind and v.financial_year = p_year and v.number ~ '^[0-9]{1,15}$'
$$;
revoke all on function public.voucher_next_number(text, integer) from public, anon, authenticated;

create or replace function public.system_ledger(p_key text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  select l.id into v_id from public.ledgers l where l.system_key = p_key;
  if v_id is null then
    raise exception 'The ledger for % is missing. Ask an administrator to run the database update again.', replace(p_key, '_', ' ') using errcode = 'PT409';
  end if;
  return v_id;
end
$$;
revoke all on function public.system_ledger(text) from public, anon, authenticated;

-- Enters the invoice in the books, replacing what it entered before. Every ledger gets
-- one line on the side it ends on.
create or replace function public.invoice_post(p_id bigint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_inv public.sales_invoices;
  v_party bigint;
  v_voucher bigint;
begin
  select * into v_inv from public.sales_invoices i where i.id = p_id;
  select l.id into v_party from public.ledgers l where l.client_id = v_inv.client_id;
  if v_party is null then
    raise exception 'This client has no ledger.' using errcode = 'PT409';
  end if;
  v_voucher := v_inv.voucher_id;
  if v_voucher is null then
    insert into public.vouchers (kind, number, voucher_date, narration, created_by, updated_by)
    values ('sale', v_inv.invoice_number, v_inv.invoice_date, left('Invoice ' || v_inv.invoice_number, 1000), auth.uid(), auth.uid())
    returning id into v_voucher;
    update public.sales_invoices set voucher_id = v_voucher where id = p_id;
  else
    update public.vouchers set number = v_inv.invoice_number, voucher_date = v_inv.invoice_date,
      narration = left('Invoice ' || v_inv.invoice_number, 1000), updated_by = auth.uid(), updated_at = now()
    where id = v_voucher;
    delete from public.voucher_lines where voucher_id = v_voucher;
  end if;

  -- Credit is positive here.
  with entry (ledger_id, amount) as (
    select v_party, -v_inv.total
    union all select l.ledger_id, l.taxable_amount from public.sales_invoice_lines l where l.invoice_id = p_id
    union all select c.ledger_id, c.amount from public.invoice_charges c where c.invoice_id = p_id
    union all select public.system_ledger('output_cgst'), v_inv.cgst_total where v_inv.cgst_total <> 0
    union all select public.system_ledger('output_sgst'), v_inv.sgst_total where v_inv.sgst_total <> 0
    union all select public.system_ledger('output_igst'), v_inv.igst_total where v_inv.igst_total <> 0
    union all select public.system_ledger('output_utgst'), v_inv.utgst_total where v_inv.utgst_total <> 0
    union all select public.system_ledger('output_cess'), v_inv.cess_amount where v_inv.cess_amount <> 0
    union all select public.system_ledger('round_off'), v_inv.round_off where v_inv.round_off <> 0
  ), net as (
    select e.ledger_id, sum(e.amount) as amount, min(case when e.ledger_id = v_party then 0 else 1 end) as party_first
    from entry e group by e.ledger_id having sum(e.amount) <> 0
  )
  insert into public.voucher_lines (voucher_id, position, ledger_id, debit, credit)
  select v_voucher, row_number() over (order by n.party_first, n.amount < 0 desc, n.ledger_id),
    n.ledger_id, greatest(-n.amount, 0), greatest(n.amount, 0)
  from net n;
end
$$;
revoke all on function public.invoice_post(bigint) from public, anon, authenticated;

-- ── 6e. Saving ──────────────────────────────────────────────────────────────

-- Adds an invoice (p_id null) or changes one, with its lines, charges and the money
-- received on it: all of it, or none. Amounts are worked out here; those sent are ignored.
--   p_invoice   every column of the form. updated_at: the row the form was opened with.
--   p_lines     in order.
--   p_charges   in order, each 'charge' or 'adjustment'.
--   p_payments  null: the receipts made on this form stay as they are. Otherwise all of
--               them: { id (null for a new one), ledger_id (bank or cash), voucher_date,
--               amount, payment_mode, reference_number }.
-- Returns the invoice as get_invoice() does, with "repeated": true when this form was
-- saved before.
create or replace function public.save_invoice(p_id bigint, p_invoice jsonb, p_lines jsonb, p_charges jsonb default '[]'::jsonb, p_payments jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_in public.sales_invoices;
  v_old public.sales_invoices;
  v_line public.sales_invoice_lines;
  v_lines public.sales_invoice_lines[] := '{}';
  v_charge public.invoice_charges;
  v_rows public.invoice_charges[] := '{}';
  v_tax record;
  v_item record;
  v_id bigint;
  v_entry record;
  v_unit numeric;
  v_net numeric;
  v_gross numeric := 0;
  v_charges numeric := 0;
  v_cgst numeric := 0;
  v_sgst numeric := 0;
  v_igst numeric := 0;
  v_utgst numeric := 0;
  v_cess numeric := 0;
  v_base numeric;
  v_less numeric := 0;
  v_before numeric;
  v_client record;
  v_pay record;
  v_party bigint;
  v_voucher bigint;
  v_paid numeric := 0;
  v_keep bigint[] := '{}';
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if jsonb_typeof(p_invoice) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_charges) is distinct from 'array'
     or (p_payments is not null and jsonb_typeof(p_payments) <> 'array') then
    raise exception 'The invoice could not be read.' using errcode = 'PT400';
  end if;
  if not public.has_permission(case when p_id is null then 'invoices.create' else 'invoices.edit' end) then
    raise exception 'You do not have permission to % invoices.', case when p_id is null then 'add' else 'edit' end using errcode = 'PT403';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception 'An invoice has between 1 and 200 lines.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_charges) > 40 or coalesce(jsonb_array_length(p_payments), 0) > 20 then
    raise exception 'An invoice has at most 40 charges and 20 payments.' using errcode = 'PT400';
  end if;
  v_in := jsonb_populate_record(null::public.sales_invoices, p_invoice);

  if p_id is null and v_in.request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('sales_invoices.request:' || v_in.request_id, 0));
    select i.id into v_id from public.sales_invoices i where i.request_id = v_in.request_id;
    if found then
      if (select i.created_by from public.sales_invoices i where i.id = v_id) is distinct from auth.uid() then
        raise exception 'The invoice could not be read.' using errcode = 'PT400';
      end if;
      return public.invoice_json(v_id) || '{"repeated": true}'::jsonb;
    end if;
  end if;
  if p_id is not null then
    select * into v_old from public.sales_invoices i where i.id = p_id for update;
    if v_old.id is null then
      raise exception 'This invoice was removed.' using errcode = 'PT404';
    end if;
    if v_old.cancelled_at is not null then
      raise exception 'This invoice is cancelled, so it cannot be changed.' using errcode = 'PT409';
    end if;
    if v_in.updated_at is distinct from v_old.updated_at then
      raise exception 'Someone else changed this invoice meanwhile. Open it again to see what is new.' using errcode = 'PT409';
    end if;
    perform public.voucher_date_is_open(v_old.invoice_date);
  end if;

  if v_in.layout is null or v_in.layout not in ('item', 'account') or v_in.gst_type is null or v_in.gst_type not in ('Intra-State', 'Inter-State', 'Union Territory') then
    raise exception 'The invoice could not be read.' using errcode = 'PT400';
  end if;
  if v_in.invoice_date is null or v_in.invoice_date not between '2000-01-01' and '2100-12-31' then
    raise exception 'Enter the invoice date.' using errcode = 'PT400';
  end if;
  perform public.voucher_date_is_open(v_in.invoice_date);
  v_in.round_method := coalesce(v_in.round_method, 'normal');

  -- Who it is for. An invoice keeps the client's name of the day it was first saved for
  -- that client.
  select c.id, c.company_name into v_client from public.clients c where c.id = v_in.client_id;
  if v_client.id is null then
    raise exception 'Choose the client.' using errcode = 'PT400';
  end if;
  select l.id into v_party from public.ledgers l where l.client_id = v_client.id;
  if v_party is null then
    raise exception 'This client has no ledger.' using errcode = 'PT409';
  end if;
  if v_in.sales_order_id is not null and v_in.sales_order_id is distinct from v_old.sales_order_id
     and not exists (select 1 from public.salesorder s where s.id = v_in.sales_order_id and s.vendor_address_id is null and s.cancelled_at is null) then
    raise exception 'The sales order was removed or cancelled.' using errcode = 'PT400';
  end if;
  if v_in.bank_ledger_id is distinct from v_old.bank_ledger_id and v_in.bank_ledger_id is not null and not exists (
    select 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = v_in.bank_ledger_id and g.root_code = 'bank' and l.active and l.client_id is null and l.vendor_id is null) then
    raise exception 'Choose a bank account.' using errcode = 'PT400';
  end if;

  -- ── What every line comes to
  for v_entry in select e.value as line, e.ordinality::integer as position from jsonb_array_elements(p_lines) with ordinality as e loop
    v_line := jsonb_populate_record(null::public.sales_invoice_lines, v_entry.line);
    v_line.position := v_entry.position;
    v_line.gst_kind := coalesce(v_line.gst_kind, 'na');
    if v_line.gst_kind <> 'taxable' then v_line.gst_rate := null; end if;
    if v_line.gst_kind = 'taxable' and v_line.gst_rate is null then
      raise exception 'Line %: choose the GST rate.', v_line.position using errcode = 'PT400';
    end if;
    if v_in.layout = 'account' then
      v_line.quantity := null; v_line.unit_id := null; v_line.item_id := null;
      if v_line.discount_kind is not null and v_line.discount_kind <> 'total' then
        v_line.discount_kind := 'total';
      end if;
      select l.id, l.name, l.active, g.nature into v_item
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where l.id = v_line.ledger_id and l.client_id is null and l.vendor_id is null;
      if v_item.id is null or v_item.nature <> 'income' then
        raise exception 'Line %: choose an income ledger.', v_line.position using errcode = 'PT400';
      end if;
      v_line.name := v_item.name;
    else
      if v_line.quantity is null or not (v_line.quantity > 0 and v_line.quantity < 1e9) then
        raise exception 'Line %: enter the quantity.', v_line.position using errcode = 'PT400';
      end if;
      select i.id, i.name, i.income_ledger_id into v_item from public.items i where i.id = v_line.item_id;
      if v_item.id is null then
        raise exception 'Line %: choose the item.', v_line.position using errcode = 'PT400';
      end if;
      v_line.name := v_item.name;
      v_line.ledger_id := v_item.income_ledger_id;
    end if;
    if v_line.unit_price is null or not (v_line.unit_price >= 0 and v_line.unit_price < 1e12) then
      raise exception 'Line %: enter the price.', v_line.position using errcode = 'PT400';
    end if;
    if v_line.discount_kind is null or coalesce(v_line.discount_value, 0) = 0 then
      v_line.discount_kind := null; v_line.discount_value := null;
    elsif v_line.discount_kind not in ('amount', 'percent', 'total') or v_line.discount_value < 0
       or (v_line.discount_kind = 'amount' and v_line.discount_value > v_line.unit_price)
       or (v_line.discount_kind = 'percent' and v_line.discount_value > 100)
       or (v_line.discount_kind = 'total' and v_line.discount_value > coalesce(v_line.quantity, 1) * v_line.unit_price) then
      raise exception 'Line %: the discount is more than the price.', v_line.position using errcode = 'PT400';
    end if;

    -- As src/lib/orderTotals.js: a discount on the unit before tax comes out of it, one on
    -- the line after the quantity.
    if v_line.discount_kind = 'total' then
      v_unit := coalesce(v_line.quantity, 1) * v_line.unit_price - v_line.discount_value;
      v_line.taxable_amount := round(case when coalesce(v_in.price_with_tax, false) and v_line.gst_rate > 0 then v_unit * 100 / (100 + v_line.gst_rate) else v_unit end, 2);
    else
      v_unit := case v_line.discount_kind
        when 'amount' then v_line.unit_price - v_line.discount_value
        when 'percent' then round(v_line.unit_price * (100 - v_line.discount_value) / 100, 4)
        else v_line.unit_price end;
      v_net := case when coalesce(v_in.price_with_tax, false) and v_line.gst_rate > 0 then round(v_unit * 100 / (100 + v_line.gst_rate), 2) else v_unit end;
      v_line.taxable_amount := round(coalesce(v_line.quantity, 1) * v_net, 2);
    end if;
    select * into v_tax from public.order_tax(v_line.taxable_amount, v_line.gst_rate, v_in.gst_type);
    v_line.cgst_amount := v_tax.cgst;
    v_line.sgst_amount := v_tax.sgst;
    v_line.igst_amount := v_tax.igst;
    v_line.utgst_amount := v_tax.utgst;
    v_line.tax_amount := v_tax.cgst + v_tax.sgst + v_tax.igst + v_tax.utgst;
    v_line.cess_amount := round(v_line.taxable_amount * coalesce(v_line.cess_rate, 0) / 100, 2);
    v_gross := v_gross + v_line.taxable_amount;
    v_cgst := v_cgst + v_tax.cgst;
    v_sgst := v_sgst + v_tax.sgst;
    v_igst := v_igst + v_tax.igst;
    v_utgst := v_utgst + v_tax.utgst;
    v_cess := v_cess + v_line.cess_amount;
    v_line.description := nullif(btrim(v_line.description, E' \n\r\t'), '');
    v_line.hsn_code := nullif(btrim(v_line.hsn_code), '');

    if v_line.sales_order_line_id is not null and (v_in.sales_order_id is null or not exists (
      select 1 from public.salesorderdocument d
      where d.id = v_line.sales_order_line_id and d.sales_order_id = v_in.sales_order_id and d.purchase_order_id is null)) then
      v_line.sales_order_line_id := null;
    end if;
    if v_in.quote_id is null then v_line.quote_line_id := null; end if;
    v_lines := v_lines || v_line;
  end loop;

  -- ── Charges, then what is added or taken off after tax
  for v_entry in
    select e.value as charge, e.ordinality::integer as position from jsonb_array_elements(p_charges) with ordinality as e
    order by (e.value ->> 'kind') = 'adjustment', e.ordinality
  loop
    v_charge := jsonb_populate_record(null::public.invoice_charges, v_entry.charge);
    select l.id, l.name, g.nature, g.root_code into v_item
    from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = v_charge.ledger_id and l.client_id is null and l.vendor_id is null and g.root_code not in ('bank', 'cash');
    if v_item.id is null then
      raise exception 'Choose the ledger of every charge.' using errcode = 'PT400';
    end if;
    if v_charge.value is null then
      raise exception 'Enter the amount of every charge.' using errcode = 'PT400';
    end if;
    v_charge.name := v_item.name;
    v_charge.is_percent := coalesce(v_charge.is_percent, false);
    if v_charge.kind = 'charge' then
      if v_charge.value < 0 then
        raise exception 'A charge cannot be less than zero. Take it off under Add / less.' using errcode = 'PT400';
      end if;
      v_charge.base := null;
      v_charge.in_assessable := false;
      v_charge.amount := case when v_charge.is_percent then round(v_gross * v_charge.value / 100, 2) else round(v_charge.value, 2) end;
      select * into v_tax from public.order_tax(v_charge.amount, v_charge.gst_rate, v_in.gst_type);
      v_charges := v_charges + v_charge.amount;
      v_cgst := v_cgst + v_tax.cgst;
      v_sgst := v_sgst + v_tax.sgst;
      v_igst := v_igst + v_tax.igst;
      v_utgst := v_utgst + v_tax.utgst;
    elsif v_charge.kind = 'adjustment' then
      v_charge.base := coalesce(v_charge.base, 'taxable_and_gst');
      v_charge.gst_rate := null;
      v_charge.in_assessable := coalesce(v_charge.in_assessable, false);
      v_base := case v_charge.base when 'gross' then v_gross when 'taxable' then v_gross + v_charges
        else v_gross + v_charges + v_cgst + v_sgst + v_igst + v_utgst + case when coalesce(v_in.cess_typed, false) then round(coalesce(v_in.cess_amount, 0), 2) else v_cess end end;
      v_charge.amount := case when v_charge.is_percent then round(v_base * v_charge.value / 100, 2) else round(v_charge.value, 2) end;
      select * into v_tax from public.order_tax(0, 0, v_in.gst_type);
      v_less := v_less + v_charge.amount;
    else
      raise exception 'The invoice could not be read.' using errcode = 'PT400';
    end if;
    v_charge.position := v_entry.position;
    v_charge.shown := coalesce(v_charge.shown, true);
    v_charge.cgst_amount := v_tax.cgst;
    v_charge.sgst_amount := v_tax.sgst;
    v_charge.igst_amount := v_tax.igst;
    v_charge.utgst_amount := v_tax.utgst;
    v_charge.tax_amount := v_tax.cgst + v_tax.sgst + v_tax.igst + v_tax.utgst;
    v_rows := v_rows || v_charge;
  end loop;

  -- ── Totals
  if coalesce(v_in.cess_typed, false) then
    v_cess := round(coalesce(v_in.cess_amount, 0), 2);
    if v_cess < 0 then
      raise exception 'Cess cannot be less than zero.' using errcode = 'PT400';
    end if;
  end if;
  v_before := v_gross + v_charges + v_cgst + v_sgst + v_igst + v_utgst + v_cess + v_less;
  if coalesce(v_in.round_typed, false) then
    v_in.round_off := round(coalesce(v_in.round_off, 0), 2);
    if abs(v_in.round_off) > 100 then
      raise exception 'Rounding off changes the total by at most 100.' using errcode = 'PT400';
    end if;
  else
    v_in.round_off := case v_in.round_method when 'down' then floor(v_before) when 'up' then ceil(v_before) when 'normal' then round(v_before) else v_before end - v_before;
  end if;
  if v_before + v_in.round_off < 0 then
    raise exception 'The total cannot be less than zero.' using errcode = 'PT400';
  end if;
  if v_before + v_in.round_off >= 1e12 then
    raise exception 'The total is too large.' using errcode = 'PT400';
  end if;

  -- Of a client that receipts already pay this invoice for, it stays.
  if p_id is not null and v_client.id <> v_old.client_id and exists (
    select 1 from public.invoice_settlements x join public.vouchers v on v.id = x.voucher_id
    where x.invoice_id = p_id and (p_payments is null or v.from_invoice_id is distinct from p_id)) then
    raise exception 'Receipts settle this invoice, so its client cannot be changed.' using errcode = 'PT409';
  end if;

  -- ── Save it
  if p_id is null then
    -- The entry in the books comes first, because an invoice that is not cancelled has
    -- one; invoice_post() fills it in below.
    insert into public.vouchers (kind, number, voucher_date, created_by, updated_by)
    values ('sale', 'new ' || gen_random_uuid()::text, v_in.invoice_date, auth.uid(), auth.uid())
    returning id into v_voucher;
    insert into public.sales_invoices (
      number_series_id, number_body, invoice_number, invoice_date, client_id,
      party_name, party_gstin, party_pan, contact_person, billing_address, shipping_address, place_of_supply,
      sales_order_id, quote_id, po_number, po_date, title, layout, price_with_tax, gst_type, terms, bank_ledger_id,
      round_method, cess_typed, round_typed,
      gross, charges_total, sub_total, cgst_total, sgst_total, igst_total, utgst_total, cess_amount, tax_total,
      adjustment_total, round_off, total,
      voucher_id, request_id, created_by, updated_by
    ) values (
      v_in.number_series_id, v_in.number_body, v_in.invoice_number, v_in.invoice_date, v_client.id,
      v_client.company_name, v_in.party_gstin, v_in.party_pan, nullif(btrim(v_in.contact_person), ''), v_in.billing_address, v_in.shipping_address, nullif(btrim(v_in.place_of_supply), ''),
      v_in.sales_order_id, v_in.quote_id, nullif(btrim(v_in.po_number), ''), v_in.po_date, nullif(btrim(v_in.title), ''), v_in.layout, coalesce(v_in.price_with_tax, false), v_in.gst_type,
      nullif(btrim(v_in.terms, E' \n\r\t'), ''), v_in.bank_ledger_id,
      v_in.round_method, coalesce(v_in.cess_typed, false), coalesce(v_in.round_typed, false),
      v_gross, v_charges, v_gross + v_charges, v_cgst, v_sgst, v_igst, v_utgst, v_cess, v_cgst + v_sgst + v_igst + v_utgst + v_cess,
      v_less, v_in.round_off, v_before + v_in.round_off,
      v_voucher, v_in.request_id, auth.uid(), auth.uid()
    ) returning id into v_id;
  else
    v_id := p_id;
    insert into public.invoice_history (invoice_id, action, before, changed_by)
    values (p_id, 'changed', public.invoice_json(p_id), auth.uid());
    update public.sales_invoices i set
      invoice_number = coalesce(nullif(btrim(v_in.invoice_number), ''), i.invoice_number), invoice_date = v_in.invoice_date, client_id = v_client.id,
      party_name = case when v_client.id = v_old.client_id then i.party_name else v_client.company_name end,
      party_gstin = v_in.party_gstin, party_pan = v_in.party_pan, contact_person = nullif(btrim(v_in.contact_person), ''),
      billing_address = v_in.billing_address, shipping_address = v_in.shipping_address, place_of_supply = nullif(btrim(v_in.place_of_supply), ''),
      sales_order_id = v_in.sales_order_id, quote_id = v_in.quote_id, po_number = nullif(btrim(v_in.po_number), ''), po_date = v_in.po_date, title = nullif(btrim(v_in.title), ''),
      layout = v_in.layout, price_with_tax = coalesce(v_in.price_with_tax, false), gst_type = v_in.gst_type,
      terms = nullif(btrim(v_in.terms, E' \n\r\t'), ''), bank_ledger_id = v_in.bank_ledger_id,
      round_method = v_in.round_method, cess_typed = coalesce(v_in.cess_typed, false), round_typed = coalesce(v_in.round_typed, false),
      gross = v_gross, charges_total = v_charges, sub_total = v_gross + v_charges, cgst_total = v_cgst, sgst_total = v_sgst, igst_total = v_igst, utgst_total = v_utgst,
      cess_amount = v_cess, tax_total = v_cgst + v_sgst + v_igst + v_utgst + v_cess,
      adjustment_total = v_less, round_off = v_in.round_off, total = v_before + v_in.round_off,
      -- The time of this statement, so that even two changes in one transaction differ.
      updated_by = auth.uid(), updated_at = clock_timestamp()
    where i.id = v_id;
    delete from public.sales_invoice_lines where invoice_id = v_id;
    delete from public.invoice_charges where invoice_id = v_id;
  end if;

  insert into public.sales_invoice_lines (
    invoice_id, position, item_id, ledger_id, name, description, hsn_code, unit_id, quantity, unit_price,
    discount_kind, discount_value, gst_kind, gst_rate, cess_rate, sales_order_line_id, quote_line_id,
    taxable_amount, cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount, cess_amount)
  select v_id, l.position, l.item_id, l.ledger_id, l.name, l.description, l.hsn_code, l.unit_id, l.quantity, l.unit_price,
    l.discount_kind, l.discount_value, l.gst_kind, l.gst_rate, nullif(l.cess_rate, 0), l.sales_order_line_id, l.quote_line_id,
    l.taxable_amount, l.cgst_amount, l.sgst_amount, l.igst_amount, l.utgst_amount, l.tax_amount, l.cess_amount
  from unnest(v_lines) as l order by l.position;
  insert into public.invoice_charges (invoice_id, kind, position, ledger_id, name, value, is_percent, base, gst_rate, shown, in_assessable, amount, cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount)
  select v_id, c.kind, c.position, c.ledger_id, c.name, c.value, c.is_percent, c.base, c.gst_rate, c.shown, c.in_assessable, c.amount, c.cgst_amount, c.sgst_amount, c.igst_amount, c.utgst_amount, c.tax_amount
  from unnest(v_rows) as c;

  perform public.invoice_post(v_id);

  -- ── Money received on the form
  if p_payments is not null then
    for v_pay in
      select (e.value ->> 'id')::bigint as id, (e.value ->> 'ledger_id')::bigint as ledger_id, (e.value ->> 'voucher_date')::date as voucher_date,
        (e.value ->> 'amount')::numeric as amount, nullif(btrim(e.value ->> 'payment_mode'), '') as payment_mode,
        nullif(btrim(e.value ->> 'reference_number'), '') as reference_number, e.ordinality
      from jsonb_array_elements(p_payments) with ordinality as e
    loop
      if v_pay.amount is null or v_pay.amount <= 0 or v_pay.amount <> round(v_pay.amount, 2) or v_pay.amount >= 1e12 then
        raise exception 'Payment %: enter the amount received.', v_pay.ordinality using errcode = 'PT400';
      end if;
      if v_pay.voucher_date is null or v_pay.voucher_date not between '2000-01-01' and '2100-12-31' then
        raise exception 'Payment %: enter the date.', v_pay.ordinality using errcode = 'PT400';
      end if;
      if char_length(v_pay.payment_mode) > 30 or char_length(v_pay.reference_number) > 60 then
        raise exception 'Payment %: the mode or the reference is too long.', v_pay.ordinality using errcode = 'PT400';
      end if;
      if not exists (
        select 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id
        where l.id = v_pay.ledger_id and g.root_code in ('bank', 'cash') and l.client_id is null and l.vendor_id is null
          and (l.active or exists (select 1 from public.voucher_lines x where x.voucher_id = v_pay.id and x.ledger_id = l.id))) then
        raise exception 'Payment %: choose the bank or cash ledger it came into.', v_pay.ordinality using errcode = 'PT400';
      end if;
      perform public.voucher_date_is_open(v_pay.voucher_date);
      v_paid := v_paid + v_pay.amount;

      if v_pay.id is null then
        perform public.voucher_require('receipt', 'create');
        perform pg_advisory_xact_lock(hashtextextended('vouchers.number:receipt:' || public.financial_year_of(v_pay.voucher_date), 0));
        insert into public.vouchers (kind, number, voucher_date, payment_mode, reference_number, narration, from_invoice_id, created_by, updated_by)
        values ('receipt', public.voucher_next_number('receipt', public.financial_year_of(v_pay.voucher_date)), v_pay.voucher_date, v_pay.payment_mode, v_pay.reference_number,
          left('Received on invoice ' || (select i.invoice_number from public.sales_invoices i where i.id = v_id), 1000), v_id, auth.uid(), auth.uid())
        returning id into v_voucher;
      else
        select v.id into v_voucher from public.vouchers v where v.id = v_pay.id and v.from_invoice_id = v_id and v.kind = 'receipt' for update;
        if v_voucher is null then
          raise exception 'Payment %: this receipt was removed meanwhile. Open the invoice again.', v_pay.ordinality using errcode = 'PT409';
        end if;
        -- Settled on the Receipts page against other invoices too: changed there, not here.
        if exists (select 1 from public.invoice_settlements x where x.voucher_id = v_voucher and x.invoice_id <> v_id) then
          raise exception 'Receipt % also settles other invoices. Change it on the Receipts page.', (select v.number from public.vouchers v where v.id = v_voucher) using errcode = 'PT409';
        end if;
        if exists (select 1 from public.vouchers v where v.id = v_voucher and (v.voucher_date, v.payment_mode, v.reference_number) is distinct from (v_pay.voucher_date, v_pay.payment_mode, v_pay.reference_number))
           or exists (select 1 from public.voucher_lines x where x.voucher_id = v_voucher and x.debit > 0 and (x.ledger_id <> v_pay.ledger_id or x.debit <> v_pay.amount))
           or exists (select 1 from public.voucher_lines x join public.ledgers pl on pl.id = x.ledger_id where x.voucher_id = v_voucher and x.credit > 0 and pl.id <> v_party) then
          perform public.voucher_require('receipt', 'edit');
          perform public.voucher_date_is_open((select v.voucher_date from public.vouchers v where v.id = v_voucher));
          insert into public.voucher_history (voucher_id, kind, action, before, changed_by)
          values (v_voucher, 'receipt', 'changed', public.voucher_json(v_voucher), auth.uid());
          update public.vouchers set voucher_date = v_pay.voucher_date, payment_mode = v_pay.payment_mode, reference_number = v_pay.reference_number,
            updated_by = auth.uid(), updated_at = now()
          where id = v_voucher;
        end if;
        delete from public.invoice_settlements where voucher_id = v_voucher;
        delete from public.voucher_lines where voucher_id = v_voucher;
      end if;
      insert into public.voucher_lines (voucher_id, position, ledger_id, debit, credit)
      values (v_voucher, 1, v_pay.ledger_id, v_pay.amount, 0), (v_voucher, 2, v_party, 0, v_pay.amount);
      insert into public.invoice_settlements (invoice_id, voucher_id, amount) values (v_id, v_voucher, v_pay.amount);
      v_keep := v_keep || v_voucher;
    end loop;

    -- Receipts of this form that are not in the list any more.
    for v_voucher in select v.id from public.vouchers v where v.from_invoice_id = v_id and v.kind = 'receipt' and v.id <> all (v_keep) for update loop
      perform public.voucher_require('receipt', 'delete');
      perform public.voucher_date_is_open((select v.voucher_date from public.vouchers v where v.id = v_voucher));
      if exists (select 1 from public.invoice_settlements x where x.voucher_id = v_voucher and x.invoice_id <> v_id) then
        raise exception 'Receipt % also settles other invoices. Change it on the Receipts page.', (select v.number from public.vouchers v where v.id = v_voucher) using errcode = 'PT409';
      end if;
      insert into public.voucher_history (voucher_id, kind, action, before, changed_by)
      values (v_voucher, 'receipt', 'deleted', public.voucher_json(v_voucher), auth.uid());
      delete from public.vouchers where id = v_voucher;
    end loop;
  end if;

  return public.invoice_json(v_id);
end
$$;
revoke all on function public.save_invoice(bigint, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_invoice(bigint, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- ── 6f. Cancelling and deleting ─────────────────────────────────────────────

-- Cancels the invoices it may and says which it kept, and why. A cancelled invoice keeps
-- its number and content, leaves the books and cannot be changed again.
create or replace function public.cancel_invoices(p_ids bigint[], p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.sales_invoices;
  v_id bigint;
  v_done jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('invoices.edit') then
    raise exception 'You do not have permission to cancel invoices.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 or char_length(p_reason) > 500 then
    raise exception 'Choose between 1 and 100 invoices, with a reason of at most 500 characters.' using errcode = 'PT400';
  end if;
  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select * into v_row from public.sales_invoices i where i.id = v_id for update;
    continue when not found or v_row.cancelled_at is not null;
    begin
      perform public.voucher_date_is_open(v_row.invoice_date);
      if exists (select 1 from public.invoice_settlements x where x.invoice_id = v_id) then
        raise exception 'Receipts settle this invoice. Remove them first.' using errcode = 'PT409';
      end if;
      insert into public.invoice_history (invoice_id, action, before, changed_by)
      values (v_id, 'cancelled', public.invoice_json(v_id), auth.uid());
      update public.sales_invoices set voucher_id = null, cancelled_at = now(), cancelled_by = auth.uid(),
        cancel_reason = nullif(btrim(p_reason), ''), updated_by = auth.uid(), updated_at = clock_timestamp()
      where id = v_id;
      delete from public.vouchers where id = v_row.voucher_id;
      v_done := v_done || to_jsonb(v_id);
    exception when sqlstate 'PT409' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.invoice_number, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'kept', v_kept);
end
$$;
revoke all on function public.cancel_invoices(bigint[], text) from public, anon;
grant execute on function public.cancel_invoices(bigint[], text) to authenticated;

-- Deletes the invoices it may and says which it kept, and why. What each was stays in
-- invoice_history.
create or replace function public.delete_invoices(p_ids bigint[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.sales_invoices;
  v_id bigint;
  v_deleted jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('invoices.delete') then
    raise exception 'You do not have permission to delete invoices.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 invoices to delete.' using errcode = 'PT400';
  end if;
  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select * into v_row from public.sales_invoices i where i.id = v_id for update;
    continue when not found;
    begin
      perform public.voucher_date_is_open(v_row.invoice_date);
      if exists (select 1 from public.invoice_settlements x where x.invoice_id = v_id) then
        raise exception 'Receipts settle this invoice. Remove them first.' using errcode = 'PT409';
      end if;
      insert into public.invoice_history (invoice_id, action, before, changed_by)
      values (v_id, 'deleted', public.invoice_json(v_id), auth.uid());
      update public.vouchers set from_invoice_id = null where from_invoice_id = v_id;
      delete from public.sales_invoices where id = v_id;
      delete from public.vouchers where id = v_row.voucher_id;
      v_deleted := v_deleted || to_jsonb(v_id);
    exception when sqlstate 'PT409' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.invoice_number, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept);
end
$$;
revoke all on function public.delete_invoices(bigint[]) from public, anon;
grant execute on function public.delete_invoices(bigint[]) to authenticated;

-- ── 6g. Receipts that settle invoices ───────────────────────────────────────

-- save_voucher() for a receipt, and which invoices it settles, in one transaction.
-- p_settlements: [{ invoice_id, amount, adjust_ledger_id, adjust_amount }], all of them;
-- null keeps those there are.
create or replace function public.save_receipt(p_id bigint, p_voucher jsonb, p_lines jsonb, p_settlements jsonb default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_saved jsonb;
  v_id bigint;
begin
  if coalesce(p_voucher ->> 'kind', '') <> 'receipt' or (p_settlements is not null and jsonb_typeof(p_settlements) <> 'array') then
    raise exception 'The entry could not be read.' using errcode = 'PT400';
  end if;
  if coalesce(jsonb_array_length(p_settlements), 0) > 500 then
    raise exception 'A receipt settles at most 500 invoices.' using errcode = 'PT400';
  end if;
  v_saved := public.save_voucher(p_id, p_voucher, p_lines);
  v_id := (v_saved ->> 'id')::bigint;
  if p_settlements is not null then
    if exists (
      select 1 from jsonb_to_recordset(p_settlements) as x (invoice_id bigint, amount numeric, adjust_ledger_id bigint, adjust_amount numeric)
      where x.invoice_id is null or x.amount is null or x.amount <= 0 or x.amount <> round(x.amount, 2)
        or (x.adjust_ledger_id is null) <> (coalesce(x.adjust_amount, 0) = 0) or x.adjust_amount < 0 or x.adjust_amount <> round(x.adjust_amount, 2)
        or not exists (select 1 from public.sales_invoices i where i.id = x.invoice_id)) then
      raise exception 'Every settled invoice needs an amount of at least one paisa.' using errcode = 'PT400';
    end if;
    if exists (select 1 from jsonb_to_recordset(p_settlements) as x (invoice_id bigint) group by x.invoice_id having count(*) > 1) then
      raise exception 'Each invoice is settled once on a receipt.' using errcode = 'PT400';
    end if;
    -- Held until the end, so none is cancelled or changed meanwhile.
    perform 1 from public.sales_invoices i
    where i.id in (select (e.item ->> 'invoice_id')::bigint from jsonb_array_elements(p_settlements) as e (item))
    order by i.id for update;
    delete from public.invoice_settlements where voucher_id = v_id;
    insert into public.invoice_settlements (invoice_id, voucher_id, amount, adjust_ledger_id, adjust_amount)
    select x.invoice_id, v_id, x.amount, x.adjust_ledger_id, nullif(x.adjust_amount, 0)
    from jsonb_to_recordset(p_settlements) as x (invoice_id bigint, amount numeric, adjust_ledger_id bigint, adjust_amount numeric);
  end if;
  return v_saved || jsonb_build_object('settlements', coalesce((
    select jsonb_agg(to_jsonb(x) order by x.id) from public.invoice_settlements x where x.voucher_id = v_id), '[]'::jsonb));
end
$$;
revoke all on function public.save_receipt(bigint, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_receipt(bigint, jsonb, jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
