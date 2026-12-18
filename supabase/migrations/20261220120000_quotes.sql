-- Estimates and quotes, as in HisabKitab
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 4, and docs/decisions/0018).
--
--   1. Permissions: quotes.view, quotes.create, quotes.edit, quotes.delete, quotes.export.
--   2. Number series and the settings a new quote starts with.
--   3. quotes, quote_lines, quote_charges and quote_files. A quote is not in the books.
--   4. Invoices made from a quote: sales_invoices.quote_id and
--      sales_invoice_lines.quote_line_id (20261219120000_invoices.sql) get their foreign
--      keys here, and a trigger checks them.
--   5. Numbering knows quotes.
--   6. quote_json(), get_quote(), quote_choices(), quote_progress(), save_quote(),
--      set_quote_state() and delete_quotes().
--
-- One quote is titled "Estimate", "Quotation" or "Pro-forma Invoice", as HisabKitab does:
-- the title is printed, the rules are the same. A quote can be closed, reopened and
-- cancelled. Its status (open, expired, partly invoiced, fully invoiced, closed,
-- cancelled) follows from what invoices bill of its lines.
--
-- ORDER: after 20261219120000_invoices.sql, before the dashboard that uses it.
--
-- ROLLBACK: revert the dashboard. The tables can stay.

-- ── 1. Permissions ──────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('quotes.view',   'Estimates and quotes', 'view',   'View estimates and quotes',            null,                                               array['all'], false, null, 155),
  ('quotes.create', 'Estimates and quotes', 'create', 'Add estimates and quotes',             null,                                               array['all'], false, null, 156),
  ('quotes.edit',   'Estimates and quotes', 'edit',   'Edit, close and cancel quotes',        null,                                               array['all'], false, null, 157),
  ('quotes.delete', 'Estimates and quotes', 'delete', 'Delete estimates and quotes',          'Only a quote that no invoice was made from.',      array['all'], false, null, 158),
  ('quotes.export', 'Estimates and quotes', 'export', 'Export estimates and quotes',          null,                                               array['all'], false, null, 159)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

-- Whoever may do something with sales orders may do the same with quotes.
insert into public.template_permissions (template_id, permission_key, scope)
select distinct tp.template_id, 'quotes.' || split_part(tp.permission_key, '.', 2), 'all'
from public.template_permissions tp
where tp.permission_key in ('sales_orders.view', 'sales_orders.create', 'sales_orders.edit', 'sales_orders.delete', 'sales_orders.export')
on conflict do nothing;
-- The lines of a quote pick items.
insert into public.template_permissions (template_id, permission_key, scope)
select distinct tp.template_id, 'items.view', 'all'
from public.template_permissions tp where tp.permission_key in ('quotes.create', 'quotes.edit')
on conflict do nothing;

-- ── 2. Numbering and settings ───────────────────────────────────────────────

alter table public.number_series drop constraint if exists number_series_document_check;
alter table public.number_series
  add constraint number_series_document_check check (document in ('sales_order', 'purchase_order', 'sales_invoice', 'quote'));

insert into public.number_series (document, name, method, is_default)
select 'quote', 'Default series', 'manual', true
where not exists (select 1 from public.number_series s where s.document = 'quote' and s.is_default);

select public.apply_crud_policies('number_series',
  $p$((select public.has_permission('settings.manage'))
      or (document = 'sales_order' and ((select public.has_permission('sales_orders.view')) or (select public.has_permission('sales_orders.create'))))
      or (document = 'purchase_order' and ((select public.has_permission('purchase_orders.view')) or (select public.has_permission('purchase_orders.create'))))
      or (document = 'sales_invoice' and ((select public.has_permission('invoices.view')) or (select public.has_permission('invoices.create'))))
      or (document = 'quote' and ((select public.has_permission('quotes.view')) or (select public.has_permission('quotes.create')))))$p$,
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))');

alter table public.order_settings drop constraint if exists order_settings_document_check;
alter table public.order_settings
  add constraint order_settings_document_check check (document in ('sales_order', 'purchase_order', 'sales_invoice', 'quote'));
insert into public.order_settings (document, title) values ('quote', 'Quotation') on conflict do nothing;

select public.apply_crud_policies('order_settings',
  $p$((select public.has_permission('settings.manage'))
      or (select public.has_permission(case document when 'sales_invoice' then 'invoices.view' when 'quote' then 'quotes.view' else document || 's.view' end))
      or (select public.has_permission(case document when 'sales_invoice' then 'invoices.create' when 'quote' then 'quotes.create' else document || 's.create' end)))$p$,
  'false', '(select public.has_permission(''settings.manage''))', 'false');

-- ── 3. Quotes ───────────────────────────────────────────────────────────────

