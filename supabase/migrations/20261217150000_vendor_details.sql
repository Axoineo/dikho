-- Vendors do what HisabKitab's supplier ledgers do
-- (docs/tasks/2026-12-16-crm-hisabkitab-parity.md, phase 1). The same as
-- 20261217120000_client_details.sql does for clients, which must be applied first.
--
--   1. New columns on vendors: second phone, entity type, CIN, a payment term in
--      months, late payment interest, and who owes the opening balance.
--   2. vendor_addresses: an address can have a name, a second line and its own
--      GSTIN, so a vendor can have several billing addresses.
--   3. vendor_dispatch_addresses: where the vendor's goods come from.
--   4. vendor_opening_bills: an opening balance entered bill by bill.
--   5. vendor_documents: any number of documents, and who may delete a file.
--   6. Guards on vendors: a name is used once, and a vendor or an address with
--      purchase orders cannot be deleted.
--   7. save_vendor() and delete_vendors(): each saves or deletes everything that
--      belongs to a vendor in one step. Both run as the caller, so RLS decides.
--
-- Every row of vendor_addresses is a billing address, and the one with is_default
-- is the main one: that is how the Android app, the Email Hub and purchase orders
-- read them. Dispatch addresses have their own table so those never offer one.
--
-- ORDER: apply before the dashboard that uses it goes live. Additive: today's
-- dashboard, the public form and Android 1.1.1 keep working, except that staff
-- can no longer give a vendor a name already in use.
--
-- ROLLBACK: revert the dashboard first. The new columns and tables can stay
-- unused; to lift the guards, drop the triggers vendors_name_is_free,
-- vendors_with_orders_stay and vendor_addresses_with_orders_stay.

-- ── 1. Columns on vendors ───────────────────────────────────────────────────

alter table public.vendors
  add column if not exists alternate_dialcode       bigint,
  add column if not exists alternate_contact        text,
  add column if not exists entity_type              text,
  add column if not exists cin                      text,
  -- A payment term is payment_term_value days, or this many months. Never both.
  add column if not exists payment_term_months      integer,
  add column if not exists late_interest_rate       numeric(5,2),
  -- 'credit': we owe the vendor. 'debit': the vendor owes us. Null, on a balance
  -- saved before this column or by the Android app, means credit.
  add column if not exists opening_balance_type     text,
  add column if not exists dispatch_same_as_billing boolean not null default true;

alter table public.vendors
  drop constraint if exists vendors_alternate_contact_digits,
  drop constraint if exists vendors_entity_type_known,
  drop constraint if exists vendors_cin_shape,
  drop constraint if exists vendors_payment_term_months_range,
  drop constraint if exists vendors_late_interest_rate_range,
  drop constraint if exists vendors_opening_balance_type_known;
alter table public.vendors
  add constraint vendors_alternate_contact_digits check (alternate_contact ~ '^[0-9]{4,15}$'),
  add constraint vendors_entity_type_known check (entity_type in (
    'Proprietorship', 'HUF', 'Partnership firm', 'LLP', 'Private limited company',
    'Public limited company', 'AOP', 'Trust', 'Others')),
  add constraint vendors_cin_shape check (cin ~ '^[A-Z][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$'),
  add constraint vendors_payment_term_months_range check (payment_term_months between 0 and 3650),
  add constraint vendors_late_interest_rate_range check (late_interest_rate between 0 and 100),
  add constraint vendors_opening_balance_type_known check (opening_balance_type in ('debit', 'credit'));

-- ── 2. Billing addresses ────────────────────────────────────────────────────

-- `address` is the first line, `zipcode` the PIN code.
alter table public.vendor_addresses
  add column if not exists address_name  text,
  add column if not exists address_line2 text,
  -- Blank: the vendor's own GSTIN.
  add column if not exists gstin         text;

alter table public.vendor_addresses
  drop constraint if exists vendor_addresses_address_name_length,
  drop constraint if exists vendor_addresses_address_line2_length,
  drop constraint if exists vendor_addresses_gstin_shape;
alter table public.vendor_addresses
  add constraint vendor_addresses_address_name_length check (char_length(address_name) <= 100),
  add constraint vendor_addresses_address_line2_length check (char_length(address_line2) <= 300),
  add constraint vendor_addresses_gstin_shape check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z][A-Z][0-9A-Z]$');

