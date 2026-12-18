-- Units, item groups and items, as in HisabKitab
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 2).
--
--   1. Permissions for items, their groups and units.
--   2. item_units: the 54 standard units, and the organization's own.
--   3. item_groups: "Default Group", and the organization's own groups below it.
--   4. items: goods and services, with GST, ledgers, re-order level and opening stock.
--   5. item_prices: MRP, sale and purchase price, for the unit and the second unit.
--   6. item_images, and Storage rules for items_images/<item id>/.
--   7. The ledgers "Sale" and "Purchase", which a new item starts with, and a guard:
--      a ledger that items use stays.
--   8. save_item() and item_ledgers().
--
-- Nothing reads items yet: orders and invoices start to pick them in a later update.
-- So there is no closing stock and no last price here. Both will be worked out from
-- those documents, never stored.
--
-- ORDER: after 20261217180000_ledgers.sql, before the dashboard that uses it.
-- Additive: nothing that works today changes.
--
-- ROLLBACK: revert the dashboard, then drop the trigger ledgers_of_items_stay on
-- ledgers. The tables can stay unused.

-- ── 1. Permissions ──────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('items.view',   'Items', 'view',   'View items',   'Goods and services with their sale and purchase prices.', array['all'], false, null, 144),
  ('items.create', 'Items', 'create', 'Add items, item groups and units',    null, array['all'], false, null, 145),
  ('items.edit',   'Items', 'edit',   'Edit items, item groups and units',   null, array['all'], false, null, 146),
  ('items.delete', 'Items', 'delete', 'Delete items, item groups and units', null, array['all'], false, null, 147),
  ('items.export', 'Items', 'export', 'Export item lists', null, array['all'], false, null, 148)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

-- Sales, operations and procurement get items.view with the orders that pick items:
-- until then they have no use for a list that shows purchase prices.
insert into public.template_permissions (template_id, permission_key, scope)
select t.id, p.key, 'all'
from public.permission_templates t
join public.permissions p on p.module = 'Items'
where t.key = 'administrator'
   or (t.key = 'management' and p.action in ('view', 'export'))
   or (t.key = 'finance' and p.action in ('view', 'create', 'edit', 'export'))
on conflict do nothing;

update public.permission_templates
set description = 'Reads every business module and exports client, vendor and item lists. No changes.'
where key = 'management';

-- ── 2. Units ────────────────────────────────────────────────────────────────

create table if not exists public.item_units (
  id          bigint      generated always as identity primary key,
  name        text        not null check (char_length(btrim(name)) between 1 and 100),
  -- What documents print: PCS.
  code        text        not null check (char_length(btrim(code)) between 1 and 20),
  -- The standard unit a GST return reports this one as. Null: the unit is itself one.
  gst_unit_id bigint      references public.item_units (id) on delete restrict,
  built_in    boolean     not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint item_units_own_have_a_gst_unit check (built_in or gst_unit_id is not null)
);

create table if not exists public.item_groups (
  id         bigint      generated always as identity primary key,
  name       text        not null check (char_length(btrim(name)) between 1 and 100),
  parent_id  bigint      references public.item_groups (id) on delete restrict,
  built_in   boolean     not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint item_groups_own_have_a_parent check (built_in or parent_id is not null)
);
create index if not exists item_groups_parent_idx on public.item_groups (parent_id);

-- ── 4. Items ────────────────────────────────────────────────────────────────