create table if not exists public.quotes (
  id               bigint        generated always as identity primary key,
  number_series_id bigint        references public.number_series (id),
  number_body      text,
  quote_number     text          not null check (quote_number = btrim(quote_number) and char_length(quote_number) between 1 and 100),
  quote_date       date          not null check (quote_date between '2000-01-01' and '2100-12-31'),
  financial_year   integer       generated always as (extract(year from (quote_date - interval '3 months'))::integer) stored,
  client_id        bigint        not null references public.clients (id) on delete restrict,
  -- The client as it was on the day of the quote.
  party_name       text          not null check (char_length(party_name) between 1 and 300),
  party_gstin      text          check (party_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$'),
  party_pan        text          check (party_pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  contact_person   text          check (char_length(contact_person) <= 150),
  billing_address  jsonb         check (jsonb_typeof(billing_address) = 'object' and pg_column_size(billing_address) <= 4096),
  shipping_address jsonb         check (jsonb_typeof(shipping_address) = 'object' and pg_column_size(shipping_address) <= 4096),
  place_of_supply  text          check (char_length(place_of_supply) <= 60),
  -- "Estimate", "Quotation", "Pro-forma Invoice" or any other: printed at the top.
  title            text          check (char_length(title) <= 100),
  valid_for        smallint,
  valid_unit       text,
  valid_until      date,
  layout           text          not null check (layout in ('item', 'account')),
  price_with_tax   boolean       not null default false,
  gst_type         text          not null check (gst_type in ('Intra-State', 'Inter-State', 'Union Territory')),
  terms            text          check (char_length(terms) <= 5000),
  bank_ledger_id   bigint        references public.ledgers (id) on delete restrict,
  round_method     text          not null default 'normal' check (round_method in ('none', 'down', 'normal', 'up')),
  cess_typed       boolean       not null default false,
  round_typed      boolean       not null default false,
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
  closed_at        timestamptz,
  closed_by        uuid          references auth.users (id) on delete set null,
  cancelled_at     timestamptz,
  cancelled_by     uuid          references auth.users (id) on delete set null,
  request_id       uuid          unique,
  created_by       uuid          references auth.users (id) on delete set null,
  updated_by       uuid          references auth.users (id) on delete set null,
  created_at       timestamptz   not null default now(),
  updated_at       timestamptz   not null default now(),
  constraint quotes_adds_up check (
    total = sub_total + tax_total + adjustment_total + round_off and total >= 0 and total < 1e12
    and sub_total = gross + charges_total
    and tax_total = cgst_total + sgst_total + igst_total + utgst_total + cess_amount),
  constraint quotes_valid_whole check (
    num_nonnulls(valid_for, valid_unit, valid_until) in (0, 3)
    and (valid_for is null or (valid_for between 1 and 999 and valid_unit in ('days', 'months')))),
  constraint quotes_one_end check (closed_at is null or cancelled_at is null)
);
create unique index if not exists quotes_number_once on public.quotes (financial_year, lower(regexp_replace(quote_number, '\s+', '', 'g')));
create index if not exists quotes_list_idx on public.quotes (quote_date desc, id desc);
create index if not exists quotes_client_idx on public.quotes (client_id);
create index if not exists quotes_series_idx on public.quotes (number_series_id, id) where number_series_id is not null;
create index if not exists quotes_bank_idx on public.quotes (bank_ledger_id) where bank_ledger_id is not null;

create table if not exists public.quote_lines (
  id             bigint        generated always as identity primary key,
  quote_id       bigint        not null references public.quotes (id) on delete cascade,
  position       integer       not null,
  item_id        bigint        references public.items (id) on delete restrict,
  -- The sales ledger an invoice of the line posts to: the one chosen, or the item's.
  ledger_id      bigint        not null references public.ledgers (id) on delete restrict,
  name           text          not null check (char_length(name) between 1 and 300),
  description    text          check (char_length(description) <= 5000),
  hsn_code       text          check (hsn_code ~ '^[0-9]{1,8}$'),
  unit_id        bigint        references public.item_units (id) on delete restrict,
  quantity       numeric(16,4) check (quantity > 0 and quantity < 1e9),
  unit_price     numeric(16,4) not null check (unit_price >= 0 and unit_price < 1e12),
  discount_kind  text          check (discount_kind in ('amount', 'percent', 'total')),
  discount_value numeric(16,4) check (discount_value > 0 and discount_value < 1e12),
  gst_kind       text          not null check (gst_kind in ('taxable', 'exempt', 'no_supply', 'na')),
  gst_rate       numeric(5,2)  check (gst_rate between 0 and 100),
  cess_rate      numeric(6,2)  check (cess_rate between 0 and 1000),
  taxable_amount numeric(14,2) not null,
  cgst_amount    numeric(14,2) not null default 0,
  sgst_amount    numeric(14,2) not null default 0,
  igst_amount    numeric(14,2) not null default 0,
  utgst_amount   numeric(14,2) not null default 0,
  tax_amount     numeric(14,2) not null default 0,
  cess_amount    numeric(14,2) not null default 0,
  constraint quote_lines_rate_by_kind check ((gst_kind = 'taxable') = (gst_rate is not null)),
  constraint quote_lines_discount_whole check ((discount_kind is null) = (discount_value is null)),
  constraint quote_lines_item_or_amount check (item_id is null or quantity is not null),
  constraint quote_lines_tax_adds_up check (tax_amount = cgst_amount + sgst_amount + igst_amount + utgst_amount),
  unique (quote_id, position)
);
create index if not exists quote_lines_item_idx on public.quote_lines (item_id) where item_id is not null;
create index if not exists quote_lines_ledger_idx on public.quote_lines (ledger_id);
create index if not exists quote_lines_unit_idx on public.quote_lines (unit_id) where unit_id is not null;

create table if not exists public.quote_charges (
  id            bigint        generated always as identity primary key,
  quote_id      bigint        not null references public.quotes (id) on delete cascade,
  kind          text          not null check (kind in ('charge', 'adjustment')),
  position      integer       not null,
  ledger_id     bigint        not null references public.ledgers (id) on delete restrict,
  name          text          not null,
  value         numeric(16,4) not null check (value > -1e12 and value < 1e12),
  is_percent    boolean       not null default false,
  base          text          check (base in ('taxable_and_gst', 'taxable', 'gross')),
  gst_rate      numeric(5,2)  check (gst_rate between 0 and 100),
  shown         boolean       not null default true,
  in_assessable boolean       not null default false,
  amount        numeric(14,2) not null,
  cgst_amount   numeric(14,2) not null default 0,
  sgst_amount   numeric(14,2) not null default 0,
  igst_amount   numeric(14,2) not null default 0,
  utgst_amount  numeric(14,2) not null default 0,
  tax_amount    numeric(14,2) not null default 0,
  constraint quote_charges_by_kind check (
    (kind = 'charge' and value >= 0 and base is null and not in_assessable)
    or (kind = 'adjustment' and base is not null and gst_rate is null and tax_amount = 0)),
  constraint quote_charges_tax_adds_up check (tax_amount = cgst_amount + sgst_amount + igst_amount + utgst_amount)
);
create index if not exists quote_charges_quote_idx on public.quote_charges (quote_id);
create index if not exists quote_charges_ledger_idx on public.quote_charges (ledger_id);

create table if not exists public.quote_files (
  id          bigint      generated always as identity primary key,
  quote_id    bigint      not null references public.quotes (id) on delete cascade,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 2097152),
  mime_type   text        not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint quote_files_own_folder check (starts_with(file_path, 'quote_files/' || quote_id::text || '/'))
);
create index if not exists quote_files_quote_idx on public.quote_files (quote_id);

-- ── Who may do what ─────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['quotes', 'quote_lines', 'quote_charges', 'quote_files'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    execute format('drop policy if exists "staff use quotes" on public.%I', t);
    execute format(
      'create policy "staff use quotes" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;
-- Quotes are written by the functions below only. Files are added in one's own name or
-- removed, never rewritten.
grant insert (quote_id, file_name, file_path, file_size, mime_type), delete on public.quote_files to authenticated;

select public.apply_crud_policies(t, '(select public.has_permission(''quotes.view''))', 'false', 'false', 'false')
from unnest(array['quotes', 'quote_lines', 'quote_charges']) as t;
select public.apply_crud_policies('quote_files',
  '(select public.has_permission(''quotes.view''))',
  $p$(uploaded_by = (select auth.uid()) and ((select public.has_permission('quotes.create')) or (select public.has_permission('quotes.edit'))))$p$,
  'false',
  '(select public.has_permission(''quotes.edit''))');

-- A file that no row names and whose quote is gone: what deleting a quote leaves behind.
create or replace function public.quote_file_is_loose(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.quote_files f where f.file_path = p_path)
    and not exists (select 1 from public.quotes q where q.id::text = split_part(p_path, '/', 2))
$$;
revoke all on function public.quote_file_is_loose(text) from public, anon;
grant execute on function public.quote_file_is_loose(text) to authenticated;

-- Storage: quote_files/<existing quote id>/<file>. Nobody can overwrite a file.
drop policy if exists "staff read quote files" on storage.objects;
create policy "staff read quote files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'quote_files'
    and (select public.is_staff())
    and (((select public.has_permission('quotes.view'))
          and exists (select 1 from public.quotes q where q.id::text = (storage.foldername(objects.name))[2]))
      or ((select public.has_permission('quotes.delete')) and public.quote_file_is_loose(objects.name)))
  );

drop policy if exists "staff upload files for a known quote" on storage.objects;
create policy "staff upload files for a known quote" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'quote_files'
    and array_length(storage.foldername(name), 1) = 2
    and (select public.is_staff())
    and ((select public.has_permission('quotes.create')) or (select public.has_permission('quotes.edit')))
    and exists (select 1 from public.quotes q where q.id::text = (storage.foldername(objects.name))[2])
  );

drop policy if exists "staff delete quote files" on storage.objects;
create policy "staff delete quote files" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'quote_files'
    and (select public.is_staff())
    and (((select public.has_permission('quotes.edit'))
          and exists (select 1 from public.quotes q where q.id::text = (storage.foldername(objects.name))[2]))
      or ((select public.has_permission('quotes.delete')) and public.quote_file_is_loose(objects.name)))
  );

