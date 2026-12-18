-- Clients do what HisabKitab's customer ledgers do
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 1).
--
--   1. clients.export: the permission behind the Excel export.
--   2. New columns on clients: second phone, entity type, CIN, credit period,
--      late payment interest and opening balance.
--   3. client_addresses: further billing addresses, and shipping addresses.
--   4. client_opening_bills: an opening balance entered bill by bill.
--   5. client_documents, and Storage rules for clients_documents/<client id>/.
--   6. Two guards on clients: a name is used once, and a client with sales
--      orders cannot be deleted (orders hold the client by name).
--   7. save_client() and delete_clients(): each saves or deletes everything that
--      belongs to a client in one step. Both run as the caller, so RLS decides.
--
-- The billing address in use stays in the clients columns, where the Android
-- app and the Email Hub read and write it.
--
-- ORDER: apply before the dashboard that uses it goes live. Additive: today's
-- dashboard and Android 1.1.1 keep working, except that a name already in use
-- is now refused.
--
-- ROLLBACK: revert the dashboard first. The new columns and tables can stay
-- unused; to lift the guards, drop the triggers clients_name_is_free and
-- clients_with_orders_stay.

-- ── 1. Permission ───────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('clients.export', 'Clients', 'export', 'Export client lists', null, array['all'], false, null, 104)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

insert into public.template_permissions (template_id, permission_key, scope)
select t.id, 'clients.export', 'all'
from public.permission_templates t
where t.key in ('administrator', 'management', 'finance')
on conflict do nothing;

update public.permission_templates
set description = 'Reads every business module and exports client and vendor lists. No changes.'
where key = 'management';

-- ── 2. Columns on clients ───────────────────────────────────────────────────

alter table public.clients
  add column if not exists alternate_dialcode       bigint,
  add column if not exists alternate_contact        numeric,
  add column if not exists entity_type              text,
  add column if not exists cin                      text,
  add column if not exists credit_period            integer,
  add column if not exists credit_period_unit       text,
  add column if not exists late_interest_rate       numeric(5,2),
  -- The amount is never negative; the type says who owes whom. 'debit': the
  -- client owes us. 'credit': we owe the client.
  add column if not exists opening_balance          numeric(14,2),
  add column if not exists opening_balance_type     text,
  add column if not exists billing_address_name     text,
  add column if not exists shipping_same_as_billing boolean not null default true;

alter table public.clients
  drop constraint if exists clients_entity_type_known,
  drop constraint if exists clients_cin_shape,
  drop constraint if exists clients_credit_period_whole,
  drop constraint if exists clients_late_interest_rate_range,
  drop constraint if exists clients_opening_balance_whole,
  drop constraint if exists clients_billing_address_name_length;
alter table public.clients
  add constraint clients_entity_type_known check (entity_type in (
    'Proprietorship', 'HUF', 'Partnership firm', 'LLP', 'Private limited company',
    'Public limited company', 'AOP', 'Trust', 'Others')),
  add constraint clients_cin_shape check (cin ~ '^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$'),
  add constraint clients_credit_period_whole check (
    (credit_period is null and credit_period_unit is null)
    or (credit_period between 0 and 3650 and credit_period_unit is not null and credit_period_unit in ('days', 'months'))),
  add constraint clients_late_interest_rate_range check (late_interest_rate between 0 and 100),
  add constraint clients_opening_balance_whole check (
    (opening_balance is null and opening_balance_type is null)
    or (opening_balance >= 0 and opening_balance_type is not null and opening_balance_type in ('debit', 'credit'))),
  add constraint clients_billing_address_name_length check (char_length(billing_address_name) <= 100);

-- ── 3. Further addresses ────────────────────────────────────────────────────

