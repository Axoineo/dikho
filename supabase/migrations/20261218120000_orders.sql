-- Sales orders and purchase orders, as in HisabKitab
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 3, and docs/decisions/0016).
--
--   1. Permissions to export orders; items.view for whoever fills in orders.
--   2. salesorder: client, title, validity, addresses as they were on the day, terms,
--      cess, add / less, round off, and who closed or cancelled it.
--   3. salesorderdocument: item, HSN/SAC, unit, quantity, price, GST rate. A purchase
--      line no longer needs a sales order.
--   4. order_charges: additional charges, and add / less.
--   5. order_files, and Storage rules for order_files/<order id>/.
--   6. order_settings: title, terms, rounding and bank a new order starts with.
--   7. Guards. The totals of an order made in the new form are worked out here and
--      nowhere else. Android 1.1.1 works totals out from the lines alone, so it cannot
--      change the money of such an order; it can still change dates, stage and notes.
--      Closed and cancelled orders do not change.
--   8. save_order(), get_order(), set_order_state(), order_choices().
--
-- An order made by save_order() has a `layout`; older ones and those from Android have
-- none and behave as before, with the totals they were saved with. Opening one in the
-- new form and saving it turns it into a new one.
--
-- ORDER: after 20261217230000_number_series.sql, before the dashboard that uses it.
--
-- ROLLBACK: revert the dashboard, then drop the triggers salesorder_guard,
-- salesorderdocument_guard and salesorder_before_delete. Columns and tables can stay.

-- ── 1. Permissions ──────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('sales_orders.export',    'Sales Orders',    'export', 'Export sales orders',    'Only the orders this person may view.', array['all'], false, null, 134),
  ('purchase_orders.export', 'Purchase Orders', 'export', 'Export purchase orders', null, array['all'], false, null, 149)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

insert into public.template_permissions (template_id, permission_key, scope)
select t.id, p.key, 'all'
from public.permission_templates t
join public.permissions p on p.key in ('sales_orders.export', 'purchase_orders.export')
where t.key in ('administrator', 'management', 'finance')
on conflict do nothing;

-- The lines of an order pick items.
insert into public.template_permissions (template_id, permission_key, scope)
select distinct tp.template_id, 'items.view', 'all'
from public.template_permissions tp
where tp.permission_key in ('sales_orders.create', 'sales_orders.edit', 'purchase_orders.create', 'purchase_orders.edit')
on conflict do nothing;

update public.permission_templates
set description = 'Reads every business module and exports client, vendor, item and order lists. No changes.'
where key = 'management';

-- ── 2. Orders ───────────────────────────────────────────────────────────────

alter table public.salesorder
  -- 'item': lines with quantity and price. 'account': amounts on a ledger. Null: not
  -- made by save_order().
  add column if not exists layout            text,
  -- Null on an order whose client's name matches no client, or several.
  add column if not exists client_id         bigint references public.clients (id) on delete restrict,
  add column if not exists title             text,
  add column if not exists price_with_tax    boolean not null default false,
  -- How tax is split, as on the lines.
  add column if not exists gst_type          text,
  add column if not exists valid_for         smallint,
  add column if not exists valid_unit        text,
  add column if not exists valid_until       date,
  -- The party as it was on the day of the order.
  add column if not exists party_gstin       text,
  add column if not exists billing_address   jsonb,
  add column if not exists shipping_address  jsonb,
  add column if not exists terms             text,
  add column if not exists bank_ledger_id    bigint references public.ledgers (id) on delete restrict,
  add column if not exists round_method      text not null default 'none',
  -- Typed instead of worked out.
  add column if not exists cess_typed        boolean not null default false,
  add column if not exists round_typed       boolean not null default false,
  -- sub_total is the taxable value with the charges, tax_total the GST and the cess:
  -- total = sub_total + tax_total + adjustment_total + round_off.
  add column if not exists charges_total     numeric(14,2) not null default 0,
  add column if not exists cgst_total        numeric(14,2),
  add column if not exists sgst_total        numeric(14,2),
  add column if not exists igst_total        numeric(14,2),
  add column if not exists utgst_total       numeric(14,2),
  add column if not exists cess_amount       numeric(14,2) not null default 0,
  add column if not exists adjustment_total  numeric(14,2) not null default 0,
  add column if not exists round_off         numeric(14,2) not null default 0,
  add column if not exists closed_at         timestamptz,
  add column if not exists closed_by         uuid references auth.users (id) on delete set null,
  add column if not exists cancelled_at      timestamptz,
  add column if not exists cancelled_by      uuid references auth.users (id) on delete set null,
  -- One per opened form: sending the same form twice saves one order.
  add column if not exists request_id        uuid;

alter table public.salesorder
  drop constraint if exists salesorder_layout_known,
  drop constraint if exists salesorder_validity_whole,
  drop constraint if exists salesorder_texts_length,
  drop constraint if exists salesorder_party_gstin_shape,
  drop constraint if exists salesorder_addresses_shape,
  drop constraint if exists salesorder_round_method_known,
  drop constraint if exists salesorder_one_end,
  drop constraint if exists salesorder_adds_up;