-- At most 10 files on one quote.
create or replace function public.quote_files_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.quotes q where q.id = new.quote_id for update;
  if (select count(*) from public.quote_files f where f.quote_id = new.quote_id) >= 10 then
    raise exception 'A quote can have at most 10 files.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.quote_files_limit() from public, anon, authenticated;
drop trigger if exists quote_files_limit on public.quote_files;
create trigger quote_files_limit
  before insert on public.quote_files
  for each row execute function public.quote_files_limit();

-- ── 4. Invoices made from a quote ───────────────────────────────────────────

alter table public.sales_invoices drop constraint if exists sales_invoices_quote_id_fkey;
alter table public.sales_invoices
  add constraint sales_invoices_quote_id_fkey foreign key (quote_id) references public.quotes (id) on delete set null;
create index if not exists sales_invoices_quote_idx on public.sales_invoices (quote_id) where quote_id is not null;
alter table public.sales_invoice_lines drop constraint if exists sales_invoice_lines_quote_line_id_fkey;
alter table public.sales_invoice_lines
  add constraint sales_invoice_lines_quote_line_id_fkey foreign key (quote_line_id) references public.quote_lines (id) on delete set null;
create index if not exists sales_invoice_lines_quote_line_idx on public.sales_invoice_lines (quote_line_id) where quote_line_id is not null;