create table if not exists public.items (
  id                bigint        generated always as identity primary key,
  kind              text          not null default 'goods' check (kind in ('goods', 'service')),
  name              text          not null check (char_length(name) between 1 and 1000),
  group_id          bigint        not null references public.item_groups (id) on delete restrict,
  description       text          check (char_length(description) <= 5000),
  active            boolean       not null default true,

  unit_id           bigint        not null references public.item_units (id) on delete restrict,
  second_unit_id    bigint        references public.item_units (id) on delete restrict,
  -- unit_parts of the unit are second_unit_parts of the second: 1 PCS = 10 BAG.
  unit_parts        numeric(18,6) check (unit_parts > 0 and unit_parts < 1e12),
  second_unit_parts numeric(18,6) check (second_unit_parts > 0 and second_unit_parts < 1e12),
  quantity_decimals smallint      not null default 2 check (quantity_decimals between 0 and 4),
  rate_decimals     smallint      not null default 2 check (rate_decimals between 0 and 4),

  gst_applicable    boolean       not null default true,
  gst_type          text          check (gst_type in ('taxable', 'exempt', 'no_supply', 'na')),
  -- Percent, for 'taxable' only.
  gst_rate          numeric(5,2)  check (gst_rate between 0 and 100),
  hsn_code          text          check (hsn_code ~ '^[0-9]{1,8}$'),
  cess_rate         numeric(6,2)  check (cess_rate between 0 and 1000),
  reverse_charge    boolean       not null default false,

  -- Whether the prices of this item include GST.
  sale_with_gst     boolean       not null default false,
  purchase_with_gst boolean       not null default false,
  -- The second unit's prices are worked out from the first's by save_item().
  second_prices_worked_out boolean not null default false,
  income_ledger_id  bigint        not null references public.ledgers (id) on delete restrict,
  expense_ledger_id bigint        not null references public.ledgers (id) on delete restrict,
  -- Each of these chooses the second unit instead of the first.
  income_in_second  boolean       not null default false,
  expense_in_second boolean       not null default false,

  -- Goods only.
  sku               text          check (sku = btrim(sku) and char_length(sku) between 1 and 50),
  reorder_level     numeric(16,4) check (reorder_level >= 0 and reorder_level < 1e12),
  reorder_in_second boolean       not null default false,
  opening_quantity  numeric(16,4) check (opening_quantity >= 0 and opening_quantity < 1e12),
  opening_in_second boolean       not null default false,
  opening_rate      numeric(16,4) check (opening_rate >= 0 and opening_rate < 1e12),
  opening_with_gst  boolean       not null default false,

  created_at        timestamptz   not null default now(),
  updated_at        timestamptz   not null default now(),
  constraint items_two_different_units check (second_unit_id <> unit_id),
  constraint items_conversion_with_second_unit check (num_nonnulls(second_unit_id, unit_parts, second_unit_parts) in (0, 3)),
  constraint items_gst_type_when_applicable check (gst_applicable = (gst_type is not null)),
  constraint items_gst_rate_when_taxable check ((coalesce(gst_type, '') = 'taxable') = (gst_rate is not null))
);
create index if not exists items_group_idx on public.items (group_id);
create index if not exists items_unit_idx on public.items (unit_id);
create index if not exists items_second_unit_idx on public.items (second_unit_id);
create index if not exists items_income_ledger_idx on public.items (income_ledger_id);
create index if not exists items_expense_ledger_idx on public.items (expense_ledger_id);

-- ── 5. Prices, one row for each unit ────────────────────────────────────────

create table if not exists public.item_prices (
  item_id                  bigint        not null references public.items (id) on delete cascade,
  second_unit              boolean       not null default false,
  mrp                      numeric(16,4) check (mrp >= 0 and mrp < 1e12),
  mrp_discount             numeric(16,4) check (mrp_discount >= 0 and mrp_discount < 1e12),
  mrp_discount_percent     boolean       not null default false,
  sale_price               numeric(16,4) check (sale_price >= 0 and sale_price < 1e12),
  sale_discount            numeric(16,4) check (sale_discount >= 0 and sale_discount < 1e12),
  sale_discount_percent    boolean       not null default false,
  purchase_price           numeric(16,4) check (purchase_price >= 0 and purchase_price < 1e12),
  purchase_discount        numeric(16,4) check (purchase_discount >= 0 and purchase_discount < 1e12),
  purchase_discount_percent boolean      not null default false,
  primary key (item_id, second_unit),
  constraint item_prices_percent_up_to_100 check (
    (not mrp_discount_percent or coalesce(mrp_discount, 0) <= 100)
    and (not sale_discount_percent or coalesce(sale_discount, 0) <= 100)
    and (not purchase_discount_percent or coalesce(purchase_discount, 0) <= 100))
);