alter table public.salesorder
  add constraint salesorder_layout_known check (layout in ('item', 'account')),
  add constraint salesorder_validity_whole check (
    num_nonnulls(valid_for, valid_unit, valid_until) in (0, 3)
    and (valid_for is null or (valid_for between 1 and 999 and valid_unit in ('days', 'months')))),
  add constraint salesorder_texts_length check (char_length(title) <= 100 and char_length(terms) <= 5000),
  add constraint salesorder_party_gstin_shape check (party_gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$'),
  add constraint salesorder_addresses_shape check (
    coalesce(jsonb_typeof(billing_address), 'object') = 'object' and coalesce(pg_column_size(billing_address), 0) <= 4096
    and coalesce(jsonb_typeof(shipping_address), 'object') = 'object' and coalesce(pg_column_size(shipping_address), 0) <= 4096),
  add constraint salesorder_round_method_known check (round_method in ('none', 'down', 'normal', 'up')),
  add constraint salesorder_one_end check (closed_at is null or cancelled_at is null),
  add constraint salesorder_adds_up check (
    layout is null or (total = sub_total + tax_total + adjustment_total + round_off and total >= 0
      and tax_total = cgst_total + sgst_total + igst_total + utgst_total + cess_amount));
create unique index if not exists salesorder_request_idx on public.salesorder (request_id) where request_id is not null;
create index if not exists salesorder_client_idx on public.salesorder (client_id) where client_id is not null;
create index if not exists salesorder_bank_ledger_idx on public.salesorder (bank_ledger_id) where bank_ledger_id is not null;

-- ── 3. Lines ────────────────────────────────────────────────────────────────

alter table public.salesorderdocument
  add column if not exists position    integer,
  add column if not exists item_id     bigint references public.items (id) on delete restrict,
  add column if not exists ledger_id   bigint references public.ledgers (id) on delete restrict,
  add column if not exists description text,
  add column if not exists hsn_code    text,
  add column if not exists unit_id     bigint references public.item_units (id) on delete restrict,
  -- Null in the amounts-only layout.
  add column if not exists quantity    numeric(16,4),
  -- As typed: with tax in it when the order says price_with_tax.
  add column if not exists unit_price  numeric(16,4),
  add column if not exists gst_kind    text,
  add column if not exists gst_rate    numeric(5,2),
  add column if not exists cess_rate   numeric(6,2),
  add column if not exists cess_amount numeric(14,2) not null default 0;
alter table public.salesorderdocument alter column sales_order_id drop not null;

alter table public.salesorderdocument
  drop constraint if exists salesorderdocument_has_an_order,
  drop constraint if exists salesorderdocument_details_shape;
alter table public.salesorderdocument
  add constraint salesorderdocument_has_an_order check (num_nonnulls(sales_order_id, purchase_order_id) > 0),
  add constraint salesorderdocument_details_shape check (
    char_length(description) <= 5000
    and hsn_code ~ '^[0-9]{1,8}$'
    and quantity > 0 and quantity < 1e9
    and unit_price >= 0 and unit_price < 1e12
    and gst_kind in ('taxable', 'exempt', 'no_supply', 'na')
    and (coalesce(gst_kind, '') = 'taxable') = (gst_rate is not null)
    and gst_rate between 0 and 100
    and cess_rate between 0 and 1000);
create index if not exists salesorderdocument_item_idx on public.salesorderdocument (item_id) where item_id is not null;
create index if not exists salesorderdocument_ledger_idx on public.salesorderdocument (ledger_id) where ledger_id is not null;
create index if not exists salesorderdocument_unit_idx on public.salesorderdocument (unit_id) where unit_id is not null;

-- ── 4. Charges and add / less ───────────────────────────────────────────────

create table if not exists public.order_charges (
  id           bigint        generated always as identity primary key,
  order_id     bigint        not null references public.salesorder (id) on delete cascade,
  -- 'charge': before tax, with GST of its own. 'adjustment': after tax.
  kind         text          not null check (kind in ('charge', 'adjustment')),
  position     integer       not null,
  ledger_id    bigint        not null references public.ledgers (id) on delete restrict,
  -- The ledger's name when the order was saved; set by the database.
  name         text          not null,
  value        numeric(16,4) not null check (value > -1e12 and value < 1e12),
  is_percent   boolean       not null default false,
  -- What a percentage of an adjustment is taken of. One of a charge is of the lines.
  base         text          check (base in ('taxable_and_gst', 'taxable', 'gross')),
  gst_rate     numeric(5,2)  check (gst_rate between 0 and 100),
  shown        boolean       not null default true,
  amount       numeric(14,2) not null,
  cgst_amount  numeric(14,2) not null default 0,
  sgst_amount  numeric(14,2) not null default 0,
  igst_amount  numeric(14,2) not null default 0,
  utgst_amount numeric(14,2) not null default 0,
  tax_amount   numeric(14,2) not null default 0,
  constraint order_charges_by_kind check (
    (kind = 'charge' and value >= 0 and base is null)
    or (kind = 'adjustment' and base is not null and gst_rate is null and tax_amount = 0)),
  constraint order_charges_tax_adds_up check (tax_amount = cgst_amount + sgst_amount + igst_amount + utgst_amount)
);
create index if not exists order_charges_order_idx on public.order_charges (order_id);
create index if not exists order_charges_ledger_idx on public.order_charges (ledger_id);

-- ── 5. Files ────────────────────────────────────────────────────────────────

create table if not exists public.order_files (
  id          bigint      generated always as identity primary key,
  order_id    bigint      not null references public.salesorder (id) on delete cascade,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 2097152),
  mime_type   text        not null check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint order_files_own_folder check (starts_with(file_path, 'order_files/' || order_id::text || '/'))
);
create index if not exists order_files_order_idx on public.order_files (order_id);

-- ── 6. What a new order starts with ─────────────────────────────────────────

create table if not exists public.order_settings (
  document       text        primary key check (document in ('sales_order', 'purchase_order')),
  title          text        not null check (title = btrim(title) and char_length(title) between 1 and 100),
  terms          text        not null default '' check (char_length(terms) <= 5000),
  -- Phone and email, printed under the company's address.
  contact_line   text        not null default '' check (char_length(contact_line) <= 200),
  round_method   text        not null default 'normal' check (round_method in ('none', 'down', 'normal', 'up')),
  bank_ledger_id bigint      references public.ledgers (id) on delete restrict,
  updated_at     timestamptz not null default now()
);
insert into public.order_settings (document, title) values ('sales_order', 'Sales order'), ('purchase_order', 'Purchase order')
on conflict do nothing;

-- ── Who may do what ─────────────────────────────────────────────────────────

-- May the caller do this with this order? The same rules as on salesorder itself.
-- SECURITY DEFINER so that the rules of the tables below do not depend on one another.
create or replace function public.can_use_order(p_order bigint, p_action text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when not public.is_staff() then false
      when s.vendor_address_id is not null then public.has_permission('purchase_orders.' || p_action)
      when p_action = 'create' then public.has_permission('sales_orders.create') and s.created_by_id = auth.uid()
      else public.permission_scope('sales_orders.' || p_action) = 'all'
        or (public.permission_scope('sales_orders.' || p_action) = 'own' and s.created_by_id = auth.uid()) end
    from public.salesorder s
    where s.id = p_order and p_action in ('view', 'create', 'edit', 'delete')), false)