create index if not exists vendor_addresses_vendor_idx on public.vendor_addresses (vendor_id);
-- For the guards in part 6, and for the foreign key itself.
create index if not exists salesorder_vendor_address_idx on public.salesorder (vendor_address_id);

-- ── 3. Dispatch addresses ───────────────────────────────────────────────────

create table if not exists public.vendor_dispatch_addresses (
  id               bigint      generated always as identity primary key,
  vendor_id        bigint      not null references public.vendors (id) on delete cascade,
  address_name     text        check (char_length(address_name) <= 100),
  -- Blank: the vendor's own name and GSTIN.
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
  -- The one in use, when goods do not leave from the billing address.
  is_default       boolean     not null default false,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists vendor_dispatch_addresses_vendor_idx on public.vendor_dispatch_addresses (vendor_id);
create unique index if not exists vendor_dispatch_addresses_one_in_use
  on public.vendor_dispatch_addresses (vendor_id) where is_default;

-- ── 4. Opening balance, bill by bill ────────────────────────────────────────

create table if not exists public.vendor_opening_bills (
  id             bigint        generated always as identity primary key,
  vendor_id      bigint        not null references public.vendors (id) on delete cascade,
  bill_number    text          not null check (char_length(btrim(bill_number)) between 1 and 60),
  bill_date      date,
  due_date       date,
  bill_type      text          not null default 'purchase'
                               check (bill_type in ('purchase', 'purchase_return', 'debit_note', 'credit_note')),
  total_amount   numeric(14,2) not null check (total_amount > 0),
  paid_amount    numeric(14,2) not null default 0,
  pending_amount numeric(14,2) generated always as (total_amount - paid_amount) stored,
  created_at     timestamptz   not null default now(),
  constraint vendor_opening_bills_paid_range check (paid_amount between 0 and total_amount),
  constraint vendor_opening_bills_due_after_date check (due_date >= bill_date)
);
create index if not exists vendor_opening_bills_vendor_idx on public.vendor_opening_bills (vendor_id);

-- What is pending on a bill, as it counts towards what we owe the vendor: a return
-- or a debit note takes off.
create or replace function public.vendor_bill_effect(p_type text, p_total numeric, p_paid numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select (case when p_type in ('purchase', 'credit_note') then 1 else -1 end) * (p_total - coalesce(p_paid, 0))
$$;
revoke all on function public.vendor_bill_effect(text, numeric, numeric) from public, anon;
grant execute on function public.vendor_bill_effect(text, numeric, numeric) to authenticated;

-- ── 5. Documents ────────────────────────────────────────────────────────────

create table if not exists public.vendor_documents (
  id          bigint      generated always as identity primary key,
  vendor_id   bigint      not null references public.vendors (id) on delete cascade,
  file_name   text        not null check (char_length(file_name) between 1 and 255),
  file_path   text        not null unique,
  file_size   bigint      not null check (file_size between 1 and 10485760),
  mime_type   text        not null
                          check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  uploaded_by uuid        default auth.uid() references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  -- A row can only point into its own vendor's folder.
  constraint vendor_documents_own_folder
    check (starts_with(file_path, 'vendors_documents/' || vendor_id::text || '/'))
);
create index if not exists vendor_documents_vendor_idx on public.vendor_documents (vendor_id);

-- The Android app 1.1.1, the public form and the old dashboard write to vendors
-- without knowing the columns and tables above:
--   a number of days typed there replaces the months;
--   a balance entered bill by bill stays the sum of its bills;
--   they show one document, named in two columns of vendors. While none is named
--   there, that is the vendor's first one.
create or replace function public.vendors_stay_in_step()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_balance numeric;
begin
  if new.payment_term_value is not null then
    new.payment_term_months := null;
  end if;

  select sum(public.vendor_bill_effect(b.bill_type, b.total_amount, b.paid_amount)) into v_balance
  from public.vendor_opening_bills b where b.vendor_id = new.id;
  if v_balance is not null then
    new.opening_balance := abs(v_balance);
    new.opening_balance_type := case when v_balance < 0 then 'debit' else 'credit' end;
  end if;

  if coalesce(new.vendor_document_file_path, '') = '' then
    select d.file_path, d.file_name into new.vendor_document_file_path, new.vendor_document_file_name
    from public.vendor_documents d where d.vendor_id = new.id order by d.id limit 1;
  end if;
  return new;
end
$$;
revoke all on function public.vendors_stay_in_step() from public, anon, authenticated;

drop trigger if exists vendors_stay_in_step on public.vendors;
create trigger vendors_stay_in_step
  before update on public.vendors
  for each row execute function public.vendors_stay_in_step();

-- A first document takes the place in vendors, and one that is removed leaves it.
-- SECURITY DEFINER: whoever may only add vendors may not change them otherwise.
create or replace function public.vendors_name_a_document()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.vendors
    set vendor_document_file_path = new.file_path, vendor_document_file_name = new.file_name
    where id = new.vendor_id and coalesce(vendor_document_file_path, '') = '';
  else
    update public.vendors
    set vendor_document_file_path = null, vendor_document_file_name = null
    where id = old.vendor_id and vendor_document_file_path = old.file_path;
  end if;
  return null;
end
$$;
revoke all on function public.vendors_name_a_document() from public, anon, authenticated;

drop trigger if exists vendors_name_a_document on public.vendor_documents;
create trigger vendors_name_a_document
  after insert or delete on public.vendor_documents
  for each row execute function public.vendors_name_a_document();

-- ── Row rules for the three tables ──────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['vendor_dispatch_addresses', 'vendor_opening_bills', 'vendor_documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon', t);
    execute format('grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    -- Restrictive rules only narrow; this is the one they narrow.
    execute format('drop policy if exists "staff use vendor details" on public.%I', t);
    execute format(
      'create policy "staff use vendor details" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;

-- Part of the vendor record, as vendor_addresses already is: adding a vendor adds
-- them, and editing a vendor may replace them.
select public.apply_crud_policies(t,
  '(select public.has_permission(''vendors.view''))',
  '((select public.has_permission(''vendors.create'')) or (select public.has_permission(''vendors.edit'')))',
  '(select public.has_permission(''vendors.edit''))',
  '((select public.has_permission(''vendors.edit'')) or (select public.has_permission(''vendors.delete'')))')
from unnest(array['vendor_dispatch_addresses', 'vendor_opening_bills']) as t;

-- A document is added in one's own name or removed, never rewritten.
select public.apply_crud_policies('vendor_documents',
  '(select public.has_permission(''vendors.view''))',
  'uploaded_by = (select auth.uid()) and ((select public.has_permission(''vendors.create'')) or (select public.has_permission(''vendors.edit'')))',
  'false',
  '((select public.has_permission(''vendors.edit'')) or (select public.has_permission(''vendors.delete'')))');

-- ── Storage: deleting a vendor's files ──────────────────────────────────────
-- Reading and uploading stay as 20261006160000_vendor_document_storage.sql has
-- them. There, staff could delete only their own uploads, so a document someone
-- else attached, or one from the public form, could never go. Now a file can go
-- once no vendor names it: the record is changed or deleted first, and that takes
-- vendors.edit or vendors.delete. The records must be in view, or a file would
-- look unused to someone who cannot see who uses it.

drop policy if exists "staff delete their own vendor document uploads" on storage.objects;
drop policy if exists "staff delete vendor documents nobody names" on storage.objects;
create policy "staff delete vendor documents nobody names" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'Dikho'
    and (storage.foldername(name))[1] = 'vendors_documents'
    and (select public.is_staff())
    and (select public.has_permission('vendors.view'))
    and not exists (select 1 from public.vendors v where v.vendor_document_file_path = objects.name)
    and not exists (select 1 from public.vendor_documents d where d.file_path = objects.name)
  );

drop policy if exists "permission: vendor documents delete" on storage.objects;
create policy "permission: vendor documents delete" on storage.objects
  as restrictive for delete to authenticated
  using (not (bucket_id = 'Dikho' and (storage.foldername(name))[1] = 'vendors_documents')
         or (select public.has_permission('vendors.edit'))
         or (select public.has_permission('vendors.delete')));

-- ── 6. Guards ───────────────────────────────────────────────────────────────

-- As clients_name_is_free(): names already used twice stay, and only a new or
-- changed name is checked. A registration from the public form comes with nobody
-- signed in and is kept whatever its name, for staff to compare: refusing it would
-- tell a stranger who our vendors are.
create or replace function public.vendors_name_is_free()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := public.party_name_key(new.company_name);
begin
  if v_key is null or auth.uid() is null
     or (tg_op = 'UPDATE' and v_key = public.party_name_key(old.company_name)) then
    return new;
  end if;
  -- Two people saving the same new name at once: the second waits, then sees the first.
  perform pg_advisory_xact_lock(hashtextextended('vendors.company_name:' || v_key, 0));
  if exists (
    select 1 from public.vendors v
    where v.id is distinct from new.id and public.party_name_key(v.company_name) = v_key
  ) then
    raise exception 'A vendor with this name already exists.' using errcode = 'PT409';
  end if;
  return new;
end
$$;
revoke all on function public.vendors_name_is_free() from public, anon, authenticated;

drop trigger if exists vendors_name_is_free on public.vendors;
create trigger vendors_name_is_free
  before insert or update of company_name on public.vendors
  for each row execute function public.vendors_name_is_free();

-- vendor_address_id is what makes a row of salesorder a purchase order, and its
-- foreign key empties it when the address goes: the order would turn into a sales
-- order. SECURITY DEFINER: someone who may not see purchase orders must still be
-- stopped by one.
create or replace function public.vendors_with_orders_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.vendor_addresses a
    join public.salesorder s on s.vendor_address_id = a.id
    where a.vendor_id = old.id
  ) then
    raise exception 'This vendor has purchase orders, so it cannot be deleted.%',
      case when old.status = 1 then ' Make it inactive instead.' else '' end
      using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.vendors_with_orders_stay() from public, anon, authenticated;

drop trigger if exists vendors_with_orders_stay on public.vendors;
create trigger vendors_with_orders_stay
  before delete on public.vendors
  for each row execute function public.vendors_with_orders_stay();

create or replace function public.vendor_addresses_with_orders_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.salesorder s where s.vendor_address_id = old.id) then
    raise exception 'A purchase order uses the address "%", so it cannot be removed.',
      coalesce(nullif(btrim(old.address_name), ''), nullif(btrim(old.address), ''), nullif(btrim(old.city), ''), 'without details')
      using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.vendor_addresses_with_orders_stay() from public, anon, authenticated;

drop trigger if exists vendor_addresses_with_orders_stay on public.vendor_addresses;
create trigger vendor_addresses_with_orders_stay
  before delete on public.vendor_addresses
  for each row execute function public.vendor_addresses_with_orders_stay();

-- ── 7. Save and delete in one step ──────────────────────────────────────────

-- Adds a vendor (p_id null) or replaces one, with its addresses and opening bills:
-- all of it is saved, or none of it. p_vendor holds every column the form has.
-- p_addresses is the full list of billing addresses with exactly one main one, which
-- may be empty: a purchase order needs a row to point to. p_dispatch is the full list
-- of dispatch addresses. Addresses that keep their id are changed in place, those
-- missing from a list are removed. p_bills replaces the bills, and the opening balance
-- is their sum. Null leaves a list as it is, so a caller that does not know about it
-- cannot wipe it. Returns the vendor as the dashboard reads it.
create or replace function public.save_vendor(
  p_id bigint,
  p_vendor jsonb,
  p_addresses jsonb default null,
  p_dispatch jsonb default null,
  p_bills jsonb default null
)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_in public.vendors;
  v_address public.vendor_addresses;
  v_dispatch public.vendor_dispatch_addresses;
  v_id bigint := p_id;
  v_balance numeric;
begin
  if not public.has_permission(case when p_id is null then 'vendors.create' else 'vendors.edit' end) then
    raise exception '%', case when p_id is null
      then 'You do not have permission to add vendors.'
      else 'You do not have permission to edit vendors.' end using errcode = 'PT403';
  end if;
  if jsonb_typeof(p_vendor) is distinct from 'object'
     or coalesce(jsonb_typeof(p_addresses), 'array') <> 'array'
     or coalesce(jsonb_typeof(p_dispatch), 'array') <> 'array'
     or coalesce(jsonb_typeof(p_bills), 'array') <> 'array' then
    raise exception 'The vendor details could not be read.' using errcode = 'PT400';
  end if;
  if coalesce(jsonb_array_length(p_addresses), 1) + coalesce(jsonb_array_length(p_dispatch), 0) > 51 then
    raise exception 'A vendor can have at most 50 further addresses.' using errcode = 'PT400';
  end if;
  if jsonb_array_length(p_bills) > 500 then
    raise exception 'An opening balance can have at most 500 bills.' using errcode = 'PT400';
  end if;
  if (p_id is null or p_addresses is not null) and (
    select count(*) from jsonb_array_elements(p_addresses) as e (item) where e.item -> 'is_default' = 'true'::jsonb
  ) <> 1 then
    raise exception 'Choose the main billing address.' using errcode = 'PT400';
  end if;

  v_in := jsonb_populate_record(null::public.vendors, p_vendor);
  v_in.company_name := btrim(v_in.company_name);
  if coalesce(v_in.company_name, '') = '' then
    raise exception 'Enter the company name.' using errcode = 'PT400';
  end if;

  if jsonb_array_length(p_bills) > 0 then
    select sum(public.vendor_bill_effect(coalesce(b.bill_type, 'purchase'), b.total_amount, b.paid_amount)) into v_balance
    from jsonb_array_elements(p_bills) as e (item)
    cross join lateral jsonb_populate_record(null::public.vendor_opening_bills, e.item) as b;
    v_in.opening_balance := abs(v_balance);
    v_in.opening_balance_type := case when v_balance < 0 then 'debit' else 'credit' end;
  elsif coalesce(round(v_in.opening_balance, 2), 0) = 0 then
    v_in.opening_balance := null;
    v_in.opening_balance_type := null;
  else
    v_in.opening_balance := round(v_in.opening_balance, 2);
    v_in.opening_balance_type := coalesce(v_in.opening_balance_type, 'credit');
  end if;
  -- The column takes any number, so the limits are here.
  if v_in.opening_balance not between 0 and 999999999999.99 then
    raise exception 'The opening balance is not an amount that can be saved.' using errcode = 'PT400';
  end if;

  if p_id is null then
    insert into public.vendors (
      company_name, alias, vendor_type, contact_person, country_code, country_dialcode, contact,
      alternate_dialcode, alternate_contact, email, status, media_id, sub_media_id,
      gstin, gstin_date, registration, pan_number, entity_type, cin, tds_percentage, tds_section,
      payment_term_value, payment_term_months, payment_term_type, payment_term_invoice_date, late_interest_rate,
      opening_balance, opening_balance_type, dispatch_same_as_billing,
      vendor_bank_name, vendor_ifsc_code, vendor_account_number, vendor_confirm_account_number, created_at
    ) values (
      v_in.company_name, v_in.alias, v_in.vendor_type, v_in.contact_person, v_in.country_code, v_in.country_dialcode, v_in.contact,
      v_in.alternate_dialcode, v_in.alternate_contact, v_in.email, coalesce(v_in.status, 1), v_in.media_id, v_in.sub_media_id,
      v_in.gstin, v_in.gstin_date, v_in.registration, v_in.pan_number, v_in.entity_type, v_in.cin, v_in.tds_percentage, v_in.tds_section,
      v_in.payment_term_value, case when v_in.payment_term_value is null then v_in.payment_term_months end,
      v_in.payment_term_type, v_in.payment_term_invoice_date, v_in.late_interest_rate,
      v_in.opening_balance, v_in.opening_balance_type, coalesce(v_in.dispatch_same_as_billing, true),
      v_in.vendor_bank_name, v_in.vendor_ifsc_code, v_in.vendor_account_number, v_in.vendor_confirm_account_number, now()
    ) returning id into v_id;
  else
    -- A second save of the same vendor waits here for the first.
    perform 1 from public.vendors v where v.id = p_id for update;
    if not found then
      raise exception 'This vendor was removed, so it could not be saved.' using errcode = 'PT404';
    end if;
    if p_addresses is not null then
      delete from public.vendor_addresses a
      where a.vendor_id = v_id
        and not exists (
          select 1 from jsonb_array_elements(p_addresses) as e (item)
          where e.item ->> 'id' = a.id::text);
    end if;
    if p_dispatch is not null then
      delete from public.vendor_dispatch_addresses a
      where a.vendor_id = v_id
        and not exists (
          select 1 from jsonb_array_elements(p_dispatch) as e (item)
          where e.item ->> 'id' = a.id::text);
      -- Cleared first, so moving "in use" from one address to another never has two.
      update public.vendor_dispatch_addresses set is_default = false where vendor_id = v_id and is_default;
    end if;
    if p_bills is not null then
      delete from public.vendor_opening_bills where vendor_id = v_id;
    end if;
  end if;

  insert into public.vendor_opening_bills (vendor_id, bill_number, bill_date, due_date, bill_type, total_amount, paid_amount)
  select v_id, btrim(b.bill_number), b.bill_date, b.due_date, coalesce(b.bill_type, 'purchase'), b.total_amount, coalesce(b.paid_amount, 0)
  from jsonb_array_elements(p_bills) with ordinality as e (item, position)
  cross join lateral jsonb_populate_record(null::public.vendor_opening_bills, e.item) as b
  order by e.position;

  if p_id is not null then
    -- After the bills, which decide the balance (vendors_stay_in_step).
    update public.vendors set
      company_name = v_in.company_name, alias = v_in.alias, vendor_type = v_in.vendor_type,
      contact_person = v_in.contact_person, country_code = v_in.country_code,
      country_dialcode = v_in.country_dialcode, contact = v_in.contact,
      alternate_dialcode = v_in.alternate_dialcode, alternate_contact = v_in.alternate_contact,
      email = v_in.email, status = coalesce(v_in.status, 1),
      media_id = v_in.media_id, sub_media_id = v_in.sub_media_id,
      gstin = v_in.gstin, gstin_date = v_in.gstin_date, registration = v_in.registration,
      pan_number = v_in.pan_number, entity_type = v_in.entity_type, cin = v_in.cin,
      tds_percentage = v_in.tds_percentage, tds_section = v_in.tds_section,
      payment_term_value = v_in.payment_term_value, payment_term_months = v_in.payment_term_months,
      payment_term_type = v_in.payment_term_type, payment_term_invoice_date = v_in.payment_term_invoice_date,
      late_interest_rate = v_in.late_interest_rate,
      opening_balance = v_in.opening_balance, opening_balance_type = v_in.opening_balance_type,
      dispatch_same_as_billing = coalesce(v_in.dispatch_same_as_billing, true),
      vendor_bank_name = v_in.vendor_bank_name, vendor_ifsc_code = v_in.vendor_ifsc_code,
      vendor_account_number = v_in.vendor_account_number,
      vendor_confirm_account_number = v_in.vendor_confirm_account_number,
      updated_at = now()
    where id = v_id;
  end if;

  for v_address in
    select a.*
    from jsonb_array_elements(p_addresses) with ordinality as e (item, position)
    cross join lateral jsonb_populate_record(null::public.vendor_addresses, e.item) as a
    order by e.position
  loop
    if v_address.id is null then
      insert into public.vendor_addresses (
        vendor_id, address_name, gstin, address, address_line2, city, state, zipcode, country, country_code, is_default
      ) values (
        v_id, v_address.address_name, v_address.gstin, coalesce(v_address.address, ''), v_address.address_line2,
        v_address.city, coalesce(v_address.state, ''), v_address.zipcode, v_address.country, v_address.country_code,
        coalesce(v_address.is_default, false)
      );
    else
      update public.vendor_addresses set
        address_name = v_address.address_name, gstin = v_address.gstin,
        address = coalesce(v_address.address, ''), address_line2 = v_address.address_line2,
        city = v_address.city, state = coalesce(v_address.state, ''), zipcode = v_address.zipcode,
        country = v_address.country, country_code = v_address.country_code,
        is_default = coalesce(v_address.is_default, false), updated_at = now()
      where id = v_address.id and vendor_id = v_id;
      if not found then
        raise exception 'An address was removed by someone else. Close this form and open the vendor again.'
          using errcode = 'PT409';
      end if;
    end if;
  end loop;

  for v_dispatch in
    select a.*
    from jsonb_array_elements(p_dispatch) with ordinality as e (item, position)
    cross join lateral jsonb_populate_record(null::public.vendor_dispatch_addresses, e.item) as a
    order by e.position
  loop
    if v_dispatch.id is null then
      insert into public.vendor_dispatch_addresses (
        vendor_id, address_name, party_name, gstin, address_line1, address_line2, city, state,
        pincode, country, contact_person, country_dialcode, contact, email, is_default
      ) values (
        v_id, v_dispatch.address_name, v_dispatch.party_name, v_dispatch.gstin,
        v_dispatch.address_line1, v_dispatch.address_line2, v_dispatch.city, v_dispatch.state,
        v_dispatch.pincode, coalesce(v_dispatch.country, 'India'), v_dispatch.contact_person,
        v_dispatch.country_dialcode, v_dispatch.contact, v_dispatch.email, coalesce(v_dispatch.is_default, false)
      );
    else
      update public.vendor_dispatch_addresses set
        address_name = v_dispatch.address_name, party_name = v_dispatch.party_name, gstin = v_dispatch.gstin,
        address_line1 = v_dispatch.address_line1, address_line2 = v_dispatch.address_line2,
        city = v_dispatch.city, state = v_dispatch.state, pincode = v_dispatch.pincode,
        country = coalesce(v_dispatch.country, 'India'), contact_person = v_dispatch.contact_person,
        country_dialcode = v_dispatch.country_dialcode, contact = v_dispatch.contact, email = v_dispatch.email,
        is_default = coalesce(v_dispatch.is_default, false), updated_at = now()
      where id = v_dispatch.id and vendor_id = v_id;
      if not found then
        raise exception 'An address was removed by someone else. Close this form and open the vendor again.'
          using errcode = 'PT409';
      end if;
    end if;
  end loop;

  if not coalesce(v_in.dispatch_same_as_billing, true)
     and not exists (select 1 from public.vendor_dispatch_addresses where vendor_id = v_id and is_default) then
    raise exception 'Choose the dispatch address to use.' using errcode = 'PT400';
  end if;

  return (
    select to_jsonb(v) || jsonb_build_object(
      'vendor_addresses', coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from public.vendor_addresses a where a.vendor_id = v.id), '[]'::jsonb),
      'vendor_dispatch_addresses', coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from public.vendor_dispatch_addresses a where a.vendor_id = v.id), '[]'::jsonb),
      'vendor_opening_bills', coalesce((select jsonb_agg(to_jsonb(b) order by b.id) from public.vendor_opening_bills b where b.vendor_id = v.id), '[]'::jsonb),
      'vendor_documents', coalesce((select jsonb_agg(to_jsonb(d) order by d.id) from public.vendor_documents d where d.vendor_id = v.id), '[]'::jsonb))
    from public.vendors v
    where v.id = v_id
  );
