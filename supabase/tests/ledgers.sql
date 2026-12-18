-- Groups, ledgers and vouchers (20261217180000_ledgers.sql), checked against the real
-- functions and row rules with synthetic people and companies. Run by
-- scripts/db/verify-local.sh; everything is rolled back at the end.
--
-- People:
--   owner   Owner (holds every business permission)                        e1111111-...
--   fay     staff on the Finance template                                  e2222222-...
--   cal     staff: clients view, create, edit, delete; nothing on ledgers  e3333333-...
--   joe     staff: ledgers view, payments view; nothing else               e4444444-...
--   nia     staff: no permission at all                                    e5555555-...
--   gus     signed in, but not staff                                       e6666666-...
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email)
select (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, 'ledger' || n || '@example.invalid'
from unnest(array['1', '2', '3', '4', '5', '6']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  ('e1111111-1111-4111-8111-111111111111', 'Olive Owner', 'owner', null),
  ('e2222222-2222-4222-8222-222222222222', 'Fay Finance', 'staff', (select id from public.permission_templates where key = 'finance')),
  ('e3333333-3333-4333-8333-333333333333', 'Cal Clients', 'staff', null),
  ('e4444444-4444-4444-8444-444444444444', 'Joe Reader', 'staff', null),
  ('e5555555-5555-4555-8555-555555555555', 'Nia Nothing', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope)
select 'e3333333-3333-4333-8333-333333333333'::uuid, k, 'grant', 'all' from unnest(array['clients.view', 'clients.create', 'clients.edit', 'clients.delete']) k
union all
select 'e4444444-4444-4444-8444-444444444444'::uuid, k, 'grant', 'all' from unnest(array['ledgers.view', 'payments.view']) k;
insert into auth.sessions (id, user_id)
select (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid, (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid
from unnest(array['1', '2', '3', '4', '5', '6']) as n;

create function test.be(n text) returns void language sql as $$
  select test.act_as((format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid) $$;
create table test.ids (name text primary key, id bigint);
grant select, insert, update on test.ids to public;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;
create function test.grp(p text) returns bigint language sql stable as $$ select id from public.ledger_groups where code = p or name = p $$;
create function test.line(p text, d numeric, c numeric) returns jsonb language sql stable as $$ select jsonb_build_object('ledger_id', test.id(p), 'debit', d, 'credit', c) $$;
create function test.say(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'it succeeded'; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema test to public;

-- ── Groups ────────────────────────────────────────────────────────────────
do $$
begin
  perform test.check((select count(*) from public.ledger_groups where code is not null) = 31, 'all 31 built-in groups are there');
  perform test.check((select root_code || '/' || nature from public.ledger_groups where code = 'tds_receivable') = 'other_current_assets/asset', 'TDS Receivable is a current asset');
  perform test.check((select count(*) from public.template_permissions p join public.permission_templates t on t.id = p.template_id where t.key = 'administrator' and p.permission_key ~ '^(ledgers|journals|books)\.|^payments\.(edit|delete)$') = 12, 'the Administrator template has all twelve');
  perform test.check((select array_agg(p.permission_key order by p.permission_key) from public.template_permissions p join public.permission_templates t on t.id = p.template_id where t.key = 'management' and p.permission_key ~ '^(ledgers|journals|books)\.|^payments\.(edit|delete)$')
    = array['journals.view', 'ledgers.balances', 'ledgers.view'], 'Management only reads');
end
$$;

select test.be('2');
insert into public.ledger_groups (name, parent_id) values ('  Media   Buyers ', test.grp('customers')), ('Owners', test.grp('capital'));
insert into public.ledger_groups (name, parent_id) values ('Regional Buyers', test.grp('Media Buyers'));
do $$
begin
  perform test.check((select root_code || '/' || nature from public.ledger_groups where name = 'Regional Buyers') = 'customers/asset', 'a group takes its kind from the top, two levels up');
  insert into public.ledger_groups (name, parent_id) values ('Family', test.grp('Owners'));
  perform test.check((select root_code || '/' || nature from public.ledger_groups where name = 'Family') = 'capital/liability', 'also outside Customers');
  update public.ledger_groups set name = 'Relatives' where name = 'Family';
  perform test.expect_error($f$insert into public.ledger_groups (name, parent_id) values ('CUSTOMERS', test.grp('capital'))$f$, 'PT409', 'a group name is used once');
  perform test.expect_error($f$insert into public.ledger_groups (name, parent_id) values (' ', test.grp('capital'))$f$, 'PT400', 'a group needs a name');
  perform test.expect_error($f$insert into public.ledger_groups (name) values ('Loose')$f$, 'PT400', 'and a parent');
  perform test.expect_error($f$insert into public.ledger_groups (name, parent_id, code, root_code, nature) values ('Fake', null, 'fake', 'fake', 'asset')$f$, '42501', 'nobody can make a built-in group');
  perform test.expect_error($f$update public.ledger_groups set name = 'Clients' where code = 'customers'$f$, 'PT403', 'a built-in group cannot be renamed');
  perform test.expect_error($f$update public.ledger_groups set parent_id = test.grp('Regional Buyers') where name = 'Media Buyers'$f$, 'PT400', 'a group cannot go inside itself');
  perform test.expect_error($f$update public.ledger_groups set parent_id = test.grp('capital') where name = 'Media Buyers'$f$, 'PT409', 'a group in use stays in its main group');
  perform test.expect_error($f$update public.ledger_groups set parent_id = test.grp('reserve_and_surplus') where name = 'Owners'$f$, 'PT409', 'nor does one with groups in it move');
  update public.ledger_groups set parent_id = test.grp('capital') where name = 'Relatives';
  update public.ledger_groups set parent_id = test.grp('reserve_and_surplus') where name = 'Owners';
  perform test.check((select root_code from public.ledger_groups where name = 'Owners') = 'reserve_and_surplus', 'an empty group can move, and its kind follows');
  delete from public.ledger_groups where name = 'Owners';
  perform test.check(exists (select 1 from public.ledger_groups where name = 'Owners'), 'Finance cannot delete groups');
end
$$;
reset role;
select test.be('1');
do $$
begin
  perform test.expect_error($f$delete from public.ledger_groups where code = 'bank'$f$, 'PT403', 'a built-in group cannot be deleted, even by the owner');
  perform test.expect_error($f$delete from public.ledger_groups where name = 'Media Buyers'$f$, 'PT409', 'nor one with groups in it');
  delete from public.ledger_groups where name = 'Owners';
  perform test.check(not exists (select 1 from public.ledger_groups where name = 'Owners'), 'an empty one can');
end
$$;
reset role;

-- ── Clients and vendors have a ledger that follows them ───────────────────
select test.be('3');
do $$
declare v jsonb;
begin
  v := public.save_client(null, '{"company_name":"Blue Kite Foods","opening_balance":1500.50,"opening_balance_type":"debit"}');
  insert into test.ids select 'kite_client', (v ->> 'id')::bigint;
  insert into test.ids select 'kite', id from public.ledgers where client_id = test.id('kite_client');
  perform test.check((select name || '/' || active || '/' || opening_balance from public.ledgers where id = test.id('kite')) = 'Blue Kite Foods/true/1500.50', 'a new client has a ledger, without any permission on ledgers');
  perform test.check((select g.code from public.ledgers l join public.ledger_groups g on g.id = l.group_id where l.id = test.id('kite')) = 'customers', 'in Customers');
  update public.clients set company_name = 'Blue Kite Ltd', status = 0, opening_balance = 20, opening_balance_type = 'credit' where id = test.id('kite_client');
  perform test.check((select name || '/' || active || '/' || opening_balance from public.ledgers where id = test.id('kite')) = 'Blue Kite Ltd/false/-20.00', 'a plain update, as Android does, reaches it too; credit is below zero');
  update public.clients set company_name = 'Blue Kite Foods', status = 1, opening_balance = 1500.50, opening_balance_type = 'debit' where id = test.id('kite_client');
  -- Everything but the group is the client's.
  update public.ledgers set name = 'Hijacked', active = false, opening_balance = 9 where id = test.id('kite');
  perform test.check((select name || '/' || active || '/' || opening_balance from public.ledgers where id = test.id('kite')) = 'Blue Kite Foods/true/1500.50', 'writing the ledger cannot make it differ from the client');
  update public.ledgers set group_id = test.grp('Regional Buyers') where id = test.id('kite');
  update public.clients set status = 1 where id = test.id('kite_client');
  perform test.check((select g.name from public.ledgers l join public.ledger_groups g on g.id = l.group_id where l.id = test.id('kite')) = 'Regional Buyers', 'its group can be chosen, and a later client save keeps it');
  perform test.expect_error($f$update public.ledgers set group_id = test.grp('supplier') where id = test.id('kite')$f$, 'PT400', 'a client is never a supplier');
  perform test.expect_error($f$update public.ledgers set client_id = null where id = test.id('kite')$f$, '42501', 'whose ledger it is cannot be changed');
  perform test.expect_error($f$insert into public.ledgers (group_id, name) values (test.grp('bank'), 'Cal Bank')$f$, '42501', 'no ledger without the permission');
  delete from public.ledgers where id = test.id('kite');
  perform test.check(exists (select 1 from public.ledgers where id = test.id('kite')), 'a client''s ledger goes only with the client');
  v := public.save_client(null, '{"company_name":"Short Lived"}');
  perform test.check(public.delete_clients(array[(v ->> 'id')::bigint]) -> 'deleted' = jsonb_build_array(v -> 'id'), 'a client without entries can be deleted');
  perform test.check(not exists (select 1 from public.ledgers where name = 'Short Lived'), 'and takes its ledger along');
  perform test.check((select count(*) from public.ledgers where client_id is null) = 0, 'only clients'' ledgers are seen with only client permissions');
end
$$;
reset role;

insert into public.vendors (company_name, status, opening_balance) values ('Red Fort Outdoor', 1, 700), (null, null, null);
insert into test.ids select 'fort', l.id from public.ledgers l join public.vendors v on v.id = l.vendor_id where v.company_name = 'Red Fort Outdoor';
do $$
begin
  perform test.check((select l.opening_balance from public.ledgers l where l.id = test.id('fort')) = -700, 'a vendor balance without a type is what we owe');
  perform test.check((select l.name || '/' || l.active from public.ledgers l join public.vendors v on v.id = l.vendor_id where v.company_name is null) like 'Unnamed vendor %/false', 'a vendor without a name or status still gets a ledger');
  perform test.check((select count(*) from public.clients) = (select count(client_id) from public.ledgers) and (select count(*) from public.vendors) = (select count(vendor_id) from public.ledgers), 'one ledger each');
end
$$;

-- ── Other ledgers ─────────────────────────────────────────────────────────
select test.be('2');
insert into public.ledgers (group_id, name, opening_balance, account_number, ifsc) values (test.grp('bank'), ' Test  Bank ', 10000, '000111222333', 'TEST0001234');
insert into public.ledgers (group_id, name) values (test.grp('cash'), 'Cash'), (test.grp('expense'), 'Bank charges'), (test.grp('income'), 'Interest'), (test.grp('expense'), 'Old account');
insert into test.ids select 'bank', id from public.ledgers where name = 'Test Bank';
insert into test.ids select lower(split_part(name, ' ', 1)), id from public.ledgers where name in ('Cash', 'Interest', 'Old account');
insert into test.ids select 'charges', id from public.ledgers where name = 'Bank charges';
update public.ledgers set active = false where id = test.id('old');
do $$
begin
  perform test.expect_error($f$insert into public.ledgers (group_id, name) values (test.grp('cash'), 'test bank')$f$, 'PT409', 'a ledger name is used once');
  perform test.expect_error($f$insert into public.ledgers (group_id, name) values (test.grp('cash'), '')$f$, 'PT400', 'a ledger needs a name');
  perform test.expect_error($f$insert into public.ledgers (name) values ('Loose')$f$, 'PT400', 'and a group');
  perform test.expect_error($f$insert into public.ledgers (group_id, name) values (test.grp('Media Buyers'), 'Not a client')$f$, 'PT400', 'a ledger below Customers is a client');
  perform test.expect_error($f$insert into public.ledgers (group_id, name, client_id) values (test.grp('customers'), 'x', 1)$f$, '42501', 'a client''s ledger cannot be made by hand');
  perform test.expect_error($f$insert into public.ledgers (group_id, name, ifsc) values (test.grp('bank'), 'Bad IFSC', 'ABC')$f$, '23514', 'a wrong IFSC is refused');
  perform test.expect_error($f$insert into public.ledgers (group_id, name, opening_balance) values (test.grp('bank'), 'NaN', 'NaN')$f$, '23514', 'a balance is a number');
  perform test.expect_error($f$insert into public.ledgers (group_id, name) values (test.grp('bank'), repeat('x', 101))$f$, '23514', 'at most 100 characters');
end
$$;

-- ── Receipts, payments and journals ───────────────────────────────────────
do $$
declare v jsonb; w jsonb;
begin
  v := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-04-01","payment_mode":"NEFT","request_id":"aaaaaaaa-0000-4000-8000-000000000001"}', jsonb_build_array(test.line('bank', 500.25, null), test.line('kite', null, 500.25)));
  insert into test.ids select 'r1', (v ->> 'id')::bigint;
  perform test.check(v ->> 'number' = '1' and (v ->> 'financial_year')::int = 2026 and v -> 'lines' -> 1 ->> 'name' = 'Blue Kite Foods', 'the first receipt of the year is number 1, and comes back with its lines');
  w := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-04-01","request_id":"aaaaaaaa-0000-4000-8000-000000000001"}', jsonb_build_array(test.line('bank', 500.25, null), test.line('kite', null, 500.25)));
  perform test.check(w -> 'id' = v -> 'id' and (select count(*) from public.vouchers) = 1, 'the same form sent twice is saved once');
  v := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-03-31"}', jsonb_build_array(test.line('cash', 10, 0), test.line('kite', 0, 10)));
  perform test.check(v ->> 'number' = '1' and (v ->> 'financial_year')::int = 2025, '31 March is the year before, with its own numbers');
  v := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-01","number":" 41 "}', jsonb_build_array(test.line('cash', 5, 0), test.line('kite', 0, 5)));
  v := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-01","number":"R/9"}', jsonb_build_array(test.line('cash', 5, 0), test.line('kite', 0, 5)));
  v := public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('cash', 5, 0), test.line('kite', 0, 5)));
  perform test.check(v ->> 'number' = '42', 'the next number follows the highest, whatever text numbers there are');
  v := public.save_voucher(null, '{"kind":"payment","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('fort', 300, 0), test.line('charges', 5, 0), test.line('bank', 0, 305)));
  insert into test.ids select 'p1', (v ->> 'id')::bigint;
  perform test.check(v ->> 'number' = '1', 'payments have their own numbers');
  v := public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-03","narration":" Set off "}', jsonb_build_array(test.line('fort', 50, 0), test.line('kite', 0, 50)));
  insert into test.ids select 'j1', (v ->> 'id')::bigint;
  perform test.check(v ->> 'narration' = 'Set off', 'a journal needs no bank');
  perform test.check((select closing from public.ledger_balances() b where b.ledger_id = test.id('kite')) = 1500.50 - 500.25 - 10 - 15 - 50, 'the client owes the opening balance less what came in');
  perform test.check((select closing from public.ledger_balances() b where b.ledger_id = test.id('fort')) = -350, 'we owe the vendor what is left');
  perform test.check((select closing from public.ledger_balances('2026-04-01') b where b.ledger_id = test.id('bank')) = 10500.25, 'a balance on a day counts that day and nothing later');
  perform test.check((select sum(b.debit) - sum(b.credit) from public.ledger_balances() b) = 0, 'all entries together cancel out');

  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02","number":"41"}', jsonb_build_array(test.line('cash', 5, 0), test.line('kite', 0, 5)))$f$, 'PT409', 'a number is used once a year');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('cash', 5, 0), test.line('kite', 0, 6)))$f$, 'PT400', 'both sides are equal');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('cash', 5.001, 0), test.line('kite', 0, 5.001)))$f$, 'PT400', 'no third decimal, instead of rounding it away');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('charges', -5, 0), test.line('kite', 0, -5)))$f$, 'PT400', 'no negative amounts');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('charges', 5, 5), test.line('kite', 5, 5)))$f$, 'PT400', 'a line has one side');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', '[{"ledger_id":1,"debit":"NaN"},{"ledger_id":2,"credit":"NaN"}]')$f$, 'PT400', 'an amount is a number');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', '[{"ledger_id":999999,"debit":5},{"ledger_id":999998,"credit":5}]')$f$, 'PT409', 'a ledger that is gone is refused');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', '[]')$f$, 'PT400', 'an entry needs lines');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal"}', jsonb_build_array(test.line('charges', 5, 0), test.line('kite', 0, 5)))$f$, 'PT400', 'and a date');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"sale","voucher_date":"2026-06-02"}', '[]')$f$, 'PT400', 'only the three kinds');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('charges', 5, 0), test.line('kite', 0, 5)))$f$, 'PT400', 'money is received into a bank or cash');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"payment","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('bank', 5, 0), test.line('kite', 0, 5)))$f$, 'PT400', 'and paid out of one');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('kite', 5, 0), test.line('kite', 0, 5)))$f$, 'PT400', 'a ledger is on one side');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('old', 5, 0), test.line('kite', 0, 5)))$f$, 'PT409', 'an inactive ledger gets no new entries');
  perform test.expect_error($f$insert into public.vouchers (kind, number, voucher_date) values ('receipt', '77', '2026-06-02')$f$, '42501', 'entries are written by the function only');
  perform test.expect_error($f$update public.voucher_lines set debit = 1$f$, '42501', 'and so are their lines');
  perform test.expect_error($f$select public.delete_vouchers(array[test.id('r1')])$f$, 'PT403', 'Finance cannot delete entries');
  perform test.expect_error($f$update public.ledgers set group_id = test.grp('expense') where id = test.id('bank')$f$, 'PT409', 'a bank with entries stays a bank');
  perform test.expect_error($f$select public.set_books_lock('2026-05-31')$f$, 'PT403', 'Finance cannot lock the books');

  v := public.save_voucher(test.id('r1'), '{"kind":"receipt","number":"1","voucher_date":"2026-04-02"}', jsonb_build_array(test.line('bank', 600, 0), test.line('kite', 0, 600)));
  perform test.check((select count(*) from public.voucher_lines where voucher_id = test.id('r1')) = 2 and (select sum(debit) from public.voucher_lines where voucher_id = test.id('r1')) = 600, 'an edit replaces the lines');
  perform test.check((select before -> 'lines' -> 0 ->> 'debit' from public.voucher_history where voucher_id = test.id('r1')) = '500.25', 'what it said before is kept');
  perform test.expect_error($f$select public.save_voucher(test.id('r1'), '{"kind":"payment","voucher_date":"2026-04-02"}', jsonb_build_array(test.line('kite', 6, 0), test.line('bank', 0, 6)))$f$, 'PT400', 'a receipt stays a receipt');
  perform test.expect_error($f$select public.save_voucher(987654321, '{"kind":"receipt","voucher_date":"2026-04-02"}', jsonb_build_array(test.line('bank', 6, 0), test.line('kite', 0, 6)))$f$, 'PT404', 'an entry that is gone cannot be saved');