-- An invoice is made from a quote of the same client that is neither closed nor cancelled.
-- One that was made from it before keeps it.
create or replace function public.sales_invoice_quote_fits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
begin
  if new.quote_id is null then
    return new;
  end if;
  select * into v_quote from public.quotes q where q.id = new.quote_id;
  if v_quote.id is null then
    raise exception 'The quote was removed.' using errcode = 'PT400';
  end if;
  if v_quote.client_id <> new.client_id then
    raise exception 'The quote is for another client.' using errcode = 'PT400';
  end if;
  if tg_op = 'INSERT' or new.quote_id is distinct from old.quote_id then
    if v_quote.cancelled_at is not null then
      raise exception 'Quote % is cancelled.', v_quote.quote_number using errcode = 'PT409';
    end if;
    if v_quote.closed_at is not null then
      raise exception 'Quote % is closed. Reopen it to invoice it.', v_quote.quote_number using errcode = 'PT409';
    end if;
  end if;
  return new;
end
$$;
revoke all on function public.sales_invoice_quote_fits() from public, anon, authenticated;
drop trigger if exists sales_invoice_quote_fits on public.sales_invoices;
create trigger sales_invoice_quote_fits
  before insert or update of quote_id, client_id on public.sales_invoices
  for each row execute function public.sales_invoice_quote_fits();

-- A line bills a line of the invoice's own quote, or none.
create or replace function public.sales_invoice_line_quote_fits()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.quote_line_id is not null and not exists (
    select 1 from public.quote_lines ql join public.sales_invoices i on i.quote_id = ql.quote_id
    where ql.id = new.quote_line_id and i.id = new.invoice_id) then
    new.quote_line_id := null;
  end if;
  return new;
end
$$;
revoke all on function public.sales_invoice_line_quote_fits() from public, anon, authenticated;
drop trigger if exists sales_invoice_line_quote_fits on public.sales_invoice_lines;
create trigger sales_invoice_line_quote_fits
  before insert or update of quote_line_id, invoice_id on public.sales_invoice_lines
  for each row execute function public.sales_invoice_line_quote_fits();

-- ── 5. Numbers ──────────────────────────────────────────────────────────────

create or replace function public.document_number_is_used(p_document text, p_number text, p_date date, p_except bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_document = 'sales_invoice' then exists (
      select 1 from public.sales_invoices i
      where lower(regexp_replace(i.invoice_number, '\s+', '', 'g')) = lower(regexp_replace(p_number, '\s+', '', 'g'))
        and i.financial_year = public.financial_year_of(p_date)
        and i.id is distinct from p_except)
    when p_document = 'quote' then exists (
      select 1 from public.quotes q
      where lower(regexp_replace(q.quote_number, '\s+', '', 'g')) = lower(regexp_replace(p_number, '\s+', '', 'g'))
        and q.financial_year = public.financial_year_of(p_date)
        and q.id is distinct from p_except)
    else public.order_number_is_used(p_document, p_number, p_date, p_except) end
$$;
revoke all on function public.document_number_is_used(text, text, date, bigint) from public, anon, authenticated;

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
  elsif p_series.document = 'quote' then
    select q.number_body into v_last
    from public.quotes q
    where q.number_series_id = p_series.id and q.number_body ~ '^[0-9]{1,15}$'
      and (not p_series.restart_yearly or q.financial_year = public.financial_year_of(p_date))
    order by q.id desc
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
     or exists (select 1 from public.sales_invoices i where i.number_series_id = old.id)
     or exists (select 1 from public.quotes q where q.number_series_id = old.id) then
    raise exception '% numbered with "%", so it cannot be deleted. Make it inactive instead.',
      case old.document when 'sales_invoice' then 'Invoices are' when 'quote' then 'Quotes are' else 'Orders are' end, old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.number_series_in_use_stay() from public, anon, authenticated;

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
  v_module text;
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  select * into v_series from public.number_series s where s.id = p_series;
  if v_series.id is null then
    raise exception 'This number series was removed.' using errcode = 'PT404';
  end if;
  v_module := case v_series.document when 'sales_invoice' then 'invoices' when 'quote' then 'quotes' else v_series.document || 's' end;
  if not public.has_permission('settings.manage') and not public.has_permission(v_module || '.create')
     and not (v_series.document in ('sales_invoice', 'quote') and public.has_permission(v_module || '.edit')) then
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

-- Gives a new quote its number, and checks a changed one: as sales_invoice_number() does.
create or replace function public.quote_number()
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
      raise exception 'The number series of a saved quote cannot be changed.' using errcode = 'PT400';
    end if;
    new.number_body := old.number_body;
    if new.quote_number is not distinct from old.quote_number and new.financial_year = old.financial_year then
      return new;
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('quotes.number', 0));
  if new.number_series_id is not null then
    select * into v_series from public.number_series s where s.id = new.number_series_id;
  end if;

  if tg_op = 'INSERT' and new.number_series_id is not null then
    if v_series.id is null or not v_series.active or v_series.document <> 'quote' then
      raise exception 'This number series is not in use. Choose another one.' using errcode = 'PT409';
    end if;
    new.number_body := nullif(btrim(coalesce(new.number_body, '')), '');
    if v_series.method in ('automatic', 'automatic_multi_user') then
      new.number_body := null;
    elsif v_series.method = 'manual' and new.number_body is null then
      raise exception 'Enter the quote number.' using errcode = 'PT400';
    elsif v_series.method = 'automatic_override' and new.number_body !~ '^[0-9]{1,12}$' then
      raise exception 'The number between prefix and suffix has up to 12 digits.' using errcode = 'PT400';
    elsif char_length(new.number_body) > 50 then
      raise exception 'The quote number has up to 50 characters.' using errcode = 'PT400';
    end if;
    new.number_body := coalesce(new.number_body, public.number_series_next(v_series, new.quote_date));
    new.quote_number := public.number_series_text(v_series.prefix, new.quote_date) || new.number_body || public.number_series_text(v_series.suffix, new.quote_date);
  elsif tg_op = 'INSERT' then
    new.number_body := null;
  end if;

  new.quote_number := btrim(coalesce(new.quote_number, ''));
  if new.quote_number = '' then
    raise exception 'Enter the quote number.' using errcode = 'PT400';
  end if;
  if char_length(new.quote_number) > 100 then
    raise exception 'The quote number has up to 100 characters.' using errcode = 'PT400';
  end if;

  if tg_op = 'UPDATE' and v_series.id is not null and new.quote_number is distinct from old.quote_number then
    if v_series.method in ('automatic', 'automatic_multi_user') then
      raise exception 'This number was given out automatically, so it cannot be changed.' using errcode = 'PT409';
    end if;
    v_before := public.number_series_text(v_series.prefix, new.quote_date);
    v_after := public.number_series_text(v_series.suffix, new.quote_date);
    new.number_body := case
      when char_length(new.quote_number) > char_length(v_before) + char_length(v_after)
        and left(new.quote_number, char_length(v_before)) = v_before and right(new.quote_number, char_length(v_after)) = v_after
      then substr(new.quote_number, char_length(v_before) + 1, char_length(new.quote_number) - char_length(v_before) - char_length(v_after)) end;
  end if;

  if public.document_number_is_used('quote', new.quote_number, new.quote_date, new.id) then
    raise exception 'The number % is already used in this financial year.', new.quote_number using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.quote_number() from public, anon, authenticated;
