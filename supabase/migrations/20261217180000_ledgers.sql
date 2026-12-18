-- Groups, ledgers and the entries on them, as in HisabKitab
-- (docs/decisions/0015-ledgers-and-groups.md).
--
--   1. Permissions for ledgers, journals, changing payments and locking the books.
--   2. ledger_groups: HisabKitab's built-in groups, and the organization's own
--      groups below them.
--   3. ledgers: every client, vendor, bank, tax, income and expense account.
--   4. Every client and vendor gets a ledger, and keeps it in step.
--   5. books_lock: no entry dated on or before this day can be added or changed.
--   6. vouchers and voucher_lines: receipts, payments and journals, in double entry.
--      voucher_history: what a changed or deleted voucher said before.
--   7. save_voucher(), delete_vouchers(), set_books_lock(), ledger_balances().
--
-- A client's or vendor's details stay in clients and vendors, where the dashboard,
-- Android, the Email Hub and the public form read and write them. Its ledger takes
-- the name, status and opening balance from there on every write, so there is no
-- second copy to drift away. Only its group is the ledger's own.
--
-- Balances are signed: more than zero is debit (they owe us, or we have it), less
-- than zero is credit. A closing balance is always worked out, never stored.
--
-- ORDER: after 20261217120000_client_details.sql and 20261217150000_vendor_details.sql,
-- before the dashboard that uses it. Additive: nothing that works today changes,
-- except that a client or vendor with entries cannot be deleted.
--
-- ROLLBACK: revert the dashboard, then drop the triggers clients_have_a_ledger on
-- clients and vendors_have_a_ledger on vendors. The tables can stay unused.

-- ── 1. Permissions ──────────────────────────────────────────────────────────

insert into public.permissions (key, module, action, label, description, allowed_scopes, developer_only, min_developer_level, sort_order) values
  ('ledgers.view',     'Ledgers',  'view',    'View ledgers',            'Banks, taxes, income, expenses and other accounts. Clients and vendors have their own permissions.', array['all'], false, null, 125),
  ('ledgers.create',   'Ledgers',  'create',  'Add ledgers and groups',  null, array['all'], false, null, 126),
  ('ledgers.edit',     'Ledgers',  'edit',    'Edit ledgers and groups', null, array['all'], false, null, 127),
  ('ledgers.delete',   'Ledgers',  'delete',  'Delete ledgers and groups', null, array['all'], false, null, 128),
  ('ledgers.balances', 'Ledgers',  'view',    'See closing balances',    'For every ledger this person may open, clients and vendors included.', array['all'], false, null, 129),
  ('payments.edit',    'Payments', 'edit',    'Edit receipts and payments',   null, array['all'], false, null, 162),
  ('payments.delete',  'Payments', 'delete',  'Delete receipts and payments', null, array['all'], false, null, 163),
  ('journals.view',    'Journals', 'view',    'View journals',           null, array['all'], false, null, 164),
  ('journals.create',  'Journals', 'create',  'Add journals',            null, array['all'], false, null, 165),
  ('journals.edit',    'Journals', 'edit',    'Edit journals',           null, array['all'], false, null, 166),
  ('journals.delete',  'Journals', 'delete',  'Delete journals',         null, array['all'], false, null, 167),
  ('books.lock',       'Journals', 'approve', 'Lock entries up to a date', 'Nobody can add or change an entry on or before that date.', array['all'], false, null, 168)
on conflict (key) do update set
  module = excluded.module, action = excluded.action, label = excluded.label,
  description = excluded.description, allowed_scopes = excluded.allowed_scopes,
  developer_only = excluded.developer_only, min_developer_level = excluded.min_developer_level,
  sort_order = excluded.sort_order;

insert into public.template_permissions (template_id, permission_key, scope)
select t.id, p.key, 'all'
from public.permission_templates t
join public.permissions p on p.key in (
  'ledgers.view', 'ledgers.create', 'ledgers.edit', 'ledgers.delete', 'ledgers.balances', 'payments.edit', 'payments.delete',
  'journals.view', 'journals.create', 'journals.edit', 'journals.delete', 'books.lock')
where t.key = 'administrator'
   or (t.key = 'management' and p.action = 'view')
   or (t.key = 'finance' and p.action in ('view', 'create', 'edit'))
on conflict do nothing;

-- ── 2. Groups ───────────────────────────────────────────────────────────────