$$;
revoke all on function public.can_use_order(bigint, text) from public, anon;
grant execute on function public.can_use_order(bigint, text) to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['order_charges', 'order_files', 'order_settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    -- Restrictive rules only narrow; this is the one they narrow.
    execute format('drop policy if exists "staff use orders" on public.%I', t);
    execute format(
      'create policy "staff use orders" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;
grant select, insert, delete on public.order_charges, public.order_files to authenticated;
grant select on public.order_settings to authenticated;
grant update (title, terms, contact_line, round_method, bank_ledger_id) on public.order_settings to authenticated;

-- Written by save_order() only: see order_charges_guard.
select public.apply_crud_policies('order_charges',
  'public.can_use_order(order_id, ''view'')',
  '(public.can_use_order(order_id, ''edit'') or public.can_use_order(order_id, ''create''))',
  'false',
  'public.can_use_order(order_id, ''edit'')');
-- A file is added in one's own name or removed, never rewritten.
select public.apply_crud_policies('order_files',
  'public.can_use_order(order_id, ''view'')',
  'uploaded_by = (select auth.uid()) and (public.can_use_order(order_id, ''edit'') or public.can_use_order(order_id, ''create''))',
  'false',
  'public.can_use_order(order_id, ''edit'')');
select public.apply_crud_policies('order_settings',
  $p$((select public.has_permission('settings.manage')) or (select public.has_permission(document || 's.view')) or (select public.has_permission(document || 's.create')))$p$,
  'false', '(select public.has_permission(''settings.manage''))', 'false');

-- A file that no row names and whose order is gone: what deleting an order leaves behind.
create or replace function public.order_file_is_loose(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.order_files f where f.file_path = p_path)
    and not exists (select 1 from public.salesorder s where s.id::text = split_part(p_path, '/', 2))
$$;
revoke all on function public.order_file_is_loose(text) from public, anon;
grant execute on function public.order_file_is_loose(text) to authenticated;

-- Storage: order_files/<existing order id>/<file>. Nobody can overwrite a file.
drop policy if exists "staff read order files" on storage.objects;
create policy "staff read order files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'order_files'
    and (exists (select 1 from public.salesorder s where s.id::text = (storage.foldername(objects.name))[2] and public.can_use_order(s.id, 'view'))
      -- Only a row that can be seen can be deleted.
      or (((select public.has_permission('sales_orders.delete')) or (select public.has_permission('purchase_orders.delete')))
        and public.order_file_is_loose(objects.name)))
  );

drop policy if exists "staff upload files for a known order" on storage.objects;
create policy "staff upload files for a known order" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'order_files'
    and array_length(storage.foldername(name), 1) = 2
    and exists (
      select 1 from public.salesorder s
      where s.id::text = (storage.foldername(objects.name))[2]
        and (public.can_use_order(s.id, 'edit') or public.can_use_order(s.id, 'create')))
  );

drop policy if exists "staff delete order files" on storage.objects;
create policy "staff delete order files" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'order_files'
    and (select public.is_staff())
    and (exists (select 1 from public.salesorder s where s.id::text = (storage.foldername(objects.name))[2] and public.can_use_order(s.id, 'edit'))
      or (((select public.has_permission('sales_orders.delete')) or (select public.has_permission('purchase_orders.delete')))
        and public.order_file_is_loose(objects.name)))
  );

-- Who changed the terms, and what they were before.
create or replace function public.order_settings_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.bank_ledger_id is not null and not exists (
    select 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id where l.id = new.bank_ledger_id and g.root_code = 'bank'
  ) then
    raise exception 'Choose a bank account.' using errcode = 'PT400';
  end if;
  new.updated_at := now();
  perform public.um_audit(auth.uid(), null, 'settings.orders', to_jsonb(old), to_jsonb(new), '{}'::jsonb);
  return new;
end
$$;
revoke all on function public.order_settings_audit() from public, anon, authenticated;
drop trigger if exists order_settings_audit on public.order_settings;
create trigger order_settings_audit
  before update on public.order_settings
  for each row execute function public.order_settings_audit();

-- ── 7. Guards ───────────────────────────────────────────────────────────────

drop trigger if exists salesorder_guard on public.salesorder;
-- Orders that exist learn which client they are for, where the name says so.
update public.salesorder s
set client_id = c.id
from public.clients c
where s.client_id is null and s.vendor_address_id is null
  and public.party_name_key(c.company_name) = public.party_name_key(s.company)
  and not exists (
    select 1 from public.clients o
    where o.id <> c.id and public.party_name_key(o.company_name) = public.party_name_key(s.company));

-- save_order() and set_order_state() say so for the length of their transaction.
create or replace function public.order_is_being_saved()
returns boolean
language sql
stable
set search_path = ''
as $$ select coalesce(current_setting('dikho.order_save', true), '') = 'on' $$;
revoke all on function public.order_is_being_saved() from public, anon, authenticated;

create or replace function public.salesorder_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Depth: a foreign key that empties a column is not a person changing the order.
  if public.order_is_being_saved() or pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.layout := null;
    new.client_id := null;
    new.title := null;
    new.price_with_tax := false;
    new.gst_type := null;
    new.valid_for := null;
    new.valid_unit := null;
    new.valid_until := null;
    new.party_gstin := null;
    new.billing_address := null;
    new.shipping_address := null;
    new.terms := null;
    new.bank_ledger_id := null;
    new.round_method := 'none';
    new.cess_typed := false;
    new.round_typed := false;
    new.charges_total := 0;
    new.cgst_total := null;
    new.sgst_total := null;
    new.igst_total := null;
    new.utgst_total := null;
    new.cess_amount := 0;
    new.adjustment_total := 0;
    new.round_off := 0;
    new.closed_at := null;
    new.closed_by := null;
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.request_id := null;
  else
    if old.cancelled_at is not null or old.closed_at is not null then
      raise exception 'This order is %, so it cannot be changed.', case when old.cancelled_at is not null then 'cancelled' else 'closed' end using errcode = 'PT409';
    end if;
    if old.layout is not null then
      if new.company is distinct from old.company or new.vendor_address_id is distinct from old.vendor_address_id then
        raise exception 'Change who this order is for in the dashboard.' using errcode = 'PT409';
      end if;
      -- Worked out from the lines alone, as Android does, they would lose the extras.
      new.sub_total := old.sub_total;
      new.tax_total := old.tax_total;
      new.total := old.total;
    end if;
    new.layout := old.layout;
    new.client_id := old.client_id;
    new.title := old.title;
    new.price_with_tax := old.price_with_tax;
    new.gst_type := old.gst_type;
    new.valid_for := old.valid_for;
    new.valid_unit := old.valid_unit;
    new.valid_until := old.valid_until;
    new.party_gstin := old.party_gstin;
    new.billing_address := old.billing_address;
    new.shipping_address := old.shipping_address;
    new.terms := old.terms;
    new.bank_ledger_id := old.bank_ledger_id;
    new.round_method := old.round_method;
    new.cess_typed := old.cess_typed;
    new.round_typed := old.round_typed;
    new.charges_total := old.charges_total;
    new.cgst_total := old.cgst_total;
    new.sgst_total := old.sgst_total;
    new.igst_total := old.igst_total;
    new.utgst_total := old.utgst_total;
    new.cess_amount := old.cess_amount;
    new.adjustment_total := old.adjustment_total;
    new.round_off := old.round_off;
    new.closed_at := old.closed_at;
    new.closed_by := old.closed_by;
    new.cancelled_at := old.cancelled_at;
    new.cancelled_by := old.cancelled_by;
    new.request_id := old.request_id;
  end if;

  -- From Android: the client is known by name.
  if new.vendor_address_id is null and new.layout is null
    and (tg_op = 'INSERT' or public.party_name_key(new.company) is distinct from public.party_name_key(old.company)) then
    select case when count(*) = 1 then min(c.id) end into new.client_id
    from public.clients c
    where public.party_name_key(c.company_name) = public.party_name_key(new.company);
  end if;
  return new;