-- ── 6. Images ───────────────────────────────────────────────────────────────

create table if not exists public.item_images (
  id          bigint      generated always as identity primary key,
  item_id     bigint      not null references public.items (id) on delete cascade,
  is_main     boolean     not null default false,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 10485760),
  -- No SVG, which HisabKitab takes: it can carry a script, and the bucket refuses it.
  mime_type   text        not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  -- A row can only point into its own item's folder.
  constraint item_images_own_folder check (starts_with(file_path, 'items_images/' || item_id::text || '/'))
);
create index if not exists item_images_item_idx on public.item_images (item_id);
create unique index if not exists item_images_one_main on public.item_images (item_id) where is_main;

-- ── Who may do what ─────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['item_units', 'item_groups', 'items', 'item_prices', 'item_images'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select, delete on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    -- Restrictive rules only narrow; this is the one they narrow.
    execute format('drop policy if exists "staff use items" on public.%I', t);
    execute format(
      'create policy "staff use items" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;

-- built_in is never a person's to set.
grant insert (name, code, gst_unit_id), update (name, code, gst_unit_id) on public.item_units to authenticated;
grant insert (name, parent_id), update (name, parent_id) on public.item_groups to authenticated;
grant insert, update on public.items, public.item_prices to authenticated;
grant insert on public.item_images to authenticated;

select public.apply_crud_policies(t,
  '(select public.has_permission(''items.view''))',
  '(select public.has_permission(''items.create''))',
  '(select public.has_permission(''items.edit''))',
  '(select public.has_permission(''items.delete''))')
from unnest(array['item_units', 'item_groups', 'items']) as t;

-- Part of the item: adding an item adds its prices, and editing it replaces them.
select public.apply_crud_policies('item_prices',
  '(select public.has_permission(''items.view''))',
  '((select public.has_permission(''items.create'')) or (select public.has_permission(''items.edit'')))',
  '(select public.has_permission(''items.edit''))',
  '((select public.has_permission(''items.edit'')) or (select public.has_permission(''items.delete'')))');

-- An image is added in one's own name or removed, never rewritten.
select public.apply_crud_policies('item_images',
  '(select public.has_permission(''items.view''))',
  'uploaded_by = (select auth.uid()) and ((select public.has_permission(''items.create'')) or (select public.has_permission(''items.edit'')))',
  'false',
  '((select public.has_permission(''items.edit'')) or (select public.has_permission(''items.delete'')))');

-- Storage: items_images/<existing item id>/<file>. Nobody can overwrite a file.
drop policy if exists "staff read item images" on storage.objects;
create policy "staff read item images" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'items_images'
    and (select public.is_staff())
    and (select public.has_permission('items.view'))
  );

drop policy if exists "staff upload images for a known item" on storage.objects;
create policy "staff upload images for a known item" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'items_images'
    and array_length(storage.foldername(name), 1) = 2
    and exists (select 1 from public.items i where i.id::text = (storage.foldername(objects.name))[2])
    and (select public.is_staff())
    and ((select public.has_permission('items.create')) or (select public.has_permission('items.edit')))
  );

drop policy if exists "staff delete item images" on storage.objects;
create policy "staff delete item images" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'items_images'
    and (select public.is_staff())
    and ((select public.has_permission('items.edit')) or (select public.has_permission('items.delete')))
  );

-- ── 2b. Rules for units ─────────────────────────────────────────────────────

