-- Number series for sales orders and purchase orders, as in HisabKitab
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 2).
--
--   1. number_series: how a kind of document is numbered. One default for each kind.
--   2. salesorder gets number_series_id and number_body, the part of the number
--      between prefix and suffix.
--   3. A trigger on salesorder gives out the number when the order is saved, and
--      refuses one that is already used in the same financial year.
--   4. Changes to a series are written to the audit log.
--   5. next_order_number(): what the form shows before saving.
--
-- The next number follows the order saved last in the series, as in HisabKitab, and
-- passes over numbers already used. Nothing is counted separately, so nothing can
-- drift away from the orders.
--
-- Both kinds start with a manual series without prefix: numbers are typed as before
-- until someone changes that in Settings. Orders that exist keep their number and
-- belong to no series. Android 1.1.1 types the whole number and sends no series; only
-- the check for a number used twice is new to it.
--
-- Invoices are not here: issue_invoice() keeps its own numbers until sales invoices
-- are built.
--
-- ORDER: after 20261217120000_client_details.sql, before the dashboard that uses it.
--
-- ROLLBACK: revert the dashboard, then drop the trigger salesorder_number on
-- salesorder. The columns and the table can stay unused.

-- ── 1. The series ───────────────────────────────────────────────────────────

create table if not exists public.number_series (
  id             bigint      generated always as identity primary key,
  document       text        not null check (document in ('sales_order', 'purchase_order')),
  name           text        not null check (name = btrim(name) and char_length(name) between 1 and 50),
  -- manual: typed. automatic: given out and shown. automatic_override: given out, can be
  -- typed over. automatic_multi_user: given out, shown only once saved.
  method         text        not null default 'automatic_override'
                             check (method in ('manual', 'automatic', 'automatic_override', 'automatic_multi_user')),
  -- Text, because "001" also says how many digits there are.
  start_number   text        not null default '1' check (start_number ~ '^[0-9]{1,12}$'),
  restart_yearly boolean     not null default true,
  -- {FY} 26-27, {FULLFY} 2026-2027, {MMM} DEC, {MM} 12, {YY} 26, {YYYY} 2026, from the order's date.
  prefix         text        not null default '' check (char_length(prefix) <= 40),
  suffix         text        not null default '' check (char_length(suffix) <= 40),
  is_default     boolean     not null default false,
  active         boolean     not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint number_series_known_parts check (
    regexp_replace(prefix, '\{(FY|FULLFY|MMM|MM|YY|YYYY)\}', '', 'g') !~ '[{}]'
    and regexp_replace(suffix, '\{(FY|FULLFY|MMM|MM|YY|YYYY)\}', '', 'g') !~ '[{}]'),
  constraint number_series_default_is_active check (active or not is_default)
);
create unique index if not exists number_series_one_default on public.number_series (document) where is_default;

alter table public.number_series enable row level security;
revoke all on table public.number_series from public, anon, authenticated;
grant select, delete on table public.number_series to authenticated;
grant insert (document, name, method, start_number, restart_yearly, prefix, suffix, is_default, active),
      update (name, method, start_number, restart_yearly, prefix, suffix, is_default, active) on public.number_series to authenticated;

drop policy if exists "staff members only" on public.number_series;
create policy "staff members only" on public.number_series as restrictive for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
drop policy if exists "staff use number series" on public.number_series;
create policy "staff use number series" on public.number_series for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
select public.apply_crud_policies('number_series',
  $p$((select public.has_permission('settings.manage'))
      or (document = 'sales_order' and ((select public.has_permission('sales_orders.view')) or (select public.has_permission('sales_orders.create'))))
      or (document = 'purchase_order' and ((select public.has_permission('purchase_orders.view')) or (select public.has_permission('purchase_orders.create')))))$p$,
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))',
  '(select public.has_permission(''settings.manage''))');

-- ── 2. Orders know their series ─────────────────────────────────────────────

alter table public.salesorder
  add column if not exists number_series_id bigint references public.number_series (id),
  add column if not exists number_body text;
create index if not exists salesorder_number_series_idx on public.salesorder (number_series_id, id) where number_series_id is not null;
create index if not exists salesorder_number_key_idx on public.salesorder (lower(regexp_replace(order_number, '\s+', '', 'g')));

-- ── 3. Small parts ──────────────────────────────────────────────────────────

-- The year the financial year starts in: March 2027 is in 2026.
create or replace function public.financial_year_of(p_date date)
returns integer
language sql
immutable
set search_path = ''
as $$ select extract(year from (p_date - interval '3 months'))::integer $$;
revoke all on function public.financial_year_of(date) from public, anon, authenticated;