create table if not exists public.client_addresses (
  id               bigint      generated always as identity primary key,
  client_id        bigint      not null references public.clients (id) on delete cascade,
  kind             text        not null check (kind in ('billing', 'shipping')),
  address_name     text        check (char_length(address_name) <= 100),
  -- Blank: the client's own name and GSTIN.
  party_name       text        check (char_length(party_name) <= 150),
  gstin            text        check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$'),
  address_line1    text        check (char_length(address_line1) <= 300),
  address_line2    text        check (char_length(address_line2) <= 300),
  city             text        check (char_length(city) <= 100),
  state            text        check (char_length(state) <= 100),
  pincode          text        check (char_length(pincode) <= 12),
  country          text        not null default 'India' check (char_length(country) between 1 and 100),
  contact_person   text        check (char_length(contact_person) <= 100),
  country_dialcode bigint,
  contact          numeric,
  email            text        check (char_length(email) <= 254),
  -- The shipping address in use when the client does not ship to its billing
  -- address. The billing address in use is on clients, so never one of these.
  is_default       boolean     not null default false check (kind = 'shipping' or not is_default),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists client_addresses_client_idx on public.client_addresses (client_id);
create unique index if not exists client_addresses_one_in_use
  on public.client_addresses (client_id) where is_default;

-- ── 4. Opening balance, bill by bill ────────────────────────────────────────

create table if not exists public.client_opening_bills (
  id              bigint        generated always as identity primary key,
  client_id       bigint        not null references public.clients (id) on delete cascade,
  bill_number     text          not null check (char_length(btrim(bill_number)) between 1 and 60),
  bill_date       date,
  due_date        date,
  bill_type       text          not null default 'sale'
                                check (bill_type in ('sale', 'sale_return', 'debit_note', 'credit_note')),
  total_amount    numeric(14,2) not null check (total_amount > 0),
  received_amount numeric(14,2) not null default 0,
  pending_amount  numeric(14,2) generated always as (total_amount - received_amount) stored,
  created_at      timestamptz   not null default now(),
  constraint client_opening_bills_received_range check (received_amount between 0 and total_amount),
  constraint client_opening_bills_due_after_date check (due_date >= bill_date)
);
create index if not exists client_opening_bills_client_idx on public.client_opening_bills (client_id);

-- ── 5. Documents ────────────────────────────────────────────────────────────

create table if not exists public.client_documents (
  id          bigint      generated always as identity primary key,
  client_id   bigint      not null references public.clients (id) on delete cascade,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 10485760),
  mime_type   text        not null
                          check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  -- A row can only point into its own client's folder.
  constraint client_documents_own_folder
    check (starts_with(file_path, 'clients_documents/' || client_id::text || '/'))
);
create index if not exists client_documents_client_idx on public.client_documents (client_id);

-- ── Row rules for the three tables ──────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['client_addresses', 'client_opening_bills', 'client_documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    -- Restrictive rules only narrow; this is the one they narrow.
    execute format('drop policy if exists "staff use client details" on public.%I', t);
    execute format(
      'create policy "staff use client details" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;

-- Part of the client record: adding a client adds them, and editing a client
-- may replace them.
select public.apply_crud_policies(t,
  '(select public.has_permission(''clients.view''))',
  '((select public.has_permission(''clients.create'')) or (select public.has_permission(''clients.edit'')))',
  '(select public.has_permission(''clients.edit''))',
  '((select public.has_permission(''clients.edit'')) or (select public.has_permission(''clients.delete'')))')
from unnest(array['client_addresses', 'client_opening_bills']) as t;

-- A document is added in one's own name or removed, never rewritten.
select public.apply_crud_policies('client_documents',
  '(select public.has_permission(''clients.view''))',
  'uploaded_by = (select auth.uid()) and ((select public.has_permission(''clients.create'')) or (select public.has_permission(''clients.edit'')))',
  'false',
  '((select public.has_permission(''clients.edit'')) or (select public.has_permission(''clients.delete'')))');

-- ── Storage: clients_documents/<existing client id>/<file> ──────────────────
-- The bucket itself allows 10 MB and PDF, JPEG, PNG or WEBP
-- (20261006160000_vendor_document_storage.sql). Nobody can overwrite a file.

drop policy if exists "staff read client documents" on storage.objects;
create policy "staff read client documents" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'clients_documents'
    and (select public.is_staff())
    and (select public.has_permission('clients.view'))
  );

drop policy if exists "staff upload documents for a known client" on storage.objects;
create policy "staff upload documents for a known client" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'clients_documents'
    and array_length(storage.foldername(name), 1) = 2
    and exists (select 1 from public.clients c where c.id::text = (storage.foldername(objects.name))[2])
    and (select public.is_staff())
    and ((select public.has_permission('clients.create')) or (select public.has_permission('clients.edit')))
  );

drop policy if exists "staff delete client documents" on storage.objects;
create policy "staff delete client documents" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'clients_documents'
    and (select public.is_staff())
    and ((select public.has_permission('clients.edit')) or (select public.has_permission('clients.delete')))
  );