create or replace function public.item_units_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and old.built_in then
    raise exception 'The unit "%" is built in, so it cannot be changed.', old.name using errcode = 'PT403';
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  new.code := upper(btrim(regexp_replace(coalesce(new.code, ''), '\s+', ' ', 'g')));
  if new.name = '' then
    raise exception 'Enter the unit name.' using errcode = 'PT400';
  end if;
  if new.code = '' then
    raise exception 'Enter the unit code.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('item_units', 0));
  if exists (
    select 1 from public.item_units u
    where u.id is distinct from new.id and public.party_name_key(u.name) = public.party_name_key(new.name)
  ) then
    raise exception 'A unit with this name already exists.' using errcode = 'PT409';
  end if;
  if not new.built_in and not exists (
    select 1 from public.item_units u where u.id = new.gst_unit_id and u.built_in and u.gst_unit_id is null
  ) then
    raise exception 'Choose the standard unit for GST.' using errcode = 'PT400';
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.item_units_check() from public, anon, authenticated;

drop trigger if exists item_units_check on public.item_units;
create trigger item_units_check
  before insert or update on public.item_units
  for each row execute function public.item_units_check();

create or replace function public.item_units_in_use_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.built_in then
    raise exception 'The unit "%" is built in, so it cannot be deleted.', old.name using errcode = 'PT403';
  end if;
  if exists (select 1 from public.items i where old.id in (i.unit_id, i.second_unit_id)) then
    raise exception 'The unit "%" is used by items, so it cannot be deleted.', old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.item_units_in_use_stay() from public, anon, authenticated;

drop trigger if exists item_units_in_use_stay on public.item_units;
create trigger item_units_in_use_stay
  before delete on public.item_units
  for each row execute function public.item_units_in_use_stay();

-- HisabKitab's list, as it spells them: two codes are there twice.
insert into public.item_units (name, code, built_in)
select v.name, v.code, true
from (values
  ('BAGS', 'BAG'), ('BALE', 'BAL'), ('BILLION OF UNITS', 'BOU'), ('BILLIONS OF UNITS', 'BOU'), ('BOTTLES', 'BTL'),
  ('BOXES', 'BOX'), ('BUCKLES', 'BKL'), ('BUNCHES', 'BUN'), ('BUNDLES', 'BDL'), ('CANS', 'CAN'), ('CARTONS', 'CTN'),
  ('CENTIMETERS', 'CMS'), ('CUBIC_CENTIMETERS', 'CCM'), ('CUBIC_METERS', 'CBM'), ('DOZENS', 'DOZ'), ('DRUMS', 'DRM'),
  ('GRAMMES', 'GMS'), ('GREAT_GROSS', 'GGK'), ('GROSS', 'GRS'), ('GROSS_YARDS', 'GYD'), ('KILOGRAMS', 'KGS'),
  ('KILOLITRE', 'KLR'), ('KILOMETER', 'KME'), ('KILOMETRE', 'KME'), ('LITRE', 'LET'), ('LITRES', 'LTR'), ('METERS', 'MTR'),
  ('METRIC_TON', 'MTS'), ('MILILITRE', 'MLT'), ('MILLILITRE', 'MMT'), ('NUMBERS', 'NOS'), ('OTHERS', 'OTH'), ('PACKS', 'PAC'),
  ('PAIRS', 'PRS'), ('PIECES', 'PCS'), ('QUINTAL', 'QTL'), ('ROLLS', 'ROL'), ('SETS', 'SET'), ('SQUARE FEET', 'SQF'),
  ('SQUARE METERS', 'SQM'), ('SQUARE YARDS', 'SQY'), ('TABLETS', 'TBS'), ('TEN GROSS', 'TGM'), ('THOUSANDS', 'THD'),
  ('TONNES', 'TON'), ('TUBES', 'TUB'), ('UNITS', 'UNT'), ('US GALLONS', 'UGS'), ('YARDS', 'YDS')
) as v (name, code)
where not exists (select 1 from public.item_units u where u.name = v.name);

insert into public.item_units (name, code, built_in, gst_unit_id)
select v.name, v.code, true, o.id
from (values ('DAYS', 'DAY'), ('FEETS', 'FEET'), ('HOURS', 'HRS'), ('MONTH', 'MTH'), ('WEEK', 'WEEK')) as v (name, code)
join public.item_units o on o.name = 'OTHERS' and o.built_in
where not exists (select 1 from public.item_units u where u.name = v.name);