end
$$;
revoke all on function public.salesorder_guard() from public, anon, authenticated;
drop trigger if exists salesorder_guard on public.salesorder;
create trigger salesorder_guard
  before insert or update on public.salesorder
  for each row execute function public.salesorder_guard();

create or replace function public.salesorderdocument_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.salesorder;
  v_id bigint;
begin
  if public.order_is_being_saved() or pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  for v_id in
    select distinct x from unnest(array[
      case when tg_op <> 'INSERT' then coalesce(old.purchase_order_id, old.sales_order_id) end,
      case when tg_op <> 'DELETE' then coalesce(new.purchase_order_id, new.sales_order_id) end]) as x
    where x is not null
  loop
    -- Held, so that the order is not closed or rewritten meanwhile.
    select * into v_order from public.salesorder s where s.id = v_id for share;
    continue when not found;
    if v_order.cancelled_at is not null or v_order.closed_at is not null then
      raise exception 'This order is %, so it cannot be changed.', case when v_order.cancelled_at is not null then 'cancelled' else 'closed' end using errcode = 'PT409';
    end if;
    if v_order.layout is not null and (tg_op <> 'UPDATE'
      or (new.sales_order_id, new.purchase_order_id, new.name, new.is_taxable, new.gst_type, new.taxable_amount, new.cgst_amount,
          new.sgst_amount, new.igst_amount, new.utgst_amount, new.tax_amount, new.after_tax_amount)
        is distinct from
         (old.sales_order_id, old.purchase_order_id, old.name, old.is_taxable, old.gst_type, old.taxable_amount, old.cgst_amount,
          old.sgst_amount, old.igst_amount, old.utgst_amount, old.tax_amount, old.after_tax_amount)) then
      raise exception 'This order has quantities, charges or rounding that only the dashboard can work out. Change its items there.' using errcode = 'PT409';
    end if;
  end loop;
  if tg_op = 'DELETE' then return old; end if;

  if tg_op = 'INSERT' then
    new.position := null; new.item_id := null; new.ledger_id := null; new.description := null; new.hsn_code := null; new.unit_id := null;
    new.quantity := null; new.unit_price := null; new.gst_kind := null; new.gst_rate := null; new.cess_rate := null; new.cess_amount := 0;
  else
    new.position := old.position; new.item_id := old.item_id; new.ledger_id := old.ledger_id; new.description := old.description;
    new.hsn_code := old.hsn_code; new.unit_id := old.unit_id; new.quantity := old.quantity; new.unit_price := old.unit_price;
    new.gst_kind := old.gst_kind; new.gst_rate := old.gst_rate; new.cess_rate := old.cess_rate; new.cess_amount := old.cess_amount;
  end if;
  return new;
end
$$;
revoke all on function public.salesorderdocument_guard() from public, anon, authenticated;
drop trigger if exists salesorderdocument_guard on public.salesorderdocument;
create trigger salesorderdocument_guard
  before insert or update or delete on public.salesorderdocument
  for each row execute function public.salesorderdocument_guard();

create or replace function public.order_charges_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('dikho.order_save', true), '') <> 'on' and pg_trigger_depth() = 1 then
    raise exception 'Charges are saved with their order.' using errcode = 'PT400';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end
$$;
revoke all on function public.order_charges_guard() from public, anon, authenticated;
drop trigger if exists order_charges_guard on public.order_charges;
create trigger order_charges_guard
  before insert or delete on public.order_charges
  for each row execute function public.order_charges_guard();

create or replace function public.order_files_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Two uploads at once: the second waits, then counts the first.
  perform 1 from public.salesorder s where s.id = new.order_id for update;
  if (select count(*) from public.order_files f where f.order_id = new.order_id) >= 10 then
    raise exception 'An order can have at most 10 files.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.order_files_limit() from public, anon, authenticated;
drop trigger if exists order_files_limit on public.order_files;
create trigger order_files_limit
  before insert on public.order_files
  for each row execute function public.order_files_limit();

-- A line or a charge keeps the name its item or ledger had when it was chosen, and the
-- ledger is of the right kind. SECURITY DEFINER: whoever fills in orders need not be
-- able to open ledgers.
create or replace function public.order_row_names()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_nature text;
  v_party boolean;
  v_row jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
begin
  if (v_row ->> 'item_id') is not null and (v_row ->> 'item_id') is distinct from (v_old ->> 'item_id') then
    select i.name into v_name from public.items i where i.id = (v_row ->> 'item_id')::bigint for share;
    if not found then
      raise exception 'An item was removed. Choose another one.' using errcode = 'PT409';
    end if;
    new.name := v_name;
  end if;
  if (v_row ->> 'ledger_id') is not null and (v_row ->> 'ledger_id') is distinct from (v_old ->> 'ledger_id') then
    select l.name, g.nature, num_nonnulls(l.client_id, l.vendor_id) > 0 into v_name, v_nature, v_party
    from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = (v_row ->> 'ledger_id')::bigint for share of l;
    if not found then
      raise exception 'A ledger was removed. Choose another one.' using errcode = 'PT409';
    end if;
    if v_party or (coalesce(v_row ->> 'kind', '') <> 'adjustment' and v_nature not in ('income', 'expense')) then
      raise exception 'Choose an income or expense ledger.' using errcode = 'PT400';
    end if;
    new.name := v_name;
  end if;
  return new;
end
$$;
revoke all on function public.order_row_names() from public, anon, authenticated;
drop trigger if exists salesorderdocument_names on public.salesorderdocument;
create trigger salesorderdocument_names
  before insert or update of item_id, ledger_id on public.salesorderdocument
  for each row execute function public.order_row_names();
drop trigger if exists order_charges_names on public.order_charges;
create trigger order_charges_names
  before insert on public.order_charges
  for each row execute function public.order_row_names();

-- The lines of a purchase order go with it, and a sales order that something was bought
-- for stays: its foreign key would take the vendor's lines along.
create or replace function public.salesorder_before_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text;
begin
  select p.order_number into v_number
  from public.salesorderdocument d join public.salesorder p on p.id = d.purchase_order_id
  where d.sales_order_id = old.id and d.purchase_order_id <> old.id
  limit 1;
  if found then
    raise exception 'Purchase order % was made for this order, so it cannot be deleted. Delete that one first, or cancel this order.', v_number using errcode = 'PT409';
  end if;
  delete from public.salesorderdocument d where d.purchase_order_id = old.id;
  return old;