-- A prefix or suffix for a date.
create or replace function public.number_series_text(p_text text, p_date date)
returns text
language sql
stable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(replace(coalesce(p_text, ''),
    '{FULLFY}', y.fy || '-' || (y.fy + 1)),
    '{FY}', right(y.fy::text, 2) || '-' || right((y.fy + 1)::text, 2)),
    '{MMM}', to_char(p_date, 'MON')),
    '{MM}', to_char(p_date, 'MM')),
    '{YYYY}', to_char(p_date, 'YYYY')),
    '{YY}', to_char(p_date, 'YY'))
  from (select public.financial_year_of(p_date) as fy) y
$$;
revoke all on function public.number_series_text(text, date) from public, anon, authenticated;

-- Is this number used by another order of the same kind in the same financial year?
create or replace function public.order_number_is_used(p_document text, p_number text, p_date date, p_except bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.salesorder s
    where lower(regexp_replace(s.order_number, '\s+', '', 'g')) = lower(regexp_replace(p_number, '\s+', '', 'g'))
      and (s.vendor_address_id is null) = (p_document = 'sales_order')
      and public.financial_year_of(coalesce(s.order_date, (s.created_at at time zone 'Asia/Kolkata')::date)) = public.financial_year_of(p_date)
      and s.id is distinct from p_except)
$$;
revoke all on function public.order_number_is_used(text, text, date, bigint) from public, anon, authenticated;

-- The next free number of a series, without prefix and suffix.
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
  select s.number_body into v_last
  from public.salesorder s
  where s.number_series_id = p_series.id and s.number_body ~ '^[0-9]{1,15}$'
    and (not p_series.restart_yearly
         or public.financial_year_of(coalesce(s.order_date, (s.created_at at time zone 'Asia/Kolkata')::date)) = public.financial_year_of(p_date))
  order by s.id desc
  limit 1;
  v_next := coalesce(v_last::bigint + 1, p_series.start_number::bigint);
  loop
    v_body := case when length(v_next::text) < length(p_series.start_number)
      then lpad(v_next::text, length(p_series.start_number), '0') else v_next::text end;
    exit when not public.order_number_is_used(p_series.document, v_before || v_body || v_after, p_date, null);
    v_next := v_next + 1;
  end loop;
  return v_body;
end
$$;
revoke all on function public.number_series_next(public.number_series, date) from public, anon, authenticated;

-- ── 4. Rules of a series ────────────────────────────────────────────────────

create or replace function public.number_series_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.document is distinct from old.document then
    raise exception 'A series stays with the document it was made for.' using errcode = 'PT400';
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  if new.name = '' then
    raise exception 'Enter the series name.' using errcode = 'PT400';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('number_series:' || new.document, 0));
  if exists (
    select 1 from public.number_series s
    where s.document = new.document and s.id is distinct from new.id and public.party_name_key(s.name) = public.party_name_key(new.name)
  ) then
    raise exception 'A series with this name already exists.' using errcode = 'PT409';
  end if;
  if new.is_default and not new.active then
    raise exception 'The default series stays active. Choose another default first.' using errcode = 'PT409';
  end if;
  if tg_op = 'UPDATE' and old.is_default and not new.is_default and pg_trigger_depth() = 1 then
    raise exception 'Choose another series as the default instead.' using errcode = 'PT409';
  end if;
  if new.is_default then
    update public.number_series s set is_default = false
    where s.document = new.document and s.is_default and s.id is distinct from new.id;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.number_series_check() from public, anon, authenticated;

drop trigger if exists number_series_check on public.number_series;
create trigger number_series_check
  before insert or update on public.number_series
  for each row execute function public.number_series_check();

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
  if exists (select 1 from public.salesorder s where s.number_series_id = old.id) then
    raise exception 'Orders are numbered with "%", so it cannot be deleted. Make it inactive instead.', old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.number_series_in_use_stay() from public, anon, authenticated;

drop trigger if exists number_series_in_use_stay on public.number_series;
create trigger number_series_in_use_stay
  before delete on public.number_series
  for each row execute function public.number_series_in_use_stay();

insert into public.number_series (document, name, method, is_default)
select d.document, 'Default series', 'manual', true
from unnest(array['sales_order', 'purchase_order']) as d (document)
where not exists (select 1 from public.number_series s where s.document = d.document and s.is_default);

-- Who changed how documents are numbered, and what it was before.
create or replace function public.number_series_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The old default steps down by itself when another takes its place.
  if pg_trigger_depth() = 1 then
    perform public.um_audit(auth.uid(), null, 'settings.number_series',
      case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end, '{}'::jsonb);
  end if;
  return null;
end
$$;
revoke all on function public.number_series_audit() from public, anon, authenticated;