-- ── 3b. Rules for item groups ───────────────────────────────────────────────

create or replace function public.item_groups_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_above bigint;
begin
  if tg_op = 'UPDATE' and old.built_in then
    raise exception 'The group "%" is built in, so it cannot be changed.', old.name using errcode = 'PT403';
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  if new.name = '' then
    raise exception 'Enter the group name.' using errcode = 'PT400';
  end if;
  -- One change at a time: two moves at once could make a circle.
  perform pg_advisory_xact_lock(hashtextextended('item_groups', 0));
  if exists (
    select 1 from public.item_groups g
    where g.id is distinct from new.id and public.party_name_key(g.name) = public.party_name_key(new.name)
  ) then
    raise exception 'A group with this name already exists.' using errcode = 'PT409';
  end if;
  if not new.built_in then
    if not exists (select 1 from public.item_groups g where g.id = new.parent_id) then
      raise exception 'Choose the parent group.' using errcode = 'PT400';
    end if;
    if tg_op = 'UPDATE' then
      v_above := new.parent_id;
      while v_above is not null loop
        if v_above = new.id then
          raise exception 'A group cannot be placed inside itself.' using errcode = 'PT400';
        end if;
        select g.parent_id into v_above from public.item_groups g where g.id = v_above;
      end loop;
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.item_groups_check() from public, anon, authenticated;

drop trigger if exists item_groups_check on public.item_groups;
create trigger item_groups_check
  before insert or update on public.item_groups
  for each row execute function public.item_groups_check();

create or replace function public.item_groups_in_use_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.built_in then
    raise exception 'The group "%" is built in, so it cannot be deleted.', old.name using errcode = 'PT403';
  end if;
  if exists (select 1 from public.items i where i.group_id = old.id)
     or exists (select 1 from public.item_groups g where g.parent_id = old.id) then
    raise exception 'The group "%" has items or groups in it, so it cannot be deleted.', old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.item_groups_in_use_stay() from public, anon, authenticated;

drop trigger if exists item_groups_in_use_stay on public.item_groups;
create trigger item_groups_in_use_stay
  before delete on public.item_groups
  for each row execute function public.item_groups_in_use_stay();

insert into public.item_groups (name, built_in)
select 'Default Group', true
where not exists (select 1 from public.item_groups g where g.built_in);

-- ── 4b. Rules for items ─────────────────────────────────────────────────────

-- What does not apply to an item is emptied here, whoever writes it: a service has no
-- stock, an item without GST no rate, and one unit needs no conversion.
create or replace function public.items_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
begin
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  if new.name = '' then
    raise exception 'Enter the item name.' using errcode = 'PT400';
  end if;
  new.sku := nullif(btrim(new.sku), '');
  new.hsn_code := nullif(btrim(new.hsn_code), '');

  if new.kind = 'service' then
    new.sku := null;
    new.reorder_level := null;
    new.opening_quantity := null;
    new.opening_rate := null;
    new.opening_with_gst := false;
  end if;
  if new.reorder_level is null then new.reorder_in_second := false; end if;
  if new.opening_quantity is null then new.opening_in_second := false; end if;
  if not new.gst_applicable then
    new.gst_type := null;
    new.hsn_code := null;
    new.cess_rate := null;
    new.reverse_charge := false;
  end if;
  if new.gst_type is distinct from 'taxable' then new.gst_rate := null; end if;
  if new.second_unit_id is null then
    new.unit_parts := null;
    new.second_unit_parts := null;
    new.second_prices_worked_out := false;
    new.income_in_second := false;
    new.expense_in_second := false;
    new.reorder_in_second := false;
    new.opening_in_second := false;
  end if;

  v_key := public.party_name_key(new.name);
  if tg_op = 'INSERT' or v_key <> public.party_name_key(old.name) then
    perform pg_advisory_xact_lock(hashtextextended('items.name:' || v_key, 0));
    if exists (select 1 from public.items i where i.id is distinct from new.id and public.party_name_key(i.name) = v_key) then
      raise exception 'An item with this name already exists.' using errcode = 'PT409';
    end if;
  end if;
  if new.sku is not null and (tg_op = 'INSERT' or new.sku is distinct from old.sku) then
    perform pg_advisory_xact_lock(hashtextextended('items.sku:' || lower(new.sku), 0));
    if exists (select 1 from public.items i where i.id is distinct from new.id and lower(i.sku) = lower(new.sku)) then
      raise exception 'Another item already has this SKU.' using errcode = 'PT409';
    end if;
  end if;

  -- Held until the end, so the ledger cannot move to another kind meanwhile.
  if tg_op = 'INSERT' or new.income_ledger_id is distinct from old.income_ledger_id then
    perform 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = new.income_ledger_id and g.nature = 'income' for share of l;
    if not found then
      raise exception 'Choose an income ledger.' using errcode = 'PT400';
    end if;
  end if;
  if tg_op = 'INSERT' or new.expense_ledger_id is distinct from old.expense_ledger_id then
    perform 1 from public.ledgers l join public.ledger_groups g on g.id = l.group_id
    where l.id = new.expense_ledger_id and g.nature = 'expense' for share of l;
    if not found then
      raise exception 'Choose an expense ledger.' using errcode = 'PT400';
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.items_check() from public, anon, authenticated;