drop trigger if exists quote_number on public.quotes;
create trigger quote_number
  before insert or update of quote_number, number_series_id, number_body, quote_date on public.quotes
  for each row execute function public.quote_number();

-- ── 6a. Reading ─────────────────────────────────────────────────────────────

-- How much of each line the invoices that are not cancelled bill.
create or replace function public.quote_line_billed(p_line bigint)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(coalesce(l.quantity, 1)), 0)
  from public.sales_invoice_lines l join public.sales_invoices i on i.id = l.invoice_id
  where l.quote_line_id = p_line and i.cancelled_at is null
$$;
revoke all on function public.quote_line_billed(bigint) from public, anon, authenticated;

-- A quote with everything that belongs to it. No permission check: the callers do that.
create or replace function public.quote_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(q) || jsonb_build_object(
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('billed', public.quote_line_billed(l.id)) order by l.position)
      from public.quote_lines l where l.quote_id = q.id), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(to_jsonb(c) order by c.kind desc, c.position) from public.quote_charges c where c.quote_id = q.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.id) from public.quote_files f where f.quote_id = q.id), '[]'::jsonb),
    -- The invoices made from it, for whoever may see invoices.
    'invoices', case when public.has_permission('invoices.view') then coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'invoice_number', i.invoice_number, 'invoice_date', i.invoice_date, 'total', i.total, 'cancelled_at', i.cancelled_at)
        order by i.invoice_date, i.id)
      from public.sales_invoices i where i.quote_id = q.id), '[]'::jsonb) else '[]'::jsonb end,
    'invoiced', exists (select 1 from public.sales_invoices i where i.quote_id = q.id and i.cancelled_at is null))
  from public.quotes q
  where q.id = p_id
$$;
revoke all on function public.quote_json(bigint) from public, anon, authenticated;

create or replace function public.get_quote(p_id bigint)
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
  -- Whoever may add invoices opens the quote an invoice is made from.
  if not (public.has_permission('quotes.view') or public.has_permission('invoices.create')) then
    raise exception 'You do not have permission to view quotes.' using errcode = 'PT403';
  end if;
  return public.quote_json(p_id);
end
$$;
revoke all on function public.get_quote(bigint) from public, anon;
grant execute on function public.get_quote(bigint) to authenticated;