end
$$;
revoke all on function public.salesorder_before_delete() from public, anon, authenticated;
drop trigger if exists salesorder_before_delete on public.salesorder;
create trigger salesorder_before_delete
  before delete on public.salesorder
  for each row execute function public.salesorder_before_delete();

-- A client with orders stays, also when it was renamed since.
create or replace function public.clients_with_orders_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := public.party_name_key(old.company_name);
begin
  if exists (select 1 from public.salesorder s where s.client_id = old.id)
     or (v_key is not null
       and exists (
         select 1 from public.salesorder s
         where s.vendor_address_id is null and s.client_id is null and public.party_name_key(s.company) = v_key)
       and not exists (
         select 1 from public.clients c
         where c.id <> old.id and public.party_name_key(c.company_name) = v_key))
  then
    raise exception 'This client has sales orders, so it cannot be deleted.%',
      case when old.status = 1 then ' Make it inactive instead.' else '' end
      using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.clients_with_orders_stay() from public, anon, authenticated;

-- Items, units and ledgers that orders use.
create or replace function public.used_by_orders_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_used boolean;
begin
  if tg_table_name = 'items' then
    v_used := exists (select 1 from public.salesorderdocument d where d.item_id = old.id);
  elsif tg_table_name = 'item_units' then
    v_used := exists (select 1 from public.salesorderdocument d where d.unit_id = old.id);
  else
    v_used := exists (select 1 from public.salesorderdocument d where d.ledger_id = old.id)
      or exists (select 1 from public.order_charges c where c.ledger_id = old.id)
      or exists (select 1 from public.salesorder s where s.bank_ledger_id = old.id)
      or exists (select 1 from public.order_settings o where o.bank_ledger_id = old.id);
  end if;
  if v_used then
    raise exception 'Orders use this %, so it cannot be deleted.%',
      case tg_table_name when 'items' then 'item' when 'item_units' then 'unit' else 'ledger' end,
      case when coalesce((to_jsonb(old) ->> 'active')::boolean, false) then ' Make it inactive instead.' else '' end using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.used_by_orders_stay() from public, anon, authenticated;
drop trigger if exists items_of_orders_stay on public.items;
create trigger items_of_orders_stay before delete on public.items for each row execute function public.used_by_orders_stay();
drop trigger if exists item_units_of_orders_stay on public.item_units;
create trigger item_units_of_orders_stay before delete on public.item_units for each row execute function public.used_by_orders_stay();
drop trigger if exists ledgers_of_orders_stay on public.ledgers;
create trigger ledgers_of_orders_stay before delete on public.ledgers for each row execute function public.used_by_orders_stay();

-- ── 8. Functions ────────────────────────────────────────────────────────────

-- An order with everything that belongs to it, or null when the caller may not see it.
create or replace function public.get_order(p_id bigint)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select to_jsonb(s) || jsonb_build_object(
    'lines', coalesce((
      select jsonb_agg(to_jsonb(d) order by d.position nulls last, d.id) from public.salesorderdocument d
      where case when s.vendor_address_id is null then d.sales_order_id = s.id and d.purchase_order_id is null else d.purchase_order_id = s.id end), '[]'::jsonb),
    'charges', coalesce((select jsonb_agg(to_jsonb(c) order by c.kind desc, c.position, c.id) from public.order_charges c where c.order_id = s.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.id) from public.order_files f where f.order_id = s.id), '[]'::jsonb))
  from public.salesorder s
  where s.id = p_id
$$;
revoke all on function public.get_order(bigint) from public, anon;
grant execute on function public.get_order(bigint) to authenticated;

-- The GST on an amount, split, each part rounded on its own.
create or replace function public.order_tax(p_amount numeric, p_rate numeric, p_type text, out cgst numeric, out sgst numeric, out igst numeric, out utgst numeric)
language sql
immutable
set search_path = ''
as $$
  select
    case when p_type = 'Inter-State' then 0 else h.half end,
    case when p_type = 'Intra-State' then h.half else 0 end,
    case when p_type = 'Inter-State' then round(p_amount * coalesce(p_rate, 0) / 100, 2) else 0 end,
    case when p_type = 'Union Territory' then h.half else 0 end
  from (select round(p_amount * coalesce(p_rate, 0) / 200, 2) as half) h
$$;
revoke all on function public.order_tax(numeric, numeric, text) from public, anon;
grant execute on function public.order_tax(numeric, numeric, text) to authenticated;