drop trigger if exists items_check on public.items;
create trigger items_check
  before insert or update on public.items
  for each row execute function public.items_check();

create or replace function public.item_images_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Two uploads at once: the second waits, then counts the first.
  perform 1 from public.items i where i.id = new.item_id for update;
  if new.is_main and exists (select 1 from public.item_images m where m.item_id = new.item_id and m.is_main) then
    raise exception 'This item already has a main image.' using errcode = 'PT409';
  end if;
  if not new.is_main and (select count(*) from public.item_images m where m.item_id = new.item_id and not m.is_main) >= 4 then
    raise exception 'An item can have at most 4 additional images.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.item_images_limit() from public, anon, authenticated;

drop trigger if exists item_images_limit on public.item_images;
create trigger item_images_limit
  before insert on public.item_images
  for each row execute function public.item_images_limit();

-- ── 7. Ledgers that items use ───────────────────────────────────────────────

insert into public.ledgers (group_id, name)
select g.id, v.name
from (values ('Sale', 'income'), ('Purchase', 'expense')) as v (name, code)
join public.ledger_groups g on g.code = v.code
where not exists (
  select 1 from public.ledgers l
  where l.client_id is null and l.vendor_id is null and public.party_name_key(l.name) = public.party_name_key(v.name));

create or replace function public.ledgers_of_items_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from public.items i where old.id in (i.income_ledger_id, i.expense_ledger_id)) then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    raise exception 'This ledger is used by items, so it cannot be deleted.%',
      case when old.active then ' Make it inactive instead.' else '' end using errcode = 'PT409';
  end if;
  if (select g.nature from public.ledger_groups g where g.id = new.group_id)
     is distinct from (select g.nature from public.ledger_groups g where g.id = old.group_id) then
    raise exception 'This ledger is used by items, so it can only move within its main group.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.ledgers_of_items_stay() from public, anon, authenticated;

drop trigger if exists ledgers_of_items_stay on public.ledgers;
create trigger ledgers_of_items_stay
  before delete or update of group_id on public.ledgers
  for each row execute function public.ledgers_of_items_stay();

-- ── 8. Functions ────────────────────────────────────────────────────────────