-- For the list: the quantity of every quote, what invoices bill of it, and how many
-- invoices were made from it. Of the quotes the caller names.
create or replace function public.quote_progress(p_ids bigint[])
returns table (quote_id bigint, quantity numeric, billed numeric, invoices integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not (public.has_permission('quotes.view') or public.has_permission('invoices.create')) then
    raise exception 'You do not have permission to view quotes.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) > 5000 then
    raise exception 'Ask for at most 5000 quotes at a time.' using errcode = 'PT400';
  end if;
  return query
    select q.id,
      coalesce((select sum(coalesce(l.quantity, 1)) from public.quote_lines l where l.quote_id = q.id), 0)::numeric,
      coalesce((select sum(least(coalesce(l.quantity, 1), public.quote_line_billed(l.id))) from public.quote_lines l where l.quote_id = q.id), 0)::numeric,
      (select count(*) from public.sales_invoices i where i.quote_id = q.id and i.cancelled_at is null)::integer
    from public.quotes q
    where q.id = any (p_ids);
end
$$;
revoke all on function public.quote_progress(bigint[]) from public, anon;
grant execute on function public.quote_progress(bigint[]) to authenticated;

-- What the quote form and PDF need that few people may open themselves: our company, the
-- settings, ledgers (by name only) and bank accounts for the PDF.
create or replace function public.quote_choices()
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
  if not (public.has_permission('quotes.view') or public.has_permission('quotes.create')) then
    raise exception 'You do not have permission to view quotes.' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'company', (
      select to_jsonb(p) - 'id' - 'profile_code' - 'created_at' - 'updated_at' - 'invoice_prefix' - 'invoice_terms_days'
      from public.organization_profiles p order by p.created_at, p.id limit 1),
    'settings', (select to_jsonb(o) from public.order_settings o where o.document = 'quote'),
    'ledgers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'nature', g.nature, 'root', g.root_code, 'active', l.active) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where l.client_id is null and l.vendor_id is null),
    'banks', (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'active', l.active, 'bank_name', l.bank_name, 'account_holder', l.account_holder,
        'account_number', l.account_number, 'ifsc', l.ifsc, 'bank_branch', l.bank_branch, 'upi_id', l.upi_id) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where g.root_code = 'bank' and l.client_id is null and l.vendor_id is null));
end
$$;
revoke all on function public.quote_choices() from public, anon;
grant execute on function public.quote_choices() to authenticated;

-- ── 6b. Saving ──────────────────────────────────────────────────────────────