-- Adds an order (p_id null) or replaces one, with its lines and charges: all of it, or
-- none. Amounts are worked out here; those sent along are ignored.
--   p_order    every column the form has. updated_at: the row the form was opened with,
--              so that nobody overwrites what someone else saved meanwhile.
--   p_lines    in order. One with an id is changed in place, so links to it stay; those
--              missing from the list are removed.
--   p_charges  in order, each 'charge' or 'adjustment'.
-- Runs as the caller, so the row rules decide. Returns the order as get_order() does,
-- with "repeated": true when this form was saved before.
create or replace function public.save_order(p_id bigint, p_document text, p_order jsonb, p_lines jsonb, p_charges jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_in public.salesorder;
  v_old public.salesorder;
  v_line public.salesorderdocument;
  v_lines public.salesorderdocument[] := '{}';
  v_charge public.order_charges;
  v_rows public.order_charges[] := '{}';
  v_tax record;
  v_purchase boolean := p_document = 'purchase_order';
  v_so bigint;
  v_id bigint;
  v_entry record;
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
  v_name text;
  v_changed bigint;
begin
  if p_document is null or p_document not in ('sales_order', 'purchase_order')
     or jsonb_typeof(p_order) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_typeof(p_charges) is distinct from 'array' then
    raise exception 'The order could not be read.' using errcode = 'PT400';
  end if;
  if not public.has_permission(p_document || case when p_id is null then 's.create' else 's.edit' end) then
    raise exception 'You do not have permission to % %.', case when p_id is null then 'add' else 'edit' end, case when v_purchase then 'purchase orders' else 'sales orders' end using errcode = 'PT403';
  end if;
  if jsonb_array_length(p_lines) not between 1 and 200 then
    raise exception 'An order has between 1 and 200 lines.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_charges) > 40 then
    raise exception 'An order has at most 40 charges.' using errcode = 'PT400';
  end if;
  v_in := jsonb_populate_record(null::public.salesorder, p_order);
  v_so := case when v_purchase then (p_order ->> 'sales_order_id')::bigint end;

  if p_id is null and v_in.request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('salesorder.request:' || v_in.request_id, 0));
    select s.id into v_id from public.salesorder s where s.request_id = v_in.request_id;
    if found then
      return public.get_order(v_id) || '{"repeated": true}'::jsonb;
    end if;
  end if;
  if p_id is not null then
    select * into v_old from public.salesorder s where s.id = p_id for update;
    if v_old.id is null or (v_old.vendor_address_id is not null) <> v_purchase then
      raise exception 'This order was removed, or you may not change it.' using errcode = 'PT404';
    end if;
    if v_old.cancelled_at is not null or v_old.closed_at is not null then
      raise exception 'This order is %, so it cannot be changed.', case when v_old.cancelled_at is not null then 'cancelled' else 'closed' end using errcode = 'PT409';
    end if;
    if v_in.updated_at is distinct from v_old.updated_at then
      raise exception 'Someone else changed this order meanwhile. Open it again to see what is new.' using errcode = 'PT409';
    end if;
  end if;

  if v_in.layout is null or v_in.layout not in ('item', 'account') or v_in.gst_type is null or v_in.gst_type not in ('Intra-State', 'Inter-State', 'Union Territory') then
    raise exception 'The order could not be read.' using errcode = 'PT400';
  end if;
  if v_in.order_date is null or v_in.order_date not between '2000-01-01' and '2100-12-31' then
    raise exception 'Enter the order date.' using errcode = 'PT400';
  end if;
  if v_in.campaign_end_date < v_in.campaign_start_date then
    raise exception 'The campaign ends before it starts.' using errcode = 'PT400';
  end if;
  v_in.round_method := coalesce(v_in.round_method, 'normal');

  -- Who it is for. An unchanged one need not be visible to the caller, and an order from
  -- before may name a client that is not in the list.
  if v_purchase then
    v_in.client_id := null;
    if v_in.vendor_address_id is null then
      raise exception 'Choose the vendor and its address.' using errcode = 'PT400';
    end if;
    if v_in.vendor_address_id is distinct from v_old.vendor_address_id then
      select v.company_name into v_name from public.vendor_addresses a join public.vendors v on v.id = a.vendor_id where a.id = v_in.vendor_address_id;
    else
      v_name := v_old.company;
    end if;
  else
    v_in.vendor_address_id := null;
    if v_in.client_id is not distinct from v_old.client_id and p_id is not null then
      v_name := v_old.company;
    else
      select c.company_name into v_name from public.clients c where c.id = v_in.client_id;
    end if;
  end if;
  if v_name is null then
    raise exception 'Choose the %.', case when v_purchase then 'vendor' else 'client' end using errcode = 'PT400';
  end if;
  if v_so is not null and not exists (select 1 from public.salesorder s where s.id = v_so and s.vendor_address_id is null)
     and not exists (select 1 from public.salesorderdocument d where d.purchase_order_id = p_id and d.sales_order_id = v_so) then
    raise exception 'The sales order was removed, or you may not see it.' using errcode = 'PT400';
  end if;
  if v_in.bank_ledger_id is distinct from v_old.bank_ledger_id and v_in.bank_ledger_id is not null
     and not exists (select 1 from jsonb_array_elements(public.order_choices(p_document) -> 'banks') as b (bank) where (b.bank ->> 'id')::bigint = v_in.bank_ledger_id) then
    raise exception 'Choose a bank account.' using errcode = 'PT400';
  end if;

  -- ── What every line comes to
  for v_entry in select e.value as line, e.ordinality::integer as position from jsonb_array_elements(p_lines) with ordinality as e loop
    v_line := jsonb_populate_record(null::public.salesorderdocument, v_entry.line);
    v_line.position := v_entry.position;
    v_line.gst_kind := coalesce(v_line.gst_kind, 'na');
    if v_line.gst_kind <> 'taxable' then v_line.gst_rate := null; end if;
    if v_in.layout = 'account' then
      v_line.quantity := null; v_line.unit_id := null; v_line.item_id := null;
      if v_line.ledger_id is null then
        raise exception 'Line %: choose the ledger.', v_line.position using errcode = 'PT400';
      end if;
    else
      v_line.ledger_id := null;
      if v_line.quantity is null or not (v_line.quantity > 0 and v_line.quantity < 1e9) then
        raise exception 'Line %: enter the quantity.', v_line.position using errcode = 'PT400';
      end if;
      -- Lines from before there were items have only a name.
      if v_line.item_id is null and (v_line.id is null or not exists (select 1 from public.salesorderdocument d where d.id = v_line.id and d.item_id is null and d.ledger_id is null)) then
        raise exception 'Line %: choose the item.', v_line.position using errcode = 'PT400';
      end if;
    end if;
    if v_line.unit_price is null or not (v_line.unit_price >= 0 and v_line.unit_price < 1e12) then
      raise exception 'Line %: enter the price.', v_line.position using errcode = 'PT400';
    end if;

    v_net := case when coalesce(v_in.price_with_tax, false) and v_line.gst_rate > 0 then round(v_line.unit_price * 100 / (100 + v_line.gst_rate), 2) else v_line.unit_price end;
    v_line.taxable_amount := round(coalesce(v_line.quantity, 1) * v_net, 2);
    select * into v_tax from public.order_tax(v_line.taxable_amount, v_line.gst_rate, v_in.gst_type);
    v_line.tax_amount := v_tax.cgst + v_tax.sgst + v_tax.igst + v_tax.utgst;
    v_line.cess_amount := round(v_line.taxable_amount * coalesce(v_line.cess_rate, 0) / 100, 2);
    v_gross := v_gross + v_line.taxable_amount;
    v_cgst := v_cgst + v_tax.cgst;
    v_sgst := v_sgst + v_tax.sgst;
    v_igst := v_igst + v_tax.igst;
    v_utgst := v_utgst + v_tax.utgst;
    v_cess := v_cess + v_line.cess_amount;

    if v_line.so_item_id is not null and (v_so is null or not exists (
      select 1 from public.salesorderdocument d
      where (d.id = v_line.so_item_id and d.sales_order_id = v_so and d.purchase_order_id is null) or (d.id = v_line.id and d.so_item_id = v_line.so_item_id))) then
      raise exception 'Line %: its sales order line belongs to another order.', v_line.position using errcode = 'PT400';
    end if;

    v_line.is_taxable := v_line.gst_kind = 'taxable';
    v_line.gst_type := case when v_line.is_taxable then v_in.gst_type end;
    v_line.cgst_amount := v_tax.cgst;
    v_line.sgst_amount := v_tax.sgst;
    v_line.igst_amount := v_tax.igst;
    v_line.utgst_amount := v_tax.utgst;
    v_line.after_tax_amount := v_line.taxable_amount + v_line.tax_amount;
    v_lines := v_lines || v_line;
  end loop;

  -- ── Charges, then what is added or taken off after tax
  for v_entry in
    select e.value as charge, e.ordinality::integer as position from jsonb_array_elements(p_charges) with ordinality as e
    order by (e.value ->> 'kind') = 'adjustment', e.ordinality
  loop
    v_charge := jsonb_populate_record(null::public.order_charges, v_entry.charge);
    if v_charge.ledger_id is null then
      raise exception 'Choose the ledger of every charge.' using errcode = 'PT400';
    end if;
    if v_charge.value is null then
      raise exception 'Enter the amount of every charge.' using errcode = 'PT400';
    end if;
    v_charge.is_percent := coalesce(v_charge.is_percent, false);
    if v_charge.kind = 'charge' then
      v_charge.base := null;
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
      v_base := case v_charge.base when 'gross' then v_gross when 'taxable' then v_gross + v_charges
        else v_gross + v_charges + v_cgst + v_sgst + v_igst + v_utgst + case when coalesce(v_in.cess_typed, false) then round(coalesce(v_in.cess_amount, 0), 2) else v_cess end end;
      v_charge.amount := case when v_charge.is_percent then round(v_base * v_charge.value / 100, 2) else round(v_charge.value, 2) end;
      select * into v_tax from public.order_tax(0, 0, v_in.gst_type);
      v_less := v_less + v_charge.amount;
    else
      raise exception 'The order could not be read.' using errcode = 'PT400';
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

  v_in.valid_unit := case when v_in.valid_for is not null then coalesce(v_in.valid_unit, 'days') end;
  v_in.valid_until := (v_in.order_date + case v_in.valid_unit when 'months' then make_interval(months => v_in.valid_for::integer) else make_interval(days => v_in.valid_for::integer) end)::date;

  -- ── All of it is worked out: save it
  perform set_config('dikho.order_save', 'on', true);
  if p_id is null then
    insert into public.salesorder (
      order_number, number_series_id, number_body, created_by, request_id,
      layout, company, client_id, vendor_address_id, order_date,
      title, price_with_tax, gst_type,
      valid_for, valid_unit, valid_until,
      party_gstin, billing_address, shipping_address,
      terms, bank_ledger_id,
      round_method, cess_typed, round_typed,
      charges_total, cgst_total, sgst_total, igst_total, utgst_total, cess_amount,
      adjustment_total, round_off,
      sub_total, tax_total, total,
      order_client_fullname, order_type, brand_name,
      multi_purpose_so, invoice_date,
      campaign_start_date, campaign_end_date,
      payment_receipt_amount, order_status, purchase_status,
      order_color, approved_by, approved_date, complete_date,
      invoice_courier, crm_reference_id, unique_id
    ) values (
      v_in.order_number, v_in.number_series_id, v_in.number_body, left(v_in.created_by, 200), v_in.request_id,
      v_in.layout, v_name, v_in.client_id, v_in.vendor_address_id, v_in.order_date,
      nullif(btrim(v_in.title), ''), coalesce(v_in.price_with_tax, false), v_in.gst_type,
      v_in.valid_for, v_in.valid_unit, v_in.valid_until,
      v_in.party_gstin, v_in.billing_address, v_in.shipping_address,
      nullif(btrim(v_in.terms, E' \n\r\t'), ''), v_in.bank_ledger_id,
      v_in.round_method, coalesce(v_in.cess_typed, false), coalesce(v_in.round_typed, false),
      v_charges, v_cgst, v_sgst, v_igst, v_utgst, v_cess,
      v_less, v_in.round_off,
      v_gross + v_charges, v_cgst + v_sgst + v_igst + v_utgst + v_cess, v_before + v_in.round_off,
      v_in.order_client_fullname, v_in.order_type, v_in.brand_name,
      coalesce(v_in.multi_purpose_so, false), v_in.invoice_date,
      v_in.campaign_start_date, v_in.campaign_end_date,
      v_in.payment_receipt_amount, v_in.order_status, v_in.purchase_status,
      v_in.order_color, v_in.approved_by, v_in.approved_date, v_in.complete_date,
      v_in.invoice_courier, v_in.crm_reference_id, v_in.unique_id
    ) returning id into v_id;
  else
    v_id := p_id;
    update public.salesorder s set
      order_number = coalesce(v_in.order_number, s.order_number), updated_at = now(),
      layout = v_in.layout, company = v_name, client_id = v_in.client_id, vendor_address_id = v_in.vendor_address_id, order_date = v_in.order_date,
      title = nullif(btrim(v_in.title), ''), price_with_tax = coalesce(v_in.price_with_tax, false), gst_type = v_in.gst_type,
      valid_for = v_in.valid_for, valid_unit = v_in.valid_unit, valid_until = v_in.valid_until,
      party_gstin = v_in.party_gstin, billing_address = v_in.billing_address, shipping_address = v_in.shipping_address,
      terms = nullif(btrim(v_in.terms, E' \n\r\t'), ''), bank_ledger_id = v_in.bank_ledger_id,
      round_method = v_in.round_method, cess_typed = coalesce(v_in.cess_typed, false), round_typed = coalesce(v_in.round_typed, false),
      charges_total = v_charges, cgst_total = v_cgst, sgst_total = v_sgst, igst_total = v_igst, utgst_total = v_utgst, cess_amount = v_cess,
      adjustment_total = v_less, round_off = v_in.round_off,
      sub_total = v_gross + v_charges, tax_total = v_cgst + v_sgst + v_igst + v_utgst + v_cess, total = v_before + v_in.round_off,
      order_client_fullname = v_in.order_client_fullname, order_type = v_in.order_type, brand_name = v_in.brand_name,
      multi_purpose_so = coalesce(v_in.multi_purpose_so, false), invoice_date = v_in.invoice_date,
      campaign_start_date = v_in.campaign_start_date, campaign_end_date = v_in.campaign_end_date,
      payment_receipt_amount = v_in.payment_receipt_amount, order_status = v_in.order_status, purchase_status = v_in.purchase_status,
      order_color = v_in.order_color, approved_by = v_in.approved_by, approved_date = v_in.approved_date, complete_date = v_in.complete_date,
      invoice_courier = v_in.invoice_courier, crm_reference_id = v_in.crm_reference_id, unique_id = v_in.unique_id
    where s.id = v_id;
  end if;

  delete from public.salesorderdocument d
  where case when v_purchase then d.purchase_order_id = v_id else d.sales_order_id = v_id and d.purchase_order_id is null end
    and not exists (select 1 from unnest(v_lines) as l where l.id = d.id);
  update public.salesorderdocument d set
    sales_order_id = case when v_purchase then v_so else v_id end, updated_at = now(),
    -- Of a line with an item or a ledger the name follows that: see order_row_names().
    name = case when l.item_id is null and l.ledger_id is null then coalesce(nullif(btrim(l.name), ''), d.name) else d.name end,
    item_id = l.item_id, ledger_id = l.ledger_id, so_item_id = l.so_item_id, position = l.position, description = l.description, hsn_code = l.hsn_code, unit_id = l.unit_id,
    quantity = l.quantity, unit_price = l.unit_price, gst_kind = l.gst_kind, gst_rate = l.gst_rate, cess_rate = l.cess_rate, cess_amount = l.cess_amount,
    is_taxable = l.is_taxable, gst_type = l.gst_type, taxable_amount = l.taxable_amount, cgst_amount = l.cgst_amount, sgst_amount = l.sgst_amount,
    igst_amount = l.igst_amount, utgst_amount = l.utgst_amount, tax_amount = l.tax_amount, after_tax_amount = l.after_tax_amount,
    type = l.type, short_name = l.short_name, label = l.label, "date" = l."date", invoice_number = l.invoice_number,
    document_color = l.document_color, document_note = l.document_note, self_audit_completed = coalesce(l.self_audit_completed, false), file_url = l.file_url,
    document_courier = l.document_courier, courier_status = l.courier_status
  from unnest(v_lines) as l
  where l.id = d.id and case when v_purchase then d.purchase_order_id = v_id else d.sales_order_id = v_id and d.purchase_order_id is null end;
  get diagnostics v_changed = row_count;
  if v_changed <> (select count(l.id) from unnest(v_lines) as l) then
    raise exception 'Someone else changed this order meanwhile. Open it again to see what is new.' using errcode = 'PT409';
  end if;
  insert into public.salesorderdocument (
    sales_order_id, purchase_order_id, name, reference_type,
    item_id, ledger_id, so_item_id, position, description, hsn_code, unit_id,
    quantity, unit_price, gst_kind, gst_rate, cess_rate, cess_amount,
    is_taxable, gst_type, taxable_amount, cgst_amount, sgst_amount,
    igst_amount, utgst_amount, tax_amount, after_tax_amount,
    type, short_name, label, "date", invoice_number,
    document_color, document_note, self_audit_completed, file_url,
    document_courier, courier_status
  )
  select case when v_purchase then v_so else v_id end, case when v_purchase then v_id end, '', case when v_purchase then 'Purchase Order' else 'Sales Order' end,
    l.item_id, l.ledger_id, l.so_item_id, l.position, l.description, l.hsn_code, l.unit_id,
    l.quantity, l.unit_price, l.gst_kind, l.gst_rate, l.cess_rate, l.cess_amount,
    l.is_taxable, l.gst_type, l.taxable_amount, l.cgst_amount, l.sgst_amount,
    l.igst_amount, l.utgst_amount, l.tax_amount, l.after_tax_amount,
    l.type, l.short_name, l.label, l."date", l.invoice_number,
    l.document_color, l.document_note, coalesce(l.self_audit_completed, false), l.file_url,
    l.document_courier, l.courier_status
  from unnest(v_lines) as l
  where l.id is null
  order by l.position;

  if p_id is not null then
    delete from public.order_charges c where c.order_id = v_id;
  end if;
  insert into public.order_charges (order_id, kind, position, ledger_id, name, value, is_percent, base, gst_rate, shown, amount, cgst_amount, sgst_amount, igst_amount, utgst_amount, tax_amount)
  select v_id, c.kind, c.position, c.ledger_id, '', c.value, c.is_percent, c.base, c.gst_rate, c.shown, c.amount, c.cgst_amount, c.sgst_amount, c.igst_amount, c.utgst_amount, c.tax_amount
  from unnest(v_rows) as c;

  perform set_config('dikho.order_save', 'off', true);
  return public.get_order(v_id);
