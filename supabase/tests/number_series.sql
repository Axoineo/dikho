-- Number series (20261217230000_number_series.sql), checked against the real rules with
-- synthetic people and orders. Run by scripts/db/verify-local.sh; rolled back at the end.
--
-- People:
--   owner   Owner                                              e1111111-...
--   sam     staff: adds and edits own sales orders, sees only those   e2222222-...
--   pam     staff: purchase orders only                        e3333333-...
--   nia     staff: no permission at all                        e4444444-...
--   gus     signed in, but not staff                           e5555555-...
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email)
select (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, 'series' || n || '@example.invalid'
from unnest(array['1', '2', '3', '4', '5']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  ('e1111111-1111-4111-8111-111111111111', 'Olive Owner', 'owner', null),
  ('e2222222-2222-4222-8222-222222222222', 'Sam Sales', 'staff', null),
  ('e3333333-3333-4333-8333-333333333333', 'Pam Purchase', 'staff', null),
  ('e4444444-4444-4444-8444-444444444444', 'Nia Nothing', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope) values
  ('e2222222-2222-4222-8222-222222222222', 'sales_orders.view', 'grant', 'own'),
  ('e2222222-2222-4222-8222-222222222222', 'sales_orders.create', 'grant', 'all'),
  ('e2222222-2222-4222-8222-222222222222', 'sales_orders.edit', 'grant', 'own'),
  ('e3333333-3333-4333-8333-333333333333', 'purchase_orders.view', 'grant', 'all'),
  ('e3333333-3333-4333-8333-333333333333', 'purchase_orders.create', 'grant', 'all');
insert into auth.sessions (id, user_id)
select (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid, (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid
from unnest(array['1', '2', '3', '4', '5']) as n;

create function test.be(n text) returns void language sql as $$
  select test.act_as((format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid) $$;
create table test.ids (name text primary key, id bigint);
grant select, insert, update, delete on test.ids to public;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;
insert into public.vendors (company_name) values ('Series Vendor');
insert into public.vendor_addresses (vendor_id, address, city, state) select id, 'One Road', 'Mumbai', 'Maharashtra' from public.vendors where company_name = 'Series Vendor';
insert into test.ids select 'address', a.id from public.vendor_addresses a join public.vendors v on v.id = a.vendor_id where v.company_name = 'Series Vendor';
-- A sales order as the dashboard saves it; what it was numbered comes back.
create function test.order(p_series bigint, p_date date, p_body text default null, p_number text default null, p_address bigint default null) returns text language plpgsql as $$
declare v text;
begin
  insert into public.salesorder (company, order_date, number_series_id, number_body, order_number, vendor_address_id)
  values ('Kite', p_date, p_series, p_body, p_number, p_address) returning order_number into v;
  return v;
end $$;
create function test.say(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'it succeeded'; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema test to public;

-- ── What is there from the start ──────────────────────────────────────────
insert into test.ids select 'so', id from public.number_series where document = 'sales_order' and is_default;
insert into test.ids select 'po', id from public.number_series where document = 'purchase_order' and is_default;
do $$
begin
  perform test.check((select count(*) from public.number_series where document in ('sales_order', 'purchase_order') and method = 'manual' and prefix = '' and suffix = '' and is_default and active) = 2, 'one manual series without prefix for each kind');
  perform test.check(public.number_series_text('DGM/{MMM}-{MM}/{YY}/{YYYY} {FY} {FULLFY}', '2027-03-31') = 'DGM/MAR-03/27/2027 26-27 2026-2027', 'every part, on the last day of a financial year');
  perform test.check(public.number_series_text('{FY}', '2027-04-01') = '27-28', 'and on the first day of the next');
  perform test.check(public.number_series_text('{FY}', '2099-12-01') = '99-00', 'and over a century');
end $$;

-- ── The owner sets them up ────────────────────────────────────────────────
select test.be('1');
do $$
declare v bigint;
begin
  insert into public.number_series (document, name, method, start_number, prefix, suffix) values ('sales_order', '  Auto   series ', 'automatic', '009', 'DGM/{MMM}', '/{YY}') returning id into v;
  insert into test.ids values ('auto', v);
  perform test.check((select name from public.number_series where id = v) = 'Auto series', 'names are tidied');
  insert into public.number_series (document, name, method, start_number, prefix, restart_yearly) values ('sales_order', 'Override', 'automatic_override', '100', 'PI_', false) returning id into v;
  insert into test.ids values ('override', v);
  insert into public.number_series (document, name, method, prefix) values ('sales_order', 'Many', 'automatic_multi_user', 'M-') returning id into v;
  insert into test.ids values ('many', v);
  insert into public.number_series (document, name, method, prefix, suffix) values ('purchase_order', 'Auto series', 'automatic', 'DGM', '{FY}') returning id into v;
  insert into test.ids values ('pauto', v);
  perform test.expect_error($f$insert into public.number_series (document, name) values ('sales_order', 'AUTO  series')$f$, 'PT409', 'a name is used once for a kind');
  perform test.expect_error($f$insert into public.number_series (document, name) values ('sales_order', ' ')$f$, 'PT400', 'a name is needed');
  perform test.expect_error($f$insert into public.number_series (document, name) values ('invoice', 'x')$f$, '23514', 'only the two kinds');
  perform test.expect_error($f$insert into public.number_series (document, name, start_number) values ('sales_order', 'x', '7A')$f$, '23514', 'a start number has digits only');
  perform test.expect_error($f$insert into public.number_series (document, name, prefix) values ('sales_order', 'x', '{DAY}')$f$, '23514', 'no unknown part');
  perform test.expect_error($f$insert into public.number_series (document, name, prefix, suffix) values ('sales_order', 'x', '{F', 'Y}')$f$, '23514', 'nor half a part on each side');
  perform test.expect_error($f$update public.number_series set document = 'purchase_order' where id = test.id('auto')$f$, '42501', 'a series stays with its document');

  perform test.expect_error($f$update public.number_series set is_default = false where id = test.id('so')$f$, 'PT409', 'there is always a default');
  perform test.expect_error($f$update public.number_series set active = false where id = test.id('so')$f$, 'PT409', 'and it stays active');
  perform test.expect_error($f$delete from public.number_series where id = test.id('so')$f$, 'PT409', 'and cannot be deleted');
  update public.number_series set is_default = true where id = test.id('auto');
  perform test.check((select array_agg(id) from public.number_series where document = 'sales_order' and is_default) = array[test.id('auto')], 'a new default replaces the old one');
  perform test.check((select is_default from public.number_series where id = test.id('po')), 'of its own kind only');
end $$;

-- ── Automatic ─────────────────────────────────────────────────────────────
do $$
begin
  perform test.check(public.next_order_number(test.id('auto'), '2026-12-04') = '{"prefix":"DGM/DEC","body":"009","suffix":"/26"}', 'the form shows the first number');
  perform test.check(test.order(test.id('auto'), '2026-12-04') = 'DGM/DEC009/26', 'and the order gets it');
  perform test.check(test.order(test.id('auto'), '2027-01-02', '500', 'typed') = 'DGM/JAN010/27', 'it runs on over months, whatever was sent');
  perform test.check(test.order(test.id('auto'), '2027-04-01') = 'DGM/APR009/27', 'and starts again in a new financial year');
  perform test.check(test.order(test.id('auto'), '2027-03-31') = 'DGM/MAR011/27', 'while the old year goes on');
  perform test.expect_error($f$update public.salesorder set order_number = 'X' where order_number = 'DGM/DEC009/26'$f$, 'PT409', 'a number given out cannot be changed');
  update public.salesorder set company = 'Kite 2', order_number = 'DGM/DEC009/26', number_body = '77' where order_number = 'DGM/DEC009/26';
  perform test.check((select number_body from public.salesorder where order_number = 'DGM/DEC009/26') = '009', 'saving it again changes nothing in its number');
  perform test.expect_error($f$update public.salesorder set number_series_id = test.id('so') where order_number = 'DGM/DEC009/26'$f$, 'PT400', 'nor its series');
  -- Typed in Android, without a series.
  perform test.check(test.order(null, '2027-03-01', '5', ' DGM/MAR012/27 ') = 'DGM/MAR012/27', 'a typed number is kept');
  perform test.check((select number_body is null from public.salesorder where order_number = 'DGM/MAR012/27'), 'and belongs to no series');
  perform test.check(test.order(test.id('auto'), '2027-03-02') = 'DGM/MAR013/27', 'a number that is taken is passed over');
  delete from public.salesorder where order_number = 'DGM/MAR013/27';
end $$;

-- ── Used once ─────────────────────────────────────────────────────────────
do $$
begin
  perform test.check(test.say($f$select test.order(null, '2026-12-30', null, 'dgm/dec 009/26')$f$) = 'The number dgm/dec 009/26 is already used in this financial year.', 'whatever its capitals and spaces');
  perform test.check(test.order(null, '2025-12-30', null, 'DGM/DEC009/26') = 'DGM/DEC009/26', 'but another year may have it');
  perform test.expect_error($f$update public.salesorder set order_date = '2026-12-30' where order_date = '2025-12-30'$f$, 'PT409', 'until it moves into this one');
  perform test.check(test.order(null, '2026-12-30', null, 'DGM/DEC009/26', test.id('address')) = 'DGM/DEC009/26', 'and so may a purchase order');
  perform test.expect_error($f$select test.order(null, '2026-12-30', null, ' ')$f$, 'PT400', 'no order without a number');
end $$;
reset role;
-- Two orders from before this update share a number.
alter table public.salesorder disable trigger salesorder_number;
insert into public.salesorder (company, order_number, order_date) values ('Old', 'TWICE', '2026-05-01'), ('Old', 'TWICE', '2026-05-02');
alter table public.salesorder enable trigger salesorder_number;
select test.be('1');
do $$
begin
  update public.salesorder set company = 'Older', order_number = order_number, order_date = order_date + 1 where order_number = 'TWICE';
  perform test.check((select count(*) from public.salesorder where company = 'Older') = 2, 'orders that shared a number before can still be edited');
end $$;

-- ── Typed over, typed, and shown later ────────────────────────────────────
do $$
begin
  perform test.check(test.order(test.id('override'), '2026-12-01') = 'PI_100', 'override: the next one when nothing is typed');
  perform test.check(test.order(test.id('override'), '2026-12-01', ' 250 ') = 'PI_250', 'or the one typed');
  perform test.check(test.order(test.id('override'), '2027-06-01') = 'PI_251', 'it goes on from there, over the years');
  perform test.check(test.order(test.id('override'), '2026-12-01', '99') = 'PI_99', 'a gap can be filled');
  perform test.check(public.next_order_number(test.id('override'), '2026-12-01') ->> 'body' = '101', 'and the series goes on from the last order, past those taken');
  perform test.expect_error($f$select test.order(test.id('override'), '2026-12-01', '250')$f$, 'PT409', 'not twice');
  perform test.expect_error($f$select test.order(test.id('override'), '2026-12-01', '12A')$f$, 'PT400', 'digits only');
  update public.salesorder set order_number = 'PI_300' where order_number = 'PI_99';
  perform test.check((select number_body from public.salesorder where order_number = 'PI_300') = '300', 'a typed change is followed');
  update public.salesorder set order_number = 'SPECIAL' where order_number = 'PI_300';
  perform test.check((select number_body is null from public.salesorder where order_number = 'SPECIAL'), 'unless it no longer looks like the series');
  perform test.check(public.next_order_number(test.id('override'), '2026-12-01') ->> 'body' = '252', 'which then goes on from the one before');

  perform test.check(public.next_order_number(test.id('so'), '2026-12-01') -> 'body' = 'null', 'manual: nothing is suggested');
  perform test.check(test.order(test.id('so'), '2026-12-01', 'SO/7-A') = 'SO/7-A', 'and anything can be typed');
  perform test.expect_error($f$select test.order(test.id('so'), '2026-12-01')$f$, 'PT400', 'but something must be');
  perform test.check(test.order(test.id('many'), '2026-12-01', '9') = 'M-1', 'several users: given out on saving');

  perform test.expect_error($f$select test.order(test.id('pauto'), '2026-12-01')$f$, 'PT409', 'a purchase series is not for sales orders');
  perform test.check(test.order(test.id('pauto'), '2026-12-01', null, null, test.id('address')) = 'DGM126-27', 'purchase orders have their own');
  perform test.expect_error($f$delete from public.number_series where id = test.id('many')$f$, 'PT409', 'a series with orders stays');
  update public.number_series set active = false where id = test.id('many');
  perform test.expect_error($f$select test.order(test.id('many'), '2026-12-01')$f$, 'PT409', 'an inactive one gives out nothing');
  update public.number_series set prefix = 'NEW' where id = test.id('override');
  perform test.check(test.order(test.id('override'), '2026-12-01') = 'NEW252' and exists (select 1 from public.salesorder where order_number = 'PI_251'), 'a new prefix is for new orders only');
  insert into public.number_series (document, name) values ('sales_order', 'Unused');
  delete from public.number_series where name = 'Unused';
  perform test.check(not exists (select 1 from public.number_series where name = 'Unused'), 'an unused one can go');
end $$;
reset role;
select test.check((select count(*) from public.audit_log where event_type = 'settings.number_series') >= 9, 'changes are in the audit log');

-- ── Who may do what ───────────────────────────────────────────────────────
select test.be('2');
do $$
begin
  perform test.check((select count(*) from public.salesorder) = 0, 'Sam sees no order of others');
  perform test.check((select bool_and(document = 'sales_order') from public.number_series), 'and the series for sales orders only');
  perform test.check(test.order(test.id('auto'), '2026-12-20') = 'DGM/DEC012/26', 'but gets the number after the last one left');
  perform test.expect_error($f$select test.order(null, '2026-12-20', null, 'DGM/DEC009/26')$f$, 'PT409', 'and cannot take one');
  perform test.expect_error($f$insert into public.number_series (document, name) values ('sales_order', 'Sam')$f$, '42501', 'Sam adds no series');
  update public.number_series set prefix = 'SAM';
  delete from public.number_series;
  perform test.check((select count(*) from public.number_series where prefix = 'SAM') = 0 and (select count(*) from public.number_series) >= 4, 'changes none and deletes none');
  perform test.expect_error($f$select public.next_order_number(test.id('pauto'), '2026-12-01')$f$, 'PT403', 'and asks for no purchase number');
  perform test.expect_error($f$select public.number_series_next(s, '2026-12-01') from public.number_series s$f$, '42501', 'the inner functions are closed');
end $$;
reset role;
select test.be('3');
do $$
begin
  perform test.check((select bool_and(document = 'purchase_order') from public.number_series), 'Pam sees the purchase series only');
  perform test.expect_error($f$select test.order(null, '2026-12-01', null, 'PAM-1')$f$, '42501', 'and still adds no sales order');
end $$;
reset role;
select test.be('4');
do $$
begin
  perform test.check((select count(*) from public.number_series) = 0, 'Nia sees nothing');
  perform test.expect_error($f$select public.next_order_number(test.id('auto'), '2026-12-01')$f$, 'PT403', 'and gets nothing');
end $$;
reset role;
select test.be('5');
do $$
begin
  perform test.check((select count(*) from public.number_series) = 0, 'nor does someone who is not staff');
  perform test.expect_error($f$select public.next_order_number(test.id('auto'), '2026-12-01')$f$, 'PT401', 'by any way');
end $$;
reset role;
set local role anon;
select test.expect_error('select * from public.number_series', '42501', 'anon cannot read the series');
select test.expect_error('select public.next_order_number(1, null)', '42501', 'nor ask for a number');
reset role;
rollback;