-- ── 6. Guards ───────────────────────────────────────────────────────────────

-- Two spellings that differ only in capitals or spaces are the same name.
create or replace function public.party_name_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))), '')
$$;
revoke all on function public.party_name_key(text) from public, anon, authenticated;

-- A trigger rather than a unique index: names already used twice stay as they
-- are, and only a new or changed name is checked. SECURITY DEFINER so the check
-- sees every client, whatever the caller may view.
create or replace function public.clients_name_is_free()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := public.party_name_key(new.company_name);
begin
  if v_key is null or (tg_op = 'UPDATE' and v_key = public.party_name_key(old.company_name)) then
    return new;
  end if;
  -- Two people saving the same new name at once: the second waits, then sees the first.
  perform pg_advisory_xact_lock(hashtextextended('clients.company_name:' || v_key, 0));
  if exists (
    select 1 from public.clients c
    where c.id is distinct from new.id and public.party_name_key(c.company_name) = v_key
  ) then
    raise exception 'A client with this name already exists.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.clients_name_is_free() from public, anon, authenticated;

drop trigger if exists clients_name_is_free on public.clients;
create trigger clients_name_is_free
  before insert or update of company_name on public.clients
  for each row execute function public.clients_name_is_free();

-- Sales orders hold the client by name. Deleting a client that an order still
-- names would leave the order pointing at nobody. If another client has the same
-- name, the order keeps that one. SECURITY DEFINER: someone who sees only their
-- own orders must still be stopped by a colleague's.
create or replace function public.clients_with_orders_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := public.party_name_key(old.company_name);
begin
  if v_key is not null
     and exists (
       select 1 from public.salesorder s
       where s.vendor_address_id is null and public.party_name_key(s.company) = v_key)
     and not exists (
       select 1 from public.clients c
       where c.id <> old.id and public.party_name_key(c.company_name) = v_key)
  then
    raise exception 'This client has sales orders, so it cannot be deleted.%',
      case when old.status = 1 then ' Make it inactive instead.' else '' end
      using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.clients_with_orders_stay() from public, anon, authenticated;

drop trigger if exists clients_with_orders_stay on public.clients;
create trigger clients_with_orders_stay
  before delete on public.clients
  for each row execute function public.clients_with_orders_stay();

-- ── 7. Save and delete in one step ──────────────────────────────────────────