end
$$;
revoke all on function public.save_order(bigint, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_order(bigint, text, jsonb, jsonb, jsonb) to authenticated;

-- 'close', 'reopen' or 'cancel'. Returns the ids that changed: the others were not in a
-- state for it, or the caller may not edit them. A cancelled order stays as it was, to be
-- looked up, and can only be deleted.
create or replace function public.set_order_state(p_ids bigint[], p_state text)
returns bigint[]
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_done bigint[];
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if p_state is null or p_state not in ('close', 'reopen', 'cancel') or coalesce(cardinality(p_ids), 0) not between 1 and 500 then
    raise exception 'Choose between 1 and 500 orders.' using errcode = 'PT400';
  end if;
  perform set_config('dikho.order_save', 'on', true);
  with changed as (
    update public.salesorder s set
      closed_at = case p_state when 'close' then now() end,
      closed_by = case p_state when 'close' then auth.uid() end,
      cancelled_at = case p_state when 'cancel' then now() end,
      cancelled_by = case p_state when 'cancel' then auth.uid() end,
      -- What Android shows.
      order_status = case p_state when 'cancel' then 'Cancelled' else s.order_status end,
      updated_at = now()
    where s.id = any (p_ids) and s.cancelled_at is null and (p_state = 'cancel' or (s.closed_at is not null) = (p_state = 'reopen'))
    returning s.id
  )
  select coalesce(array_agg(id), '{}') into v_done from changed;
  perform set_config('dikho.order_save', 'off', true);
  return v_done;
end
$$;
revoke all on function public.set_order_state(bigint[], text) from public, anon;
grant execute on function public.set_order_state(bigint[], text) to authenticated;

-- What the form and the PDF of an order need and few people may open themselves: our own
-- company, the ledgers to book charges on (by name only) and the bank accounts printed on
-- a sales order.
create or replace function public.order_choices(p_document text)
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
  if p_document is null or p_document not in ('sales_order', 'purchase_order') then
    raise exception 'The order could not be read.' using errcode = 'PT400';
  end if;
  if not public.has_permission(p_document || 's.view') and not public.has_permission(p_document || 's.create') then
    raise exception 'You do not have permission to view these orders.' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'company', (
      select to_jsonb(p) - 'id' - 'profile_code' - 'created_at' - 'updated_at' - 'invoice_prefix' - 'invoice_terms_days'
        - case when p_document = 'purchase_order' then array['bank_name', 'bank_account_name', 'bank_account_number', 'bank_ifsc', 'bank_branch'] else '{}'::text[] end
      from public.organization_profiles p order by p.created_at, p.id limit 1),
    'settings', (select to_jsonb(o) from public.order_settings o where o.document = p_document),
    'ledgers', (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'nature', g.nature, 'active', l.active) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where l.client_id is null and l.vendor_id is null),
    'banks', case when p_document = 'sales_order' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'active', l.active, 'bank_name', l.bank_name, 'account_holder', l.account_holder,
        'account_number', l.account_number, 'ifsc', l.ifsc, 'bank_branch', l.bank_branch, 'upi_id', l.upi_id) order by lower(l.name), l.id), '[]'::jsonb)
      from public.ledgers l join public.ledger_groups g on g.id = l.group_id
      where g.root_code = 'bank' and l.client_id is null and l.vendor_id is null) else '[]'::jsonb end);
end
$$;
revoke all on function public.order_choices(text) from public, anon;
grant execute on function public.order_choices(text) to authenticated;

notify pgrst, 'reload schema';