create table if not exists public.ledger_groups (
  id         bigint      generated always as identity primary key,
  name       text        not null check (char_length(btrim(name)) between 1 and 100),
  parent_id  bigint      references public.ledger_groups (id) on delete restrict,
  -- Only built-in groups have a code. Programs use it, people see the name.
  code       text        unique,
  -- The code of the group at the top of this branch, and what kind of account that
  -- is. Both come from the parent; a person cannot set them.
  root_code  text        not null,
  nature     text        not null check (nature in ('asset', 'liability', 'income', 'expense')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ledger_groups_own_have_a_parent check (code is not null or parent_id is not null)
);
create index if not exists ledger_groups_parent_idx on public.ledger_groups (parent_id);

create table if not exists public.ledgers (
  id              bigint        generated always as identity primary key,
  group_id        bigint        not null references public.ledger_groups (id) on delete restrict,
  -- Set for a client or a vendor, whose details are in that table.
  client_id       bigint        unique references public.clients (id) on delete cascade,
  vendor_id       bigint        unique references public.vendors (id) on delete cascade,
  name            text          not null,
  active          boolean       not null default true,
  opening_balance numeric(14,2) not null default 0,
  -- For a bank account.
  account_holder  text          check (char_length(account_holder) <= 150),
  account_number  text          check (account_number ~ '^[0-9A-Za-z]{4,34}$'),
  account_type    text          check (char_length(account_type) <= 40),
  ifsc            text          check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  bank_name       text          check (char_length(bank_name) <= 100),
  bank_branch     text          check (char_length(bank_branch) <= 100),
  upi_id          text          check (upi_id ~ '^[^\s@]{2,}@[^\s@]{2,}$' and char_length(upi_id) <= 100),
  swift_code      text          check (swift_code ~ '^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$'),
  created_at      timestamptz   not null default now(),
  updated_at      timestamptz   not null default now(),
  constraint ledgers_one_party check (num_nonnulls(client_id, vendor_id) <= 1),
  -- A client or vendor may have a longer name from before there was a limit.
  constraint ledgers_name_length check (num_nonnulls(client_id, vendor_id) = 1 or char_length(name) between 1 and 100),
  -- Also refuses NaN, which numeric accepts and sorts above everything.
  constraint ledgers_opening_balance_range check (opening_balance > -1e12 and opening_balance < 1e12)
);
create index if not exists ledgers_group_idx on public.ledgers (group_id);

-- ── 6a. Vouchers: the tables, which the rules below look at ─────────────────

create table if not exists public.vouchers (
  id               bigint      generated always as identity primary key,
  kind             text        not null check (kind in ('receipt', 'payment', 'journal')),
  number           text        not null check (number = btrim(number) and char_length(number) between 1 and 40),
  voucher_date     date        not null check (voucher_date between '2000-01-01' and '2100-12-31'),
  -- The year the financial year starts in: April 2026 to March 2027 is 2026.
  financial_year   integer     generated always as (extract(year from (voucher_date - interval '3 months'))::integer) stored,
  payment_mode     text        check (char_length(payment_mode) <= 30),
  reference_number text        check (char_length(reference_number) <= 60),
  narration        text        check (char_length(narration) <= 1000),
  -- One per opened form: sending the same form twice saves one voucher.
  request_id       uuid        unique,
  created_by       uuid        references auth.users (id) on delete set null,
  updated_by       uuid        references auth.users (id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint vouchers_number_once unique (kind, financial_year, number)
);
create index if not exists vouchers_list_idx on public.vouchers (kind, voucher_date desc, id desc);

create table if not exists public.voucher_lines (
  id         bigint        generated always as identity primary key,
  voucher_id bigint        not null references public.vouchers (id) on delete cascade,
  position   integer       not null,
  ledger_id  bigint        not null references public.ledgers (id) on delete restrict,
  debit      numeric(14,2) not null default 0 check (debit >= 0 and debit < 1e12),
  credit     numeric(14,2) not null default 0 check (credit >= 0 and credit < 1e12),
  constraint voucher_lines_one_side check ((debit > 0) <> (credit > 0)),
  unique (voucher_id, position)
);
create index if not exists voucher_lines_ledger_idx on public.voucher_lines (ledger_id);

create table if not exists public.voucher_history (
  id         bigint      generated always as identity primary key,
  -- No foreign key: the history of a deleted voucher stays.
  voucher_id bigint      not null,
  kind       text        not null,
  action     text        not null check (action in ('changed', 'deleted')),
  before     jsonb       not null,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists voucher_history_voucher_idx on public.voucher_history (voucher_id);

-- ── 2b. Rules for groups ────────────────────────────────────────────────────

create or replace function public.ledger_groups_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_parent public.ledger_groups;
  v_above bigint;
begin
  if tg_op = 'UPDATE' and old.code is not null then
    raise exception 'The group "%" is built in, so it cannot be changed.', old.name using errcode = 'PT403';
  end if;
  new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
  if new.name = '' then
    raise exception 'Enter the group name.' using errcode = 'PT400';
  end if;

  -- One change to the groups at a time: two moves at once could make a circle.
  perform pg_advisory_xact_lock(hashtextextended('ledger_groups', 0));
  if exists (
    select 1 from public.ledger_groups g
    where g.id is distinct from new.id and public.party_name_key(g.name) = public.party_name_key(new.name)
  ) then
    raise exception 'A group with this name already exists.' using errcode = 'PT409';
  end if;

  if new.code is null then
    select * into v_parent from public.ledger_groups g where g.id = new.parent_id;
    if not found then
      raise exception 'Choose the parent group.' using errcode = 'PT400';
    end if;
    if tg_op = 'UPDATE' then
      v_above := new.parent_id;
      while v_above is not null loop
        if v_above = new.id then
          raise exception 'A group cannot be placed inside itself.' using errcode = 'PT400';
        end if;
        select g.parent_id into v_above from public.ledger_groups g where g.id = v_above;
      end loop;
      if v_parent.root_code <> old.root_code and (
        exists (select 1 from public.ledger_groups g where g.parent_id = new.id)
        or exists (select 1 from public.ledgers l where l.group_id = new.id)
      ) then
        raise exception 'This group is in use, so it can only move within "%".',
          (select g.name from public.ledger_groups g where g.code = old.root_code) using errcode = 'PT409';
      end if;
    end if;
    new.root_code := v_parent.root_code;
    new.nature := v_parent.nature;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.ledger_groups_check() from public, anon, authenticated;

drop trigger if exists ledger_groups_check on public.ledger_groups;
create trigger ledger_groups_check
  before insert or update on public.ledger_groups
  for each row execute function public.ledger_groups_check();

create or replace function public.ledger_groups_in_use_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.code is not null then
    raise exception 'The group "%" is built in, so it cannot be deleted.', old.name using errcode = 'PT403';
  end if;
  if exists (select 1 from public.ledgers l where l.group_id = old.id)
     or exists (select 1 from public.ledger_groups g where g.parent_id = old.id) then
    raise exception 'The group "%" has ledgers or groups in it, so it cannot be deleted.', old.name using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.ledger_groups_in_use_stay() from public, anon, authenticated;

drop trigger if exists ledger_groups_in_use_stay on public.ledger_groups;
create trigger ledger_groups_in_use_stay
  before delete on public.ledger_groups
  for each row execute function public.ledger_groups_in_use_stay();

-- HisabKitab's own groups, under the names people know from there.
insert into public.ledger_groups (name, code, root_code, nature)
select v.name, v.code, v.code, v.nature
from (values
  ('Bank', 'bank', 'asset'),
  ('Capital', 'capital', 'liability'),
  ('Cash', 'cash', 'asset'),
  ('Current Investment', 'current_investment', 'asset'),
  ('Customers', 'customers', 'asset'),
  ('Expense', 'expense', 'expense'),
  ('Fixed Asset', 'fixed_asset', 'asset'),
  ('Income', 'income', 'income'),
  ('Intangible Asset', 'intangible_asset', 'asset'),
  ('Long term Loan and Advances (Asset)', 'long_term_loans_given', 'asset'),
  ('Long term provision', 'long_term_provision', 'liability'),
  ('Misc Assets', 'misc_assets', 'asset'),
  ('Non-current Investment', 'non_current_investment', 'asset'),
  ('Other Current Assets', 'other_current_assets', 'asset'),
  ('Other Current Liabilities', 'other_current_liabilities', 'liability'),
  ('Other Long term Liabilities', 'other_long_term_liabilities', 'liability'),
  ('Other non-current assets', 'other_non_current_assets', 'asset'),
  ('Profit & Loss A/c', 'profit_and_loss', 'liability'),
  ('Reserve and Surplus', 'reserve_and_surplus', 'liability'),
  ('Secured Loan', 'secured_loan', 'liability'),
  ('Short term borrowings', 'short_term_borrowings', 'liability'),
  ('Short term Loan and Advances (Asset)', 'short_term_loans_given', 'asset'),
  ('Short term provisions', 'short_term_provisions', 'liability'),
  ('Stock in hand', 'stock_in_hand', 'asset'),
  ('Supplier', 'supplier', 'liability'),
  ('Taxes - GST', 'taxes_gst', 'liability'),
  ('Taxes - TCS', 'taxes_tcs', 'liability'),
  ('Taxes - TDS', 'taxes_tds', 'liability'),
  ('Unsecured Loan', 'unsecured_loan', 'liability')
) as v (name, code, nature)
where not exists (select 1 from public.ledger_groups g where g.code = v.code);

insert into public.ledger_groups (name, code, parent_id, root_code, nature)
select v.name, v.code, p.id, p.root_code, p.nature
from (values
  ('TCS Receivable', 'tcs_receivable'),
  ('TDS Receivable', 'tds_receivable')
) as v (name, code)
join public.ledger_groups p on p.code = 'other_current_assets'
where not exists (select 1 from public.ledger_groups g where g.code = v.code);

-- ── 3. Rules for ledgers ────────────────────────────────────────────────────

-- For a client or a vendor everything but the group is read from that table here,
-- whoever writes the ledger: that is what keeps the two in step.
create or replace function public.ledgers_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_root text;
  v_old_root text;
  v_key text;
begin
  if tg_op = 'UPDATE' and (new.client_id is distinct from old.client_id or new.vendor_id is distinct from old.vendor_id) then
    raise exception 'A ledger cannot be moved to another client or vendor.' using errcode = 'PT400';
  end if;

  if new.client_id is not null then
    select coalesce(nullif(btrim(c.company_name), ''), 'Unnamed client ' || c.id), coalesce(c.status = 1, false),
           coalesce(case when c.opening_balance_type = 'credit' then -c.opening_balance else c.opening_balance end, 0)
    into strict new.name, new.active, new.opening_balance
    from public.clients c where c.id = new.client_id;
  elsif new.vendor_id is not null then
    -- A vendor's balance without a type is what we owe it: see the column.
    select coalesce(nullif(btrim(v.company_name), ''), 'Unnamed vendor ' || v.id), coalesce(v.status = 1, false),
           coalesce(case when v.opening_balance_type = 'debit' then v.opening_balance else -v.opening_balance end, 0)
    into strict new.name, new.active, new.opening_balance
    from public.vendors v where v.id = new.vendor_id;
  end if;

  if new.group_id is null and num_nonnulls(new.client_id, new.vendor_id) = 1 then
    select g.id into strict new.group_id from public.ledger_groups g
    where g.code = case when new.client_id is not null then 'customers' else 'supplier' end;
  end if;
  -- Held until the end, so the group cannot move or go meanwhile.
  select g.root_code into v_root from public.ledger_groups g where g.id = new.group_id for share;
  if not found then
    raise exception 'Choose the group.' using errcode = 'PT400';
  end if;
  if (new.client_id is not null) <> (v_root = 'customers') or (new.vendor_id is not null) <> (v_root = 'supplier') then
    raise exception '%', case
      when new.client_id is not null then 'A client stays in Customers or a group below it.'
      when new.vendor_id is not null then 'A vendor stays in Supplier or a group below it.'
      when v_root = 'customers' then 'Add a client to have a ledger in this group.'
      else 'Add a vendor to have a ledger in this group.' end using errcode = 'PT400';
  end if;

  if num_nonnulls(new.client_id, new.vendor_id) = 0 then
    new.name := btrim(regexp_replace(coalesce(new.name, ''), '\s+', ' ', 'g'));
    if new.name = '' then
      raise exception 'Enter the ledger name.' using errcode = 'PT400';
    end if;
    v_key := public.party_name_key(new.name);
    if tg_op = 'INSERT' or v_key <> public.party_name_key(old.name) then
      perform pg_advisory_xact_lock(hashtextextended('ledgers.name:' || v_key, 0));
      if exists (
        select 1 from public.ledgers l
        where l.id is distinct from new.id and l.client_id is null and l.vendor_id is null and public.party_name_key(l.name) = v_key
      ) then
        raise exception 'A ledger with this name already exists.' using errcode = 'PT409';
      end if;
    end if;
    if tg_op = 'UPDATE' and new.group_id <> old.group_id then
      select g.root_code into v_old_root from public.ledger_groups g where g.id = old.group_id;
      if v_old_root <> v_root and exists (select 1 from public.voucher_lines x where x.ledger_id = new.id) then
        raise exception 'This ledger has entries, so it can only move within its main group.' using errcode = 'PT409';
      end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;
revoke all on function public.ledgers_check() from public, anon, authenticated;

drop trigger if exists ledgers_check on public.ledgers;
create trigger ledgers_check
  before insert or update on public.ledgers
  for each row execute function public.ledgers_check();

-- Also runs when the client or vendor is deleted, and stops that.
create or replace function public.ledgers_with_entries_stay()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.voucher_lines x where x.ledger_id = old.id) then
    raise exception '% has entries in the books, so it cannot be deleted.%',
      case when old.client_id is not null then 'This client' when old.vendor_id is not null then 'This vendor' else 'This ledger' end,
      case when old.active then ' Make it inactive instead.' else '' end
      using errcode = 'PT409';
  end if;
  return old;
end
$$;
revoke all on function public.ledgers_with_entries_stay() from public, anon, authenticated;

drop trigger if exists ledgers_with_entries_stay on public.ledgers;
create trigger ledgers_with_entries_stay
  before delete on public.ledgers
  for each row execute function public.ledgers_with_entries_stay();

-- ── 4. Every client and vendor has a ledger ─────────────────────────────────

create or replace function public.party_has_a_ledger()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The values are filled in by ledgers_check().
  if tg_table_name = 'clients' then
    insert into public.ledgers (client_id) values (new.id)
    on conflict (client_id) do update set updated_at = now();
  else
    insert into public.ledgers (vendor_id) values (new.id)
    on conflict (vendor_id) do update set updated_at = now();
  end if;
  return null;
end
$$;
revoke all on function public.party_has_a_ledger() from public, anon, authenticated;

drop trigger if exists clients_have_a_ledger on public.clients;
create trigger clients_have_a_ledger
  after insert or update of company_name, status, opening_balance, opening_balance_type on public.clients
  for each row execute function public.party_has_a_ledger();

drop trigger if exists vendors_have_a_ledger on public.vendors;
create trigger vendors_have_a_ledger
  after insert or update of company_name, status, opening_balance, opening_balance_type on public.vendors
  for each row execute function public.party_has_a_ledger();

insert into public.ledgers (client_id) select c.id from public.clients c order by c.id on conflict (client_id) do nothing;
insert into public.ledgers (vendor_id) select v.id from public.vendors v order by v.id on conflict (vendor_id) do nothing;

-- ── 5. The lock on the books ────────────────────────────────────────────────

create table if not exists public.books_lock (
  id           boolean     primary key default true check (id),
  locked_until date,
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);
insert into public.books_lock (id) values (true) on conflict (id) do nothing;

-- ── Who may do what ─────────────────────────────────────────────────────────

do $$
declare
  t text;
begin
  foreach t in array array['ledger_groups', 'ledgers', 'books_lock', 'vouchers', 'voucher_lines', 'voucher_history'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format('drop policy if exists "staff members only" on public.%I', t);
    execute format(
      'create policy "staff members only" on public.%I as restrictive for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
    -- Restrictive rules only narrow; this is the one they narrow.
    execute format('drop policy if exists "staff use the books" on public.%I', t);
    execute format(
      'create policy "staff use the books" on public.%I for all to authenticated '
      'using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end
$$;

-- Only these columns: code, root_code and nature are never a person's to set, nor
-- is whose ledger it is. Vouchers are written by the functions below only.
grant insert (name, parent_id), update (name, parent_id), delete on public.ledger_groups to authenticated;
grant insert (group_id, name, active, opening_balance, account_holder, account_number, account_type, ifsc, bank_name, bank_branch, upi_id, swift_code),
      update (group_id, name, active, opening_balance, account_holder, account_number, account_type, ifsc, bank_name, bank_branch, upi_id, swift_code),
      delete on public.ledgers to authenticated;

-- Every staff member may read the groups: they are the headings of the lists.
select public.apply_crud_policies('ledger_groups',
  'true',
  '(select public.has_permission(''ledgers.create''))',
  '(select public.has_permission(''ledgers.edit''))',
  '(select public.has_permission(''ledgers.delete''))');

-- A client's ledger is seen and changed by whoever may do that to the client. It is
-- added and deleted with the client only.
select public.apply_crud_policies('ledgers',
  $p$(case when client_id is not null then (select public.has_permission('clients.view'))
           when vendor_id is not null then (select public.has_permission('vendors.view'))
           else (select public.has_permission('ledgers.view')) end)$p$,
  $p$(client_id is null and vendor_id is null and (select public.has_permission('ledgers.create')))$p$,
  $p$(case when client_id is not null then (select public.has_permission('clients.edit'))
           when vendor_id is not null then (select public.has_permission('vendors.edit'))
           else (select public.has_permission('ledgers.edit')) end)$p$,
  $p$(client_id is null and vendor_id is null and (select public.has_permission('ledgers.delete')))$p$);

select public.apply_crud_policies('books_lock', 'true', 'false', 'false', 'false');
select public.apply_crud_policies(t,
  $p$(case when kind = 'journal' then (select public.has_permission('journals.view'))
           else (select public.has_permission('payments.view')) end)$p$,
  'false', 'false', 'false')
from unnest(array['vouchers', 'voucher_history']) as t;
-- A line is seen with its voucher, whose own rules apply here too.
select public.apply_crud_policies('voucher_lines',
  'exists (select 1 from public.vouchers v where v.id = voucher_lines.voucher_id)',
  'false', 'false', 'false');

-- ── 7. Functions ────────────────────────────────────────────────────────────

-- The permission that an action on this kind of voucher needs.
create or replace function public.voucher_require(p_kind text, p_action text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  if not public.has_permission(case
      when p_kind = 'journal' then 'journals.' || p_action
      when p_action = 'create' then 'payments.record'
      else 'payments.' || p_action end) then
    raise exception 'You do not have permission to % %.',
      case p_action when 'create' then 'add' else p_action end,
      case p_kind when 'journal' then 'journals' when 'receipt' then 'receipts' else 'payments' end
      using errcode = 'PT403';
  end if;
end
$$;
revoke all on function public.voucher_require(text, text) from public, anon, authenticated;

create or replace function public.voucher_date_is_open(p_date date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_until date;
begin
  -- Held until the end: the books cannot be locked halfway through a save.
  select b.locked_until into v_until from public.books_lock b for share;
  if p_date <= v_until then
    raise exception 'Entries are locked up to %.', to_char(v_until, 'FMDD Mon YYYY') using errcode = 'PT409';
  end if;
end
$$;
revoke all on function public.voucher_date_is_open(date) from public, anon, authenticated;

create or replace function public.voucher_json(p_id bigint)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select to_jsonb(v) || jsonb_build_object('lines', coalesce((
    select jsonb_agg(jsonb_build_object('ledger_id', x.ledger_id, 'name', l.name, 'debit', x.debit, 'credit', x.credit) order by x.position)
    from public.voucher_lines x join public.ledgers l on l.id = x.ledger_id
    where x.voucher_id = v.id), '[]'::jsonb))
  from public.vouchers v where v.id = p_id
$$;
revoke all on function public.voucher_json(bigint) from public, anon, authenticated;

-- Adds a voucher (p_id null) or replaces one, with all its lines or not at all.
-- p_voucher: kind, number, voucher_date, payment_mode, reference_number, narration,
-- request_id. A blank number takes the next one of that kind in the financial year.
-- p_lines: ledger_id, and debit or credit. The two sides must be equal. A receipt has
-- one debit, a bank or cash ledger; a payment has one credit, a bank or cash ledger.
create or replace function public.save_voucher(p_id bigint, p_voucher jsonb, p_lines jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_in public.vouchers;
  v_old public.vouchers;
  v_had bigint[] := '{}';
  v_id bigint;
  v_count integer;
  v_debit numeric;
  v_credit numeric;
  v_debits integer;
  v_credits integer;
  v_bad boolean;
  v_name text;
begin
  if jsonb_typeof(p_voucher) is distinct from 'object' or jsonb_typeof(p_lines) is distinct from 'array' then
    raise exception 'The entry could not be read.' using errcode = 'PT400';
  end if;
  v_in := jsonb_populate_record(null::public.vouchers, p_voucher);
  v_in.number := nullif(btrim(v_in.number), '');
  if v_in.kind is null or v_in.kind not in ('receipt', 'payment', 'journal') then
    raise exception 'The entry could not be read.' using errcode = 'PT400';
  end if;
  perform public.voucher_require(v_in.kind, case when p_id is null then 'create' else 'edit' end);

  if p_id is null and v_in.request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('vouchers.request_id:' || v_in.request_id, 0));
    select * into v_old from public.vouchers v where v.request_id = v_in.request_id;
    if found then
      if v_old.created_by is distinct from auth.uid() or v_old.kind <> v_in.kind then
        raise exception 'The entry could not be read.' using errcode = 'PT400';
      end if;
      return public.voucher_json(v_old.id);
    end if;
  end if;

  if v_in.voucher_date is null then
    raise exception 'Enter the date.' using errcode = 'PT400';
  end if;
  perform public.voucher_date_is_open(v_in.voucher_date);

  if p_id is not null then
    select * into v_old from public.vouchers v where v.id = p_id for update;
    if not found then
      raise exception 'This entry was removed, so it could not be saved.' using errcode = 'PT404';
    end if;
    if v_old.kind <> v_in.kind then
      raise exception 'The entry could not be read.' using errcode = 'PT400';
    end if;
    perform public.voucher_date_is_open(v_old.voucher_date);
    select array_agg(x.ledger_id) into v_had from public.voucher_lines x where x.voucher_id = p_id;
  end if;

  if jsonb_array_length(p_lines) not between 2 and 200 then
    raise exception 'An entry needs between 2 and 200 lines.' using errcode = 'PT400';
  end if;

  -- Read once as plain numbers, before anything rounds them.
  with line as (
    select x.ledger_id, coalesce(x.debit, 0) as debit, coalesce(x.credit, 0) as credit
    from jsonb_to_recordset(p_lines) as x (ledger_id bigint, debit numeric, credit numeric)
  )
  select count(*), sum(debit), sum(credit), count(*) filter (where debit > 0), count(*) filter (where credit > 0),
    bool_or(ledger_id is null or debit < 0 or credit < 0 or debit >= 1e12 or credit >= 1e12
      or (debit > 0) = (credit > 0) or debit <> round(debit, 2) or credit <> round(credit, 2))
  into v_count, v_debit, v_credit, v_debits, v_credits, v_bad
  from line;
  if v_bad then
    raise exception 'Every line needs a ledger and one amount, with at most two decimals.' using errcode = 'PT400';
  end if;
  if v_debit <> v_credit then
    raise exception 'Debit and credit must be equal.' using errcode = 'PT400';
  end if;
  -- A receipt may also debit what is adjusted on the invoices it settles, such as TDS
  -- (ADR 0017); its bank or cash ledger is checked below.
  if v_in.kind = 'payment' and v_credits <> 1 then
    raise exception 'Choose one bank or cash ledger.' using errcode = 'PT400';
  end if;

  -- Held until the end, so none of them is moved or deleted meanwhile.
  perform 1 from public.ledgers l
  where l.id in (select (e.item ->> 'ledger_id')::bigint from jsonb_array_elements(p_lines) as e (item))
  order by l.id for share;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (ledger_id bigint)
    where not exists (select 1 from public.ledgers l where l.id = x.ledger_id)
  ) then
    raise exception 'A ledger was removed by someone else. Choose it again.' using errcode = 'PT409';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x (ledger_id bigint, debit numeric)
    group by x.ledger_id having bool_or(coalesce(x.debit, 0) > 0) and bool_or(coalesce(x.debit, 0) = 0)
  ) then
    raise exception 'A ledger cannot be on both sides of one entry.' using errcode = 'PT400';
  end if;
  select l.name into v_name
  from jsonb_to_recordset(p_lines) as x (ledger_id bigint)
  join public.ledgers l on l.id = x.ledger_id
  where not l.active and l.id <> all (coalesce(v_had, '{}')) limit 1;
  if found then
    raise exception '"%" is inactive, so it cannot be used.', v_name using errcode = 'PT409';
  end if;
  if v_in.kind <> 'journal' and (
    select count(*) from jsonb_to_recordset(p_lines) as x (ledger_id bigint, debit numeric, credit numeric)
    join public.ledgers l on l.id = x.ledger_id
    join public.ledger_groups g on g.id = l.group_id
    where g.root_code in ('bank', 'cash')
      and case when v_in.kind = 'receipt' then x.debit > 0 else x.credit > 0 end
  ) <> 1 then
    raise exception 'Choose one bank or cash ledger.' using errcode = 'PT400';
  end if;

  -- One number at a time for each kind and financial year.
  v_in.financial_year := extract(year from (v_in.voucher_date - interval '3 months'))::integer;
  perform pg_advisory_xact_lock(hashtextextended('vouchers.number:' || v_in.kind || ':' || v_in.financial_year, 0));
  if v_in.number is null then
    select (coalesce(max(v.number::bigint), 0) + 1)::text into v_in.number
    from public.vouchers v
    where v.kind = v_in.kind and v.financial_year = v_in.financial_year and v.number ~ '^[0-9]{1,15}$' and v.id is distinct from p_id;
  elsif exists (
    select 1 from public.vouchers v
    where v.kind = v_in.kind and v.financial_year = v_in.financial_year and v.number = v_in.number and v.id is distinct from p_id
  ) then
    raise exception 'The number % is already used in this financial year.', v_in.number using errcode = 'PT409';
  end if;

  if p_id is null then
    insert into public.vouchers (kind, number, voucher_date, payment_mode, reference_number, narration, request_id, created_by, updated_by)
    values (v_in.kind, v_in.number, v_in.voucher_date, nullif(btrim(v_in.payment_mode), ''), nullif(btrim(v_in.reference_number), ''),
      nullif(btrim(v_in.narration), ''), v_in.request_id, auth.uid(), auth.uid())
    returning id into v_id;
  else
    v_id := p_id;
    insert into public.voucher_history (voucher_id, kind, action, before, changed_by)
    values (p_id, v_old.kind, 'changed', public.voucher_json(p_id), auth.uid());
    update public.vouchers set
      number = v_in.number, voucher_date = v_in.voucher_date, payment_mode = nullif(btrim(v_in.payment_mode), ''),
      reference_number = nullif(btrim(v_in.reference_number), ''), narration = nullif(btrim(v_in.narration), ''),
      updated_by = auth.uid(), updated_at = now()
    where id = p_id;
    delete from public.voucher_lines where voucher_id = p_id;
  end if;

  insert into public.voucher_lines (voucher_id, position, ledger_id, debit, credit)
  select v_id, e.position, (e.item ->> 'ledger_id')::bigint, coalesce((e.item ->> 'debit')::numeric, 0), coalesce((e.item ->> 'credit')::numeric, 0)
  from jsonb_array_elements(p_lines) with ordinality as e (item, position);

  return public.voucher_json(v_id);
end
$$;
revoke all on function public.save_voucher(bigint, jsonb, jsonb) from public, anon;
grant execute on function public.save_voucher(bigint, jsonb, jsonb) to authenticated;

-- Deletes the vouchers it may and says which it kept, and why.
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
    -- Outside the block below: a missing permission stops everything.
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

-- Null opens the books again.
create or replace function public.set_books_lock(p_until date)
returns date
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_old date;
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  if not public.has_permission('books.lock') then
    raise exception 'You do not have permission to lock entries.' using errcode = 'PT403';
  end if;
  select b.locked_until into v_old from public.books_lock b for update;
  update public.books_lock set locked_until = p_until, updated_at = now(), updated_by = auth.uid() where id;
  perform public.um_audit(auth.uid(), null, 'settings.books_lock',
    jsonb_build_object('locked_until', v_old), jsonb_build_object('locked_until', p_until), '{}'::jsonb);
  return p_until;
end
$$;
revoke all on function public.set_books_lock(date) from public, anon;
grant execute on function public.set_books_lock(date) to authenticated;

-- What every ledger stands at on a day (null: with everything entered). Works it out
-- over all entries, also those the caller may not open, because a balance over some
-- of them would be wrong. Only for ledgers the caller may open.
create or replace function public.ledger_balances(p_as_on date default null)
returns table (ledger_id bigint, opening numeric, debit numeric, credit numeric, closing numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_clients boolean := public.has_permission('clients.view');
  v_vendors boolean := public.has_permission('vendors.view');
  v_ledgers boolean := public.has_permission('ledgers.view');
begin
  if not public.is_staff() then
    raise exception 'Not signed in' using errcode = 'PT401';
  end if;
  if not public.has_permission('ledgers.balances') then
    raise exception 'You do not have permission to see closing balances.' using errcode = 'PT403';
  end if;
  return query
    select l.id, l.opening_balance, coalesce(s.debit, 0), coalesce(s.credit, 0),
      l.opening_balance + coalesce(s.debit, 0) - coalesce(s.credit, 0)
    from public.ledgers l
    left join (
      select x.ledger_id as id, sum(x.debit) as debit, sum(x.credit) as credit
      from public.voucher_lines x join public.vouchers v on v.id = x.voucher_id
      where p_as_on is null or v.voucher_date <= p_as_on
      group by x.ledger_id
    ) s on s.id = l.id
    where case when l.client_id is not null then v_clients when l.vendor_id is not null then v_vendors else v_ledgers end;
end
$$;
revoke all on function public.ledger_balances(date) from public, anon;
grant execute on function public.ledger_balances(date) to authenticated;

notify pgrst, 'reload schema';