-- Adds a client (p_id null) or replaces one, with its further addresses and
-- opening bills: all of it is saved, or none of it. p_client holds every column.
-- p_addresses is the full list: addresses that keep their id are changed in place,
-- those missing from it are removed. p_bills replaces the bills, and the opening
-- balance is their sum, so the two can never disagree. Null leaves either as it
-- is, so a caller that does not know about them cannot wipe them. Returns the
-- client as the dashboard reads it, its addresses, bills and documents included.
create or replace function public.save_client(
  p_id bigint,
  p_client jsonb,
  p_addresses jsonb default null,
  p_bills jsonb default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_in public.clients;
  v_address public.client_addresses;
  v_id bigint;
  v_balance numeric;
begin
  if not public.has_permission(case when p_id is null then 'clients.create' else 'clients.edit' end) then
    raise exception '%', case when p_id is null
      then 'You do not have permission to add clients.'
      else 'You do not have permission to edit clients.' end using errcode = 'PT403';
  end if;
  if jsonb_typeof(p_client) is distinct from 'object'
     or coalesce(jsonb_typeof(p_addresses), 'array') <> 'array'
     or coalesce(jsonb_typeof(p_bills), 'array') <> 'array' then
    raise exception 'The client details could not be read.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_addresses) > 50 then
    raise exception 'A client can have at most 50 further addresses.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_bills) > 500 then
    raise exception 'An opening balance can have at most 500 bills.' using errcode = 'PT400';
  end if;

  v_in := jsonb_populate_record(null::public.clients, p_client);
  v_in.company_name := btrim(v_in.company_name);
  if coalesce(v_in.company_name, '') = '' then
    raise exception 'Enter the company name.' using errcode = 'PT400';
  end if;

  if jsonb_array_length(p_bills) > 0 then
    select sum((case when coalesce(b.bill_type, 'sale') in ('sale', 'debit_note') then 1 else -1 end)
               * (b.total_amount - coalesce(b.received_amount, 0)))
    into v_balance
    from jsonb_array_elements(p_bills) as e (item)
    cross join lateral jsonb_populate_record(null::public.client_opening_bills, e.item) as b;
    v_in.opening_balance := abs(v_balance);
    v_in.opening_balance_type := case when v_balance < 0 then 'credit' else 'debit' end;
  elsif p_bills is null and exists (select 1 from public.client_opening_bills b where b.client_id = p_id) then
    -- The bills stay, so their sum does too.
    select c.opening_balance, c.opening_balance_type into v_in.opening_balance, v_in.opening_balance_type
    from public.clients c where c.id = p_id;
  elsif coalesce(v_in.opening_balance, 0) = 0 then
    v_in.opening_balance := null;
    v_in.opening_balance_type := null;
  end if;

  if p_id is null then
    insert into public.clients (
      company_name, contact_person, designation, country_dialcode, contact,
      alternate_dialcode, alternate_contact, email, status,
      gstin, gstin_date, registration, pan_number, entity_type, cin, tds_percentage, tds_section,
      billing_address_name, address_line1, address_line2, city, state, pincode, country,
      shipping_same_as_billing, credit_period, credit_period_unit, late_interest_rate,
      opening_balance, opening_balance_type
    ) values (
      v_in.company_name, v_in.contact_person, v_in.designation, v_in.country_dialcode, v_in.contact,
      v_in.alternate_dialcode, v_in.alternate_contact, v_in.email, coalesce(v_in.status, 1),
      v_in.gstin, v_in.gstin_date, v_in.registration, v_in.pan_number, v_in.entity_type, v_in.cin, v_in.tds_percentage, v_in.tds_section,
      v_in.billing_address_name, v_in.address_line1, v_in.address_line2, v_in.city, v_in.state, v_in.pincode, v_in.country,
      coalesce(v_in.shipping_same_as_billing, true), v_in.credit_period, v_in.credit_period_unit, v_in.late_interest_rate,
      v_in.opening_balance, v_in.opening_balance_type
    ) returning id into v_id;
  else
    update public.clients set
      company_name = v_in.company_name, contact_person = v_in.contact_person, designation = v_in.designation,
      country_dialcode = v_in.country_dialcode, contact = v_in.contact,
      alternate_dialcode = v_in.alternate_dialcode, alternate_contact = v_in.alternate_contact,
      email = v_in.email, status = coalesce(v_in.status, 1),
      gstin = v_in.gstin, gstin_date = v_in.gstin_date, registration = v_in.registration,
      pan_number = v_in.pan_number, entity_type = v_in.entity_type, cin = v_in.cin,
      tds_percentage = v_in.tds_percentage, tds_section = v_in.tds_section,
      billing_address_name = v_in.billing_address_name, address_line1 = v_in.address_line1,
      address_line2 = v_in.address_line2, city = v_in.city, state = v_in.state,
      pincode = v_in.pincode, country = v_in.country,
      shipping_same_as_billing = coalesce(v_in.shipping_same_as_billing, true),
      credit_period = v_in.credit_period, credit_period_unit = v_in.credit_period_unit,
      late_interest_rate = v_in.late_interest_rate,
      opening_balance = v_in.opening_balance, opening_balance_type = v_in.opening_balance_type
    where id = p_id
    returning id into v_id;
    if v_id is null then
      raise exception 'This client was removed, so it could not be saved.' using errcode = 'PT404';
    end if;

    if p_addresses is not null then
      delete from public.client_addresses a
      where a.client_id = v_id
        and not exists (
          select 1 from jsonb_array_elements(p_addresses) as e (item)
          where e.item ->> 'id' = a.id::text);
      -- Cleared first, so moving "in use" from one address to another never has two.
      update public.client_addresses set is_default = false where client_id = v_id and is_default;
    end if;
    if p_bills is not null then
      delete from public.client_opening_bills where client_id = v_id;
    end if;
  end if;

  for v_address in
    select a.*
    from jsonb_array_elements(p_addresses) with ordinality as e (item, position)
    cross join lateral jsonb_populate_record(null::public.client_addresses, e.item) as a
    order by e.position
  loop
    if v_address.id is null then
      insert into public.client_addresses (
        client_id, kind, address_name, party_name, gstin, address_line1, address_line2, city, state,
        pincode, country, contact_person, country_dialcode, contact, email, is_default
      ) values (
        v_id, v_address.kind, v_address.address_name, v_address.party_name, v_address.gstin,
        v_address.address_line1, v_address.address_line2, v_address.city, v_address.state,
        v_address.pincode, coalesce(v_address.country, 'India'), v_address.contact_person,
        v_address.country_dialcode, v_address.contact, v_address.email, coalesce(v_address.is_default, false)
      );
    else
      update public.client_addresses set
        kind = v_address.kind, address_name = v_address.address_name, party_name = v_address.party_name,
        gstin = v_address.gstin, address_line1 = v_address.address_line1, address_line2 = v_address.address_line2,
        city = v_address.city, state = v_address.state, pincode = v_address.pincode,
        country = coalesce(v_address.country, 'India'), contact_person = v_address.contact_person,
        country_dialcode = v_address.country_dialcode, contact = v_address.contact, email = v_address.email,
        is_default = coalesce(v_address.is_default, false), updated_at = now()
      where id = v_address.id and client_id = v_id;
      if not found then
        raise exception 'An address was removed by someone else. Close this form and open the client again.'
          using errcode = 'PT409';
      end if;
    end if;
  end loop;

  if not coalesce(v_in.shipping_same_as_billing, true)
     and not exists (select 1 from public.client_addresses where client_id = v_id and is_default) then
    raise exception 'Choose the shipping address to use.' using errcode = 'PT400';
  end if;

  insert into public.client_opening_bills (client_id, bill_number, bill_date, due_date, bill_type, total_amount, received_amount)
  select v_id, btrim(b.bill_number), b.bill_date, b.due_date, coalesce(b.bill_type, 'sale'), b.total_amount, coalesce(b.received_amount, 0)
  from jsonb_array_elements(p_bills) with ordinality as e (item, position)
  cross join lateral jsonb_populate_record(null::public.client_opening_bills, e.item) as b
  order by e.position;

  return (
    select to_jsonb(c) || jsonb_build_object(
      'client_addresses', coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from public.client_addresses a where a.client_id = c.id), '[]'::jsonb),
      'client_opening_bills', coalesce((select jsonb_agg(to_jsonb(b) order by b.id) from public.client_opening_bills b where b.client_id = c.id), '[]'::jsonb),
      'client_documents', coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.client_documents d where d.client_id = c.id), '[]'::jsonb))
    from public.clients c
    where c.id = v_id
  );