drop trigger if exists number_series_audit on public.number_series;
create trigger number_series_audit
  after insert or update or delete on public.number_series
  for each row execute function public.number_series_audit();

-- ── 5. Giving out the number ────────────────────────────────────────────────

-- SECURITY DEFINER: whoever may see only their own orders still gets a number that
-- nobody else has. The row rules of salesorder decide who may save the order at all.
create or replace function public.salesorder_number()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_document text := case when new.vendor_address_id is null then 'sales_order' else 'purchase_order' end;
  v_date date := coalesce(new.order_date, (coalesce(new.created_at, now()) at time zone 'Asia/Kolkata')::date);
  v_old_date date;
  v_series public.number_series;
  v_before text;
  v_after text;
begin
  if tg_op = 'UPDATE' then
    if new.number_series_id is distinct from old.number_series_id then
      raise exception 'The number series of a saved order cannot be changed.' using errcode = 'PT400';
    end if;
    new.number_body := old.number_body;
    v_old_date := coalesce(old.order_date, (old.created_at at time zone 'Asia/Kolkata')::date);
    if new.order_number is not distinct from old.order_number
      and public.financial_year_of(v_date) = public.financial_year_of(v_old_date) then
      return new;
    end if;
  end if;

  -- One order at a time for each kind, so that two people never get the same number.
  perform pg_advisory_xact_lock(hashtextextended('salesorder.number:' || v_document, 0));
  if new.number_series_id is not null then
    select * into v_series from public.number_series s where s.id = new.number_series_id;
  end if;

  if tg_op = 'INSERT' and new.number_series_id is not null then
    if v_series.id is null or not v_series.active or v_series.document <> v_document then
      raise exception 'This number series is not in use. Choose another one.' using errcode = 'PT409';
    end if;
    new.number_body := nullif(btrim(coalesce(new.number_body, '')), '');
    if v_series.method in ('automatic', 'automatic_multi_user') then
      new.number_body := null;
    elsif v_series.method = 'manual' and new.number_body is null then
      raise exception 'Enter the order number.' using errcode = 'PT400';
    elsif v_series.method = 'automatic_override' and new.number_body !~ '^[0-9]{1,12}$' then
      raise exception 'The number between prefix and suffix has up to 12 digits.' using errcode = 'PT400';
    elsif char_length(new.number_body) > 50 then
      raise exception 'The order number has up to 50 characters.' using errcode = 'PT400';
    end if;
    new.number_body := coalesce(new.number_body, public.number_series_next(v_series, v_date));
    new.order_number := public.number_series_text(v_series.prefix, v_date) || new.number_body || public.number_series_text(v_series.suffix, v_date);
  elsif tg_op = 'INSERT' then
    new.number_body := null;
  end if;

  new.order_number := btrim(new.order_number);
  if new.order_number is null or new.order_number = '' then
    raise exception 'Enter the order number.' using errcode = 'PT400';
  end if;

  if tg_op = 'UPDATE' and v_series.id is not null and new.order_number is distinct from old.order_number then
    if v_series.method in ('automatic', 'automatic_multi_user') then
      raise exception 'This number was given out automatically, so it cannot be changed.' using errcode = 'PT409';
    end if;
    -- The whole number was typed. The series goes on from its middle part, if it still has one.
    v_before := public.number_series_text(v_series.prefix, v_date);
    v_after := public.number_series_text(v_series.suffix, v_date);
    new.number_body := case
      when char_length(new.order_number) > char_length(v_before) + char_length(v_after)
        and left(new.order_number, char_length(v_before)) = v_before and right(new.order_number, char_length(v_after)) = v_after
      then substr(new.order_number, char_length(v_before) + 1, char_length(new.order_number) - char_length(v_before) - char_length(v_after)) end;
  end if;

  if public.order_number_is_used(v_document, new.order_number, v_date, new.id) then
    raise exception 'The number % is already used in this financial year.', new.order_number using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.salesorder_number() from public, anon, authenticated;

drop trigger if exists salesorder_number on public.salesorder;
create trigger salesorder_number
  before insert or update of order_number, number_series_id, number_body, order_date on public.salesorder
  for each row execute function public.salesorder_number();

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
  if not public.has_permission('settings.manage') and not public.has_permission(v_series.document || 's.create') then
    raise exception 'You do not have permission to add these orders.' using errcode = 'PT403';
  end if;
  return jsonb_build_object(
    'prefix', public.number_series_text(v_series.prefix, v_date),
    'body', case when v_series.method = 'manual' then null else public.number_series_next(v_series, v_date) end,
    'suffix', public.number_series_text(v_series.suffix, v_date));
end
$$;
revoke all on function public.next_order_number(bigint, date) from public, anon;
grant execute on function public.next_order_number(bigint, date) to authenticated;