-- Adds a quote (p_id null) or changes one, with its lines and charges: all of it, or none.
-- Amounts are worked out here, as save_invoice() does; those sent are ignored.
--   p_quote    every column of the form. updated_at: the row the form was opened with.
--   p_lines    in order. A line keeps its id when it is changed, so what invoices bill of
--              it stays with it.
--   p_charges  in order, each 'charge' or 'adjustment'.
create or replace function public.save_quote(p_id bigint, p_quote jsonb, p_lines jsonb, p_charges jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_in public.quotes;
  v_old public.quotes;
  v_line public.quote_lines;
  v_lines public.quote_lines[] := '{}';
  v_charge public.quote_charges;
  v_rows public.quote_charges[] := '{}';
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
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if jsonb_typeof(p_quote) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_charges) is distinct from 'array' then
    raise exception 'The quote could not be read.' using errcode = 'PT400';
  end if;
  if not public.has_permission(case when p_id is null then 'quotes.create' else 'quotes.edit' end) then
    raise exception 'You do not have permission to % quotes.', case when p_id is null then 'add' else 'edit' end using errcode = 'PT403';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception 'A quote has between 1 and 200 lines.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_charges) > 40 then
    raise exception 'A quote has at most 40 charges.' using errcode = 'PT400';
  end if;
  v_in := jsonb_populate_record(null::public.quotes, p_quote);

  if p_id is null and v_in.request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('quotes.request:' || v_in.request_id, 0));
    select q.id into v_id from public.quotes q where q.request_id = v_in.request_id;
    if found then
      if (select q.created_by from public.quotes q where q.id = v_id) is distinct from auth.uid() then
        raise exception 'The quote could not be read.' using errcode = 'PT400';
      end if;
      return public.quote_json(v_id) || '{"repeated": true}'::jsonb;
    end if;
  end if;
  if p_id is not null then
    select * into v_old from public.quotes q where q.id = p_id for update;
    if v_old.id is null then
      raise exception 'This quote was removed.' using errcode = 'PT404';
    end if;
    if v_old.cancelled_at is not null then
      raise exception 'This quote is cancelled, so it cannot be changed.' using errcode = 'PT409';
    end if;
    if v_old.closed_at is not null then
      raise exception 'This quote is closed. Reopen it to change it.' using errcode = 'PT409';
    end if;
    if v_in.updated_at is distinct from v_old.updated_at then
      raise exception 'Someone else changed this quote meanwhile. Open it again to see what is new.' using errcode = 'PT409';
    end if;
  end if;

  if v_in.layout is null or v_in.layout not in ('item', 'account') or v_in.gst_type is null or v_in.gst_type not in ('Intra-State', 'Inter-State', 'Union Territory') then
    raise exception 'The quote could not be read.' using errcode = 'PT400';
  end if;
  if v_in.quote_date is null or v_in.quote_date not between '2000-01-01' and '2100-12-31' then
    raise exception 'Enter the quote date.' using errcode = 'PT400';
  end if;
  v_in.round_method := coalesce(v_in.round_method, 'normal');
  if v_in.valid_for is null then
    v_in.valid_unit := null;
    v_in.valid_until := null;
  elsif v_in.valid_for not between 1 and 999 or v_in.valid_unit is null or v_in.valid_unit not in ('days', 'months') then
    raise exception 'Valid for: between 1 and 999 days or months.' using errcode = 'PT400';
  else
    v_in.valid_until := case v_in.valid_unit when 'days' then v_in.quote_date + v_in.valid_for
      else (v_in.quote_date + make_interval(months => v_in.valid_for))::date end;
  end if;

  -- Who it is for. A quote keeps the client's name of the day it was first saved for them.
  select c.id, c.company_name into v_client from public.clients c where c.id = v_in.client_id;
  if v_client.id is null then
    raise exception 'Choose the client.' using errcode = 'PT400';
  end if;
  if p_id is not null and v_client.id <> v_old.client_id
     and exists (select 1 from public.sales_invoices i where i.quote_id = p_id and i.cancelled_at is null) then
    raise exception 'Invoices were made from this quote, so its client cannot be changed.' using errcode = 'PT409';
  end if;
  if v_in.bank_ledger_id is distinct from v_old.bank_ledger_id and v_in.bank_ledger_id is not null and not exists (
    select 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = v_in.bank_ledger_id and g.root_code = 'bank' and l.active and l.client_id is null and l.vendor_id is null) then
    raise exception 'Choose a bank account.' using errcode = 'PT400';
  end if;

  -- ── What every line comes to
  for v_entry in select e.value as line, e.ordinality::integer as position from jsonb_array_elements(p_lines) with ordinality as e loop
    v_line := jsonb_populate_record(null::public.quote_lines, v_entry.line);
    v_line.position := v_entry.position;
    -- Only a line of this quote keeps its id.
    if v_line.id is not null and (p_id is null or not exists (select 1 from public.quote_lines l where l.id = v_line.id and l.quote_id = p_id)) then
      v_line.id := null;
    end if;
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
      select l.id, l.name, g.nature into v_item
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

    -- As src/lib/orderTotals.js.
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
    v_lines := v_lines || v_line;
  end loop;
  if (select count(*) from unnest(v_lines) l where l.id is not null) <> (select count(distinct l.id) from unnest(v_lines) l where l.id is not null) then
    raise exception 'The quote could not be read.' using errcode = 'PT400';
  end if;

  -- ── Charges, then what is added or taken off after tax
  for v_entry in
    select e.value as charge, e.ordinality::integer as position from jsonb_array_elements(p_charges) with ordinality as e
    order by (e.value ->> 'kind') = 'adjustment', e.ordinality
  loop
    v_charge := jsonb_populate_record(null::public.quote_charges, v_entry.charge);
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
      raise exception 'The quote could not be read.' using errcode = 'PT400';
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

  -- ── Save it
  if p_id is null then
    insert into public.quotes (
      number_series_id, number_body, quote_number, quote_date, client_id,
      party_name, party_gstin, party_pan, contact_person, billing_address, shipping_address, place_of_supply,
      title, valid_for, valid_unit, valid_until, layout, price_with_tax, gst_type, terms, bank_ledger_id,
      round_method, cess_typed, round_typed,
      gross, charges_total, sub_total, cgst_total, sgst_total, igst_total, utgst_total, cess_amount, tax_total,
      adjustment_total, round_off, total,
      request_id, created_by, updated_by
    ) values (
      v_in.number_series_id, v_in.number_body, v_in.quote_number, v_in.quote_date, v_client.id,
      v_client.company_name, v_in.party_gstin, v_in.party_pan, nullif(btrim(v_in.contact_person), ''), v_in.billing_address, v_in.shipping_address, nullif(btrim(v_in.place_of_supply), ''),
      nullif(btrim(v_in.title), ''), v_in.valid_for, v_in.valid_unit, v_in.valid_until, v_in.layout, coalesce(v_in.price_with_tax, false), v_in.gst_type,
      nullif(btrim(v_in.terms, E' \n\r\t'), ''), v_in.bank_ledger_id,
      v_in.round_method, coalesce(v_in.cess_typed, false), coalesce(v_in.round_typed, false),
      v_gross, v_charges, v_gross + v_charges, v_cgst, v_sgst, v_igst, v_utgst, v_cess, v_cgst + v_sgst + v_igst + v_utgst + v_cess,
      v_less, v_in.round_off, v_before + v_in.round_off,
      v_in.request_id, auth.uid(), auth.uid()
    ) returning id into v_id;
  else
    v_id := p_id;
    update public.quotes q set
      quote_number = coalesce(nullif(btrim(v_in.quote_number), ''), q.quote_number), quote_date = v_in.quote_date, client_id = v_client.id,
      party_name = case when v_client.id = v_old.client_id then q.party_name else v_client.company_name end,
      party_gstin = v_in.party_gstin, party_pan = v_in.party_pan, contact_person = nullif(btrim(v_in.contact_person), ''),
      billing_address = v_in.billing_address, shipping_address = v_in.shipping_address, place_of_supply = nullif(btrim(v_in.place_of_supply), ''),
      title = nullif(btrim(v_in.title), ''), valid_for = v_in.valid_for, valid_unit = v_in.valid_unit, valid_until = v_in.valid_until,
      layout = v_in.layout, price_with_tax = coalesce(v_in.price_with_tax, false), gst_type = v_in.gst_type,
      terms = nullif(btrim(v_in.terms, E' \n\r\t'), ''), bank_ledger_id = v_in.bank_ledger_id,
      round_method = v_in.round_method, cess_typed = coalesce(v_in.cess_typed, false), round_typed = coalesce(v_in.round_typed, false),
      gross = v_gross, charges_total = v_charges, sub_total = v_gross + v_charges, cgst_total = v_cgst, sgst_total = v_sgst, igst_total = v_igst, utgst_total = v_utgst,
      cess_amount = v_cess, tax_total = v_cgst + v_sgst + v_igst + v_utgst + v_cess,
      adjustment_total = v_less, round_off = v_in.round_off, total = v_before + v_in.round_off,
      updated_by = auth.uid(), updated_at = clock_timestamp()
    where q.id = v_id;
    -- Lines that stay keep their ids: what invoices bill of them stays with them.
    delete from public.quote_lines l where l.quote_id = v_id and l.id <> all (select x.id from unnest(v_lines) x where x.id is not null);
    -- Out of the way of the positions written below.
    update public.quote_lines set position = -position where quote_id = v_id;
    delete from public.quote_charges where quote_id = v_id;
  end if;

  update public.quote_lines t set
    position = l.position, item_id = l.item_id, ledger_id = l.ledger_id, name = l.name, description = l.description, hsn_code = l.hsn_code,
    unit_id = l.unit_id, quantity = l.quantity, unit_price = l.unit_price, discount_kind = l.discount_kind, discount_value = l.discount_value,
    gst_kind = l.gst_kind, gst_rate = l.gst_rate, cess_rate = nullif(l.cess_rate, 0),
    taxable_amount = l.taxable_amount, cgst_amount = l.cgst_amount, sgst_amount = l.sgst_amount, igst_amount = l.igst_amount,
    utgst_amount = l.utgst_amount, tax_amount = l.tax_amount, cess_amount = l.cess_amount
  from unnest(v_lines) as l
  where l.id is not null and t.id = l.id and t.quote_id = v_id;
  insert into public.quote_lines (
    quote_id, position, item_id, ledger_id, name, description, hsn_code, unit_id, quantity, unit_price,
    discount_kind, discount_value, gst_kind, gst_rate, cess_rate,
    taxable_amount, cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount, cess_amount)
  select v_id, l.position, l.item_id, l.ledger_id, l.name, l.description, l.hsn_code, l.unit_id, l.quantity, l.unit_price,
    l.discount_kind, l.discount_value, l.gst_kind, l.gst_rate, nullif(l.cess_rate, 0),
    l.taxable_amount, l.cgst_amount, l.sgst_amount, l.igst_amount, l.utgst_amount, l.tax_amount, l.cess_amount
  from unnest(v_lines) as l where l.id is null order by l.position;
  insert into public.quote_charges (quote_id, kind, position, ledger_id, name, value, is_percent, base, gst_rate, shown, in_assessable, amount, cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount)
  select v_id, c.kind, c.position, c.ledger_id, c.name, c.value, c.is_percent, c.base, c.gst_rate, c.shown, c.in_assessable, c.amount, c.cgst_amount, c.sgst_amount, c.igst_amount, c.utgst_amount, c.tax_amount
  from unnest(v_rows) as c;

  return public.quote_json(v_id);