end
$$;
reset role;

-- ── The lock ──────────────────────────────────────────────────────────────
select test.be('1');
do $$
declare v jsonb;
begin
  perform public.set_books_lock('2026-05-31');
  perform test.check(test.say($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-05-31"}', jsonb_build_array(test.line('charges', 5, 0), test.line('kite', 0, 5)))$f$) = 'Entries are locked up to 31 May 2026.', 'the last locked day is locked, and the message says until when');
  perform test.expect_error($f$select public.save_voucher(test.id('r1'), '{"kind":"receipt","voucher_date":"2026-06-30"}', jsonb_build_array(test.line('bank', 6, 0), test.line('kite', 0, 6)))$f$, 'PT409', 'a locked entry cannot be moved out');
  perform test.expect_error($f$select public.save_voucher(test.id('p1'), '{"kind":"payment","voucher_date":"2026-05-01"}', jsonb_build_array(test.line('fort', 6, 0), test.line('bank', 0, 6)))$f$, 'PT409', 'nor an open one in');
  v := public.delete_vouchers(array[test.id('r1'), test.id('j1'), 987654321]);
  perform test.check(v -> 'deleted' = jsonb_build_array(test.id('j1')) and v -> 'kept' -> 0 ->> 'reason' = 'Entries are locked up to 31 May 2026.', 'a locked entry is kept and the other deleted');
  perform test.check((select action from public.voucher_history where voucher_id = test.id('j1')) = 'deleted' and (select count(*) from public.voucher_history where voucher_id = test.id('r1')) = 1, 'the deleted one stays in the history, and the kept one has no false record');
  perform public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-01"}', jsonb_build_array(test.line('charges', 5, 0), test.line('kite', 0, 5)));
  perform public.set_books_lock(null);
  perform public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-05-31"}', jsonb_build_array(test.line('charges', 5, 0), test.line('kite', 0, 5)));
  perform test.expect_error($f$delete from public.ledgers where id = test.id('bank')$f$, 'PT409', 'a ledger with entries cannot be deleted');
  delete from public.ledgers where id = test.id('interest');
  perform test.check(not exists (select 1 from public.ledgers where id = test.id('interest')), 'one without can');
end
$$;
reset role;
select test.check((select count(*) from public.audit_log where event_type = 'settings.books_lock') = 2, 'both changes of the lock are in the audit log');

-- ── Who sees what ─────────────────────────────────────────────────────────
select test.be('3');
do $$
declare v jsonb := public.delete_clients(array[test.id('kite_client')]);
begin
  perform test.check(v -> 'deleted' = '[]'::jsonb and v -> 'kept' -> 0 ->> 'reason' = 'This client has entries in the books, so it cannot be deleted. Make it inactive instead.', 'a client with entries is kept, and the reason is given');
  perform test.check((select count(*) from public.vouchers) + (select count(*) from public.voucher_lines) + (select count(*) from public.voucher_history) = 0, 'no entries without the permission');
  perform test.expect_error('select * from public.ledger_balances()', 'PT403', 'no balances without the permission');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt","voucher_date":"2026-06-02"}', '[]')$f$, 'PT403', 'no receipts without the permission');
end
$$;
reset role;
select test.be('4');
do $$
begin
  perform test.check((select count(*) from public.ledgers where client_id is not null or vendor_id is not null) = 0 and exists (select 1 from public.ledgers), 'ledgers.view does not open clients and vendors');
  perform test.check(exists (select 1 from public.vouchers) and not exists (select 1 from public.vouchers where kind = 'journal'), 'payments.view shows receipts and payments, not journals');
  perform test.check(not exists (select 1 from public.voucher_lines x where x.voucher_id not in (select id from public.vouchers)) and not exists (select 1 from public.voucher_history where kind = 'journal'), 'nor their lines or history');
  perform test.expect_error($f$select public.save_voucher(test.id('p1'), '{"kind":"payment","voucher_date":"2026-06-02"}', '[]')$f$, 'PT403', 'and does not let anyone change them');
  perform test.expect_error('update public.books_lock set locked_until = null', '42501', 'the lock is set by its function only');
end
$$;
reset role;
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope) values
  ('e4444444-4444-4444-8444-444444444444', 'ledgers.balances', 'grant', 'all'), ('e4444444-4444-4444-8444-444444444444', 'payments.record', 'grant', 'all');
select test.be('4');
do $$
begin
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"journal","voucher_date":"2026-06-02"}', jsonb_build_array(test.line('charges', 5, 0), test.line('cash', 0, 5)))$f$, 'PT403', 'whoever records payments cannot add journals by that');
  perform test.check((select count(*) from public.ledger_balances() b where b.ledger_id in (test.id('kite'), test.id('fort'))) = 0, 'balances only of ledgers one may open');
  perform test.check((select closing from public.ledger_balances() b where b.ledger_id = test.id('charges')) = 15, 'but over every entry, journals included, so they are right');