end
$$;
revoke all on function public.save_client(bigint, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_client(bigint, jsonb, jsonb, jsonb) to authenticated;

-- Deletes the clients it may and says which it kept, and why, instead of one
-- client with orders stopping all the others. `files` are the stored documents
-- the deleted clients leave behind, for the dashboard to remove from Storage.
create or replace function public.delete_clients(p_ids bigint[])
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_id bigint;
  v_name text;
  v_files jsonb;
  v_deleted jsonb := '[]'::jsonb;
  v_kept jsonb := '[]'::jsonb;
  v_all_files jsonb := '[]'::jsonb;
begin
  if not public.has_permission('clients.delete') then
    raise exception 'You do not have permission to delete clients.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 clients to delete.' using errcode = 'PT400';
  end if;

  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select c.company_name into v_name from public.clients c where c.id = v_id;
    -- Already gone: what was asked for is true.
    continue when not found;
    select coalesce(jsonb_agg(d.file_path), '[]'::jsonb) into v_files
    from public.client_documents d where d.client_id = v_id;
    begin
      delete from public.clients where id = v_id;
      if found then
        v_deleted := v_deleted || to_jsonb(v_id);
        v_all_files := v_all_files || v_files;
      else
        -- Never called deleted: the dashboard then removes the files too.
        v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_name, 'reason', 'Could not be deleted. Reload the list and try again.'));
      end if;
    exception when sqlstate 'PT409' then
      v_kept := v_kept || jsonb_build_array(jsonb_build_object('id', v_id, 'name', v_name, 'reason', sqlerrm));
    end;
  end loop;

  return jsonb_build_object('deleted', v_deleted, 'kept', v_kept, 'files', v_all_files);
end
$$;
revoke all on function public.delete_clients(bigint[]) from public, anon;
grant execute on function public.delete_clients(bigint[]) to authenticated;

notify pgrst, 'reload schema';