end
$$;
revoke all on function public.save_quote(bigint, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_quote(bigint, jsonb, jsonb, jsonb) to authenticated;

-- ── 6c. Closing, cancelling and deleting ────────────────────────────────────

-- p_state 'close', 'reopen' or 'cancel'. Changes the quotes it may and says which it kept,
-- and why: { done: [ids], kept: [{ id, name, reason }] }.
create or replace function public.set_quote_state(p_ids bigint[], p_state text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.quotes;
  v_id bigint;
  v_done jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('quotes.edit') then
    raise exception 'You do not have permission to change quotes.' using errcode = 'PT403';
  end if;
  if p_state is null or p_state not in ('close', 'reopen', 'cancel') or coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 quotes.' using errcode = 'PT400';
  end if;
  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select * into v_row from public.quotes q where q.id = v_id for update;
    continue when not found;
    begin
      if v_row.cancelled_at is not null then
        raise exception 'It is cancelled.' using errcode = 'PT409';
      end if;
      if p_state = 'close' then
        continue when v_row.closed_at is not null;
        update public.quotes set closed_at = now(), closed_by = auth.uid(), updated_by = auth.uid(), updated_at = clock_timestamp() where id = v_id;
      elsif p_state = 'reopen' then
        continue when v_row.closed_at is null;
        update public.quotes set closed_at = null, closed_by = null, updated_by = auth.uid(), updated_at = clock_timestamp() where id = v_id;
      else
        if exists (select 1 from public.sales_invoices i where i.quote_id = v_id and i.cancelled_at is null) then
          raise exception 'Invoices were made from it. Close it instead.' using errcode = 'PT409';
        end if;
        update public.quotes set closed_at = null, closed_by = null, cancelled_at = now(), cancelled_by = auth.uid(),
          updated_by = auth.uid(), updated_at = clock_timestamp() where id = v_id;
      end if;
      v_done := v_done || to_jsonb(v_id);
    exception when sqlstate 'PT409' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.quote_number, 'reason', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('done', v_done, 'kept', v_kept);
end
$$;
revoke all on function public.set_quote_state(bigint[], text) from public, anon;
grant execute on function public.set_quote_state(bigint[], text) to authenticated;

-- Deletes the quotes it may and says which it kept, and why. A quote that invoices were
-- made from stays, so every invoice can be traced to it.
create or replace function public.delete_quotes(p_ids bigint[])
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.quotes;
  v_id bigint;
  v_deleted jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('quotes.delete') then
    raise exception 'You do not have permission to delete quotes.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 quotes to delete.' using errcode = 'PT400';
  end if;
  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select * into v_row from public.quotes q where q.id = v_id for update;
    continue when not found;
    if exists (select 1 from public.sales_invoices i where i.quote_id = v_id) then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_row.quote_number, 'reason', 'Invoices were made from it.'));
      continue;
    end if;
    delete from public.quotes where id = v_id;
    v_deleted := v_deleted || to_jsonb(v_id);
  end loop;
  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept);
end
$$;
revoke all on function public.delete_quotes(bigint[]) from public, anon;
grant execute on function public.delete_quotes(bigint[]) to authenticated;