end
$$;
revoke all on function public.save_vendor(bigint, jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.save_vendor(bigint, jsonb, jsonb, jsonb, jsonb) to authenticated;

-- As delete_clients(): deletes the vendors it may and says which it kept, and why.
-- `files` are the stored documents the deleted vendors leave behind, the one from
-- the public form included, for the dashboard to remove from Storage.
create or replace function public.delete_vendors(p_ids bigint[])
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
  if not public.has_permission('vendors.delete') then
    raise exception 'You do not have permission to delete vendors.' using errcode = 'PT403';
  end if;
  if coalesce(cardinality(p_ids), 0) not between 1 and 100 then
    raise exception 'Choose between 1 and 100 vendors to delete.' using errcode = 'PT400';
  end if;

  for v_id in select distinct x from unnest(p_ids) as x where x is not null order by x loop
    select v.company_name into v_name from public.vendors v where v.id = v_id;
    -- Already gone: what was asked for is true.
    continue when not found;
    select coalesce(jsonb_agg(f.path), '[]'::jsonb) into v_files
    from (
      select d.file_path as path from public.vendor_documents d where d.vendor_id = v_id
      union
      select v.vendor_document_file_path from public.vendors v where v.id = v_id and v.vendor_document_file_path is not null
    ) as f;
    begin
      delete from public.vendors where id = v_id;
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
revoke all on function public.delete_vendors(bigint[]) from public, anon;
grant execute on function public.delete_vendors(bigint[]) to authenticated;

notify pgrst, 'reload schema';