end
$$;
reset role;
select test.be('5');
do $$
begin
  perform test.check((select count(*) from public.ledgers) = 0 and (select count(*) from public.vouchers) = 0, 'staff without permissions see no ledgers or entries');
  perform test.expect_error('select public.delete_vouchers(array[1])', 'PT403', 'and delete none');
end
$$;
reset role;
select test.be('6');
do $$
begin
  perform test.check((select count(*) from public.ledger_groups) + (select count(*) from public.ledgers) + (select count(*) from public.vouchers) + (select count(*) from public.books_lock) = 0, 'someone who is not staff sees nothing');
  perform test.expect_error('select * from public.ledger_balances()', 'PT401', 'no balances');
  perform test.expect_error($f$select public.save_voucher(null, '{"kind":"receipt"}', '[]')$f$, 'PT401', 'no entries');
  perform test.expect_error('select public.set_books_lock(null)', 'PT401', 'no lock');
  perform test.expect_error('select public.voucher_json(1)', '42501', 'and no way around through a helper');
end
$$;
reset role;
select test.act_as_anon();
do $$
declare t text;
begin
  foreach t in array array['ledger_groups', 'ledgers', 'books_lock', 'vouchers', 'voucher_lines', 'voucher_history'] loop
    perform test.expect_error('select 1 from public.' || t, '42501', 'the public cannot read ' || t);
  end loop;
  perform test.expect_error('select * from public.ledger_balances()', '42501', 'nor balances');
  perform test.expect_error($f$select public.save_voucher(null, '{}', '[]')$f$, '42501', 'nor write entries');
end
$$;
reset role;

rollback;