-- The income and expense ledgers, to choose from and to name in the list, for whoever
-- works with items. Only names: anything else about a ledger needs ledgers.view.
create or replace function public.item_ledgers()
returns table (id bigint, name text, nature text, active boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Sign in to continue.' using errcode = 'PT401';
  end if;
  if not public.has_permission('items.view') then
    raise exception 'You do not have permission to view items.' using errcode = 'PT403';
  end if;
  return query
    select l.id, l.name, g.nature, l.active
    from public.ledgers l
    join public.ledger_groups g on g.id = l.group_id
    where g.nature in ('income', 'expense');
end
$$;
revoke all on function public.item_ledgers() from public, anon;
grant execute on function public.item_ledgers() to authenticated;

-- Adds an item (p_id null) or replaces one, with its prices: all of it, or none.
-- p_item holds every column. p_prices is a list of one row for each unit; null leaves
-- the prices as they are. Returns the item with its prices and images.
create or replace function public.save_item(p_id bigint, p_item jsonb, p_prices jsonb default null)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_in public.items;
  v public.items;
begin
  if not public.has_permission(case when p_id is null then 'items.create' else 'items.edit' end) then
    raise exception '%', case when p_id is null
      then 'You do not have permission to add items.'
      else 'You do not have permission to edit items.' end using errcode = 'PT403';
  end if;
  if jsonb_typeof(p_item) is distinct from 'object' or coalesce(jsonb_typeof(p_prices), 'array') <> 'array' then
    raise exception 'The item details could not be read.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_prices) > 2 or jsonb_array_length(p_prices) <> (
    select count(distinct coalesce((e.item ->> 'second_unit')::boolean, false)) from jsonb_array_elements(p_prices) as e (item)
  ) then
    raise exception 'An item has one set of prices for each unit.' using errcode = 'PT400';
  end if;

  v_in := jsonb_populate_record(null::public.items, p_item);
  if p_id is null then
    insert into public.items (
      kind, name, group_id, description, active, unit_id, second_unit_id, unit_parts, second_unit_parts,
      quantity_decimals, rate_decimals, gst_applicable, gst_type, gst_rate, hsn_code, cess_rate, reverse_charge,
      sale_with_gst, purchase_with_gst, second_prices_worked_out,
      income_ledger_id, expense_ledger_id, income_in_second, expense_in_second,
      sku, reorder_level, reorder_in_second, opening_quantity, opening_in_second, opening_rate, opening_with_gst
    ) values (
      coalesce(v_in.kind, 'goods'), v_in.name, v_in.group_id, v_in.description, coalesce(v_in.active, true),
      v_in.unit_id, v_in.second_unit_id, v_in.unit_parts, v_in.second_unit_parts,
      coalesce(v_in.quantity_decimals, 2), coalesce(v_in.rate_decimals, 2),
      coalesce(v_in.gst_applicable, true), v_in.gst_type, v_in.gst_rate, v_in.hsn_code, v_in.cess_rate, coalesce(v_in.reverse_charge, false),
      coalesce(v_in.sale_with_gst, false), coalesce(v_in.purchase_with_gst, false), coalesce(v_in.second_prices_worked_out, false),
      v_in.income_ledger_id, v_in.expense_ledger_id, coalesce(v_in.income_in_second, false), coalesce(v_in.expense_in_second, false),
      v_in.sku, v_in.reorder_level, coalesce(v_in.reorder_in_second, false),
      v_in.opening_quantity, coalesce(v_in.opening_in_second, false), v_in.opening_rate, coalesce(v_in.opening_with_gst, false)
    ) returning * into v;
  else
    update public.items set
      kind = coalesce(v_in.kind, 'goods'), name = v_in.name, group_id = v_in.group_id, description = v_in.description,
      active = coalesce(v_in.active, true),
      unit_id = v_in.unit_id, second_unit_id = v_in.second_unit_id, unit_parts = v_in.unit_parts, second_unit_parts = v_in.second_unit_parts,
      quantity_decimals = coalesce(v_in.quantity_decimals, 2), rate_decimals = coalesce(v_in.rate_decimals, 2),
      gst_applicable = coalesce(v_in.gst_applicable, true), gst_type = v_in.gst_type, gst_rate = v_in.gst_rate,
      hsn_code = v_in.hsn_code, cess_rate = v_in.cess_rate, reverse_charge = coalesce(v_in.reverse_charge, false),
      sale_with_gst = coalesce(v_in.sale_with_gst, false), purchase_with_gst = coalesce(v_in.purchase_with_gst, false),
      second_prices_worked_out = coalesce(v_in.second_prices_worked_out, false),
      income_ledger_id = v_in.income_ledger_id, expense_ledger_id = v_in.expense_ledger_id,
      income_in_second = coalesce(v_in.income_in_second, false), expense_in_second = coalesce(v_in.expense_in_second, false),
      sku = v_in.sku, reorder_level = v_in.reorder_level, reorder_in_second = coalesce(v_in.reorder_in_second, false),
      opening_quantity = v_in.opening_quantity, opening_in_second = coalesce(v_in.opening_in_second, false),
      opening_rate = v_in.opening_rate, opening_with_gst = coalesce(v_in.opening_with_gst, false)
    where id = p_id
    returning * into v;
    if v.id is null then
      raise exception 'This item was removed, so it could not be saved.' using errcode = 'PT404';
    end if;
    delete from public.item_prices p
    where p.item_id = v.id
      and (p_prices is not null or (p.second_unit and (v.second_unit_id is null or v.second_prices_worked_out)));
  end if;

  insert into public.item_prices (
    item_id, second_unit, mrp, mrp_discount, mrp_discount_percent, sale_price, sale_discount, sale_discount_percent,
    purchase_price, purchase_discount, purchase_discount_percent)
  select v.id, coalesce(p.second_unit, false),
    case when v.kind = 'goods' then p.mrp end, case when v.kind = 'goods' then p.mrp_discount end, coalesce(p.mrp_discount_percent, false),
    p.sale_price, p.sale_discount, coalesce(p.sale_discount_percent, false),
    p.purchase_price, p.purchase_discount, coalesce(p.purchase_discount_percent, false)
  from jsonb_array_elements(p_prices) as e (item)
  cross join lateral jsonb_populate_record(null::public.item_prices, e.item) as p
  where not coalesce(p.second_unit, false) or (v.second_unit_id is not null and not v.second_prices_worked_out);

  if v.second_prices_worked_out then
    -- 1 PCS = 10 BAG, so a BAG costs a tenth. A percentage stays what it is.
    insert into public.item_prices (
      item_id, second_unit, mrp, mrp_discount, mrp_discount_percent, sale_price, sale_discount, sale_discount_percent,
      purchase_price, purchase_discount, purchase_discount_percent)
    select v.id, true,
      round(p.mrp * v.unit_parts / v.second_unit_parts, v.rate_decimals),
      case when p.mrp_discount_percent then p.mrp_discount else round(p.mrp_discount * v.unit_parts / v.second_unit_parts, v.rate_decimals) end, p.mrp_discount_percent,
      round(p.sale_price * v.unit_parts / v.second_unit_parts, v.rate_decimals),
      case when p.sale_discount_percent then p.sale_discount else round(p.sale_discount * v.unit_parts / v.second_unit_parts, v.rate_decimals) end, p.sale_discount_percent,
      round(p.purchase_price * v.unit_parts / v.second_unit_parts, v.rate_decimals),
      case when p.purchase_discount_percent then p.purchase_discount else round(p.purchase_discount * v.unit_parts / v.second_unit_parts, v.rate_decimals) end, p.purchase_discount_percent
    from public.item_prices p
    where p.item_id = v.id and not p.second_unit;
  end if;

  return to_jsonb(v) || jsonb_build_object(
    'item_prices', coalesce((select jsonb_agg(to_jsonb(p) order by p.second_unit) from public.item_prices p where p.item_id = v.id), '[]'::jsonb),
    'item_images', coalesce((select jsonb_agg(to_jsonb(m) order by m.id) from public.item_images m where m.item_id = v.id), '[]'::jsonb));
end
$$;
revoke all on function public.save_item(bigint, jsonb, jsonb) from public, anon;
grant execute on function public.save_item(bigint, jsonb, jsonb) to authenticated;
