-- Orders (20261218120000_orders.sql), checked against the real rules with synthetic people
-- and orders. Run by scripts/db/verify-local.sh; rolled back at the end.
--
-- People:
--   1 olive  Owner
--   2 sam    adds sales orders, sees and edits only their own
--   3 pam    purchase orders only
--   4 nia    staff without any permission
--   5 gus    signed in, but not staff
--   6 ada    may add sales orders and see their own, but not edit any
--   7 ed     sees and edits every sales order, deletes none
\set ON_ERROR_STOP on
begin;

create function test.uid(n text) returns uuid language sql as $$ select (format('f%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid $$;
insert into auth.users (id, email) select test.uid(n), 'orders' || n || '@example.invalid' from unnest(array['1', '2', '3', '4', '5', '6', '7']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  (test.uid('1'), 'Olive Owner', 'owner', null), (test.uid('2'), 'Sam Sales', 'staff', null), (test.uid('3'), 'Pam Purchase', 'staff', null),
  (test.uid('4'), 'Nia Nothing', 'staff', null), (test.uid('6'), 'Ada Adds', 'staff', null), (test.uid('7'), 'Ed Edits', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope)
select test.uid(v.n), v.key, 'grant', v.scope from (values
  ('2', 'sales_orders.view', 'own'), ('2', 'sales_orders.create', 'all'), ('2', 'sales_orders.edit', 'own'), ('2', 'sales_orders.delete', 'own'), ('2', 'clients.view', 'all'), ('2', 'items.view', 'all'),
  ('3', 'purchase_orders.view', 'all'), ('3', 'purchase_orders.create', 'all'), ('3', 'purchase_orders.edit', 'all'), ('3', 'purchase_orders.delete', 'all'), ('3', 'vendors.view', 'all'), ('3', 'items.view', 'all'),
  ('6', 'sales_orders.view', 'own'), ('6', 'sales_orders.create', 'all'), ('6', 'clients.view', 'all'),
  ('7', 'sales_orders.view', 'all'), ('7', 'sales_orders.edit', 'all'), ('7', 'clients.view', 'all')) as v (n, key, scope);
insert into auth.sessions (id, user_id) select (format('ffffffff-0000-4000-8000-00000000000%s', n))::uuid, test.uid(n) from unnest(array['1', '2', '3', '4', '5', '6', '7']) as n;
create function test.be(n text) returns void language sql as $$ select test.act_as(test.uid(n), (format('ffffffff-0000-4000-8000-00000000000%s', n))::uuid) $$;

-- Supabase grants these on storage.objects; the local stand-in does not.
grant select, insert, update, delete on storage.objects to authenticated, anon;

create table test.ids (name text primary key, id bigint);
grant select, insert, update, delete on test.ids to public;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;

insert into public.clients (company_name) values ('Order Client'), ('Other Client');
insert into test.ids select case company_name when 'Order Client' then 'client' else 'other' end, id from public.clients where company_name in ('Order Client', 'Other Client');
insert into public.vendors (company_name) values ('Order Vendor');
insert into public.vendor_addresses (vendor_id, address, city, state) select id, 'One Road', 'Mumbai', 'Maharashtra' from public.vendors where company_name = 'Order Vendor';
insert into test.ids select 'address', a.id from public.vendor_addresses a join public.vendors v on v.id = a.vendor_id where v.company_name = 'Order Vendor';
insert into public.ledgers (group_id, name) select g.id, v.name from (values ('Order Freight', 'income'), ('Order Discount', 'expense'), ('Order Bank', 'bank'), ('Order Loan', 'capital')) as v (name, code)
  join public.ledger_groups g on g.code = v.code;
insert into test.ids select lower(split_part(name, ' ', 2)), id from public.ledgers where name like 'Order %' and client_id is null and vendor_id is null;
insert into test.ids select 'party', id from public.ledgers where client_id = test.id('client');
insert into public.items (kind, name, group_id, unit_id, gst_type, gst_rate, hsn_code, income_ledger_id, expense_ledger_id)
select 'service', 'Order Board', (select id from public.item_groups where built_in), (select id from public.item_units where name = 'PIECES'), 'taxable', 18, '998361',
  (select id from public.ledgers where name = 'Sale'), (select id from public.ledgers where name = 'Purchase');
insert into test.ids select 'item', id from public.items where name = 'Order Board';

-- An order as the form sends it; `p` changes or adds columns.
create function test.head(p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('layout', 'item', 'gst_type', 'Intra-State', 'order_date', '2026-12-18', 'order_number', 'T-' || gen_random_uuid(), 'client_id', test.id('client')) || p $$;
create function test.line(p_price numeric, p_quantity numeric default 1, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('item_id', test.id('item'), 'quantity', p_quantity, 'unit_price', p_price, 'gst_kind', 'taxable', 'gst_rate', 18, 'hsn_code', '998361') || p $$;
create function test.charge(p_value numeric, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('kind', 'charge', 'ledger_id', test.id('freight'), 'value', p_value, 'is_percent', true, 'gst_rate', 18) || p $$;
create function test.adjust(p_value numeric, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('kind', 'adjustment', 'ledger_id', test.id('discount'), 'value', p_value, 'is_percent', true, 'base', 'taxable_and_gst') || p $$;
create function test.figures(p jsonb) returns text language sql immutable as $$
  select concat_ws(' ', p ->> 'sub_total', p ->> 'cgst_total', p ->> 'sgst_total', p ->> 'igst_total', p ->> 'cess_amount', p ->> 'adjustment_total', p ->> 'round_off', p ->> 'total') $$;
create function test.say(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'it succeeded'; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema test to public;

-- ── The figures, as HisabKitab shows them (tests/order-totals.test.js has the same) ──
select test.be('1');
do $$
declare
  v jsonb;
  v_two jsonb := jsonb_build_array(test.line(100.05), test.line(100.05));
begin
  v := public.save_order(null, 'sales_order', test.head(), v_two);
  perform test.check(test.figures(v) = '200.10 18.00 18.00 0.00 0.00 0.00 -0.10 236.00', 'two lines, tax rounded on each: ' || test.figures(v));
  perform test.check((v ->> 'tax_total')::numeric = 36 and v ->> 'company' = 'Order Client' and v ->> 'layout' = 'item' and v ->> 'created_by_id' = test.uid('1')::text, 'who and whose');
  perform test.check(v #>> '{lines,0,name}' = 'Order Board' and (v #>> '{lines,1,position}')::int = 2 and (v #>> '{lines,0,after_tax_amount}')::numeric = 118.05 and v #>> '{lines,0,gst_type}' = 'Intra-State', 'a line');
  v := public.save_order(null, 'sales_order', test.head(), jsonb_build_array(test.line(2076.27)));
  perform test.check(test.figures(v) = '2076.27 186.86 186.86 0.00 0.00 0.00 0.01 2450.00', 'half the tax on its own: ' || test.figures(v));
  v := public.save_order(null, 'sales_order', test.head(), v_two, jsonb_build_array(test.adjust(-10), test.charge(10)));
  perform test.check(test.figures(v) = '220.11 19.80 19.80 0.00 0.00 -25.97 0.26 234.00', 'a charge and something off: ' || test.figures(v));
  perform test.check(v #>> '{charges,0,kind}' = 'charge' and (v #>> '{charges,0,amount}')::numeric = 20.01 and v #>> '{charges,0,name}' = 'Order Freight' and v #>> '{charges,1,name}' = 'Order Discount', 'charges come first, with their names');
  v := public.save_order(null, 'sales_order', test.head('{"cess_typed": true, "cess_amount": 5, "round_typed": true, "round_off": 0.5}'), v_two, jsonb_build_array(test.charge(10), test.adjust(-10)));
  perform test.check(test.figures(v) = '220.11 19.80 19.80 0.00 5.00 -26.47 0.50 238.74', 'cess and rounding as typed: ' || test.figures(v));
  v := public.save_order(null, 'sales_order', test.head('{"price_with_tax": true}'), jsonb_build_array(test.line(100, 3)), jsonb_build_array(test.charge(10), test.adjust(-10)));
  perform test.check(test.figures(v) = '279.68 25.17 25.17 0.00 0.00 -33.00 -0.02 297.00', 'prices with tax: ' || test.figures(v));
  v := public.save_order(null, 'sales_order', test.head('{"gst_type": "Inter-State", "round_method": "none"}'), jsonb_build_array(test.line(2076.27, 1, '{"cess_rate": 12}')));
  perform test.check(test.figures(v) = '2076.27 0.00 0.00 373.73 249.15 0.00 0.00 2699.15', 'another state, and cess of the line: ' || test.figures(v));
  v := public.save_order(null, 'sales_order', test.head('{"gst_type": "Union Territory", "round_method": "up"}'), jsonb_build_array(test.line(100.05)));
  perform test.check((v ->> 'utgst_total')::numeric = 9 and (v ->> 'total')::numeric = 119, 'a union territory, rounded up');
  v := public.save_order(null, 'sales_order', test.head(), jsonb_build_array(test.line(1000)), jsonb_build_array(test.charge(100, '{"is_percent": false}'), test.adjust(10, '{"base": "gross"}'), test.adjust(10, '{"base": "taxable"}'), test.adjust(10)));
  perform test.check((select string_agg(c ->> 'amount', ' ') from jsonb_array_elements(v -> 'charges') as c) = '100.00 100.00 110.00 129.80', 'what a percentage is taken of');
  v := public.save_order(null, 'sales_order', test.head('{"layout": "account"}'), jsonb_build_array(jsonb_build_object('ledger_id', test.id('freight'), 'unit_price', 500, 'gst_kind', 'exempt', 'gst_rate', 18, 'quantity', 4)));
  perform test.check(test.figures(v) = '500.00 0.00 0.00 0.00 0.00 0.00 0.00 500.00' and v #>> '{lines,0,name}' = 'Order Freight' and v #> '{lines,0,quantity}' = 'null' and v #> '{lines,0,gst_rate}' = 'null', 'amounts only');
  -- Amounts sent along count for nothing.
  v := public.save_order(null, 'sales_order', test.head('{"total": 1, "sub_total": 1, "cancelled_at": "2026-01-01", "closed_at": "2026-01-01"}'), jsonb_build_array(test.line(100, 1, '{"taxable_amount": 1, "tax_amount": 0}')));
  perform test.check((v ->> 'total')::numeric = 118 and v -> 'cancelled_at' = 'null' and v -> 'closed_at' = 'null', 'the database works it out itself');
end $$;

-- ── What is refused ───────────────────────────────────────────────────────
do $$
declare
  v_line jsonb := jsonb_build_array(test.line(100));
  v jsonb;
begin
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"client_id": null}'), v_line)) = 'Choose the client.', 'a client is needed');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'purchase_order', test.head(), v_line)) = 'Choose the vendor and its address.', 'a vendor is needed');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"order_date": null}'), v_line)) = 'Enter the order date.', 'a date is needed');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), '[]')) = 'An order has between 1 and 200 lines.', 'a line is needed');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1, 0)))) = 'Line 1: enter the quantity.', 'no quantity of nothing');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1), test.line(null)))) = 'Line 2: enter the price.', 'a price is needed');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1, 1, '{"item_id": null, "name": "Typed"}')))) = 'Line 1: choose the item.', 'a new line has an item');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line('NaN')))) = 'Line 1: enter the price.', 'NaN is no price');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1, 'NaN')))) = 'Line 1: enter the quantity.', 'nor a quantity');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"layout": "account"}'), jsonb_build_array(test.line(1)))) = 'Line 1: choose the ledger.', 'an amount has a ledger');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L, %L)', 'sales_order', test.head(), v_line, jsonb_build_array(test.charge(1, jsonb_build_object('ledger_id', test.id('loan')))))) = 'Choose an income or expense ledger.', 'a charge is income or expense');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L, %L)', 'sales_order', test.head(), v_line, jsonb_build_array(test.adjust(1, jsonb_build_object('ledger_id', test.id('party')))))) = 'Choose an income or expense ledger.', 'no client as a ledger');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L, %L)', 'sales_order', test.head(), v_line, jsonb_build_array(test.adjust(-200)))) = 'The total cannot be less than zero.', 'nothing below zero');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L, %L)', 'sales_order', test.head(), v_line, jsonb_build_array(test.charge(-5))), '23514', 'a charge is not negative');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"round_typed": true, "round_off": 500}'), v_line)) = 'Rounding off changes the total by at most 100.', 'rounding is small');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(jsonb_build_object('bank_ledger_id', test.id('freight'))), v_line)) = 'Choose a bank account.', 'a bank is a bank');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1, 1, '{"hsn_code": "ABC"}'))), '23514', 'an HSN code has digits');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"valid_for": 0}'), v_line), '23514', 'validity from one');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head('{"party_gstin": "nope"}'), v_line), '23514', 'a GSTIN looks like one');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'invoice', test.head(), v_line), 'PT400', 'two kinds only');
  perform test.expect_error(format('select public.save_order(null, %L, null, %L)', 'sales_order', v_line), 'PT400', 'an order is needed');
  -- Nothing of a refused order stays.
  perform test.check(not exists (select 1 from public.salesorder where layout is null and company = 'Order Client'), 'all or nothing');
  v := public.save_order(null, 'sales_order', test.head('{"valid_for": 1, "valid_unit": "months", "order_date": "2026-01-31"}'), v_line);
  perform test.check(v ->> 'valid_until' = '2026-02-28', 'a month from the last of January');
  v := public.save_order(null, 'sales_order', test.head('{"valid_for": 15}'), v_line);
  perform test.check(v ->> 'valid_until' = '2027-01-02' and v ->> 'valid_unit' = 'days', 'fifteen days');
end $$;

-- ── Changing one ──────────────────────────────────────────────────────────
do $$
declare
  v jsonb;
  v_new jsonb;
  v_id bigint;
  v_request uuid := gen_random_uuid();
begin
  v := public.save_order(null, 'sales_order', test.head(jsonb_build_object('request_id', v_request, 'bank_ledger_id', test.id('bank'))), jsonb_build_array(test.line(100), test.line(200, 1, '{"type": "Media", "document_note": "Keep"}')), jsonb_build_array(test.charge(10)));
  v_id := (v ->> 'id')::bigint;
  insert into test.ids values ('order', v_id);
  perform test.check(v -> 'repeated' is null, 'the first time');
  v_new := public.save_order(null, 'sales_order', test.head(jsonb_build_object('request_id', v_request)), jsonb_build_array(test.line(999)));
  perform test.check((v_new ->> 'id')::bigint = v_id and (v_new ->> 'repeated')::boolean and (v_new ->> 'total') = (v ->> 'total'), 'the same form twice is one order');

  v_new := public.save_order(v_id, 'sales_order', v, jsonb_build_array(v #> '{lines,1}', test.line(50)));
  perform test.check(v_new #>> '{lines,0,id}' = v #>> '{lines,1,id}' and v_new #>> '{lines,0,document_note}' = 'Keep' and v_new #>> '{lines,0,type}' = 'Media', 'a line that stays keeps its id and its details');
  perform test.check(jsonb_array_length(v_new -> 'lines') = 2 and v_new -> 'charges' = '[]' and (v_new ->> 'total')::numeric = 295 and v_new ->> 'order_number' = v ->> 'order_number', 'what is left out goes');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', v_id, 'sales_order', v || '{"updated_at": "2026-01-01"}', v -> 'lines')) like 'Someone else changed this order%', 'nobody overwrites a colleague');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', v_id, 'purchase_order', v_new || jsonb_build_object('vendor_address_id', test.id('address')), v_new -> 'lines')) like 'This order was removed%', 'it stays the kind it is');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', v_id, 'sales_order', v_new, jsonb_build_array(v_new #> '{lines,0}' || '{"id": 999999}'))) like 'Someone else changed this order%', 'a line of nobody');
  v := public.save_order(null, 'sales_order', test.head(), jsonb_build_array(test.line(1)));
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', v_id, 'sales_order', v_new, jsonb_build_array(v #> '{lines,0}'))) like 'Someone else changed this order%', 'a line of another order');
  perform test.check((select count(*) from public.salesorderdocument where sales_order_id = v_id) = 2, 'and nothing was lost');
end $$;

-- ── Purchase orders ───────────────────────────────────────────────────────
select test.be('3');
do $$
declare
  v jsonb;
  v_so_line bigint;
  v_head jsonb := test.head(jsonb_build_object('client_id', null, 'vendor_address_id', test.id('address')));
begin
  v := public.save_order(null, 'purchase_order', v_head, jsonb_build_array(test.line(80)));
  insert into test.ids values ('po', (v ->> 'id')::bigint);
  perform test.check(v ->> 'company' = 'Order Vendor' and v #> '{lines,0,sales_order_id}' = 'null' and (v #>> '{lines,0,purchase_order_id}')::bigint = test.id('po'), 'without a sales order');
  perform test.check(test.say(format('select public.save_order(null, %L, %L, %L)', 'purchase_order', v_head || jsonb_build_object('sales_order_id', test.id('order')), jsonb_build_array(test.line(1)))) = 'The sales order was removed, or you may not see it.', 'not for an order one cannot see');
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1))), 'PT403', 'no sales orders');
  perform test.check(public.get_order(test.id('order')) is null, 'nor to look at one');
  perform test.check(public.order_choices('purchase_order') -> 'banks' = '[]' and public.order_choices('purchase_order') #> '{settings,title}' = '"Purchase order"', 'no bank accounts for a purchase');
  perform test.expect_error($f$select public.order_choices('sales_order')$f$, 'PT403', 'and not what belongs to sales');
end $$;
select test.be('1');
do $$
declare
  v jsonb;
  v_lines jsonb := public.get_order(test.id('order')) -> 'lines';
begin
  v := public.save_order(test.id('po'), 'purchase_order', public.get_order(test.id('po')) || jsonb_build_object('sales_order_id', test.id('order')),
    jsonb_build_array(public.get_order(test.id('po')) #> '{lines,0}' || jsonb_build_object('so_item_id', v_lines #> '{0,id}')));
  perform test.check((v #>> '{lines,0,sales_order_id}')::bigint = test.id('order') and v #> '{lines,0,so_item_id}' = v_lines #> '{0,id}', 'bought for a line of a sales order');
  perform test.check((select profit from public.purchaseorderdocuments where purchase_order_id = test.id('po')) = 120, 'and the margin is there');
  perform test.check(jsonb_array_length(public.get_order(test.id('order')) -> 'lines') = 2, 'the sales order does not list it');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', test.id('po'), 'purchase_order', v || jsonb_build_object('sales_order_id', null), v -> 'lines')) = 'Line 1: its sales order line belongs to another order.', 'a line needs its order');
  perform test.check(test.say(format('delete from public.salesorder where id = %s', test.id('order'))) like 'Purchase order % was made for this order%', 'a sales order something was bought for stays');
end $$;
-- Pam may not see the sales order, and still saves the purchase order as it is.
select test.be('3');
do $$
declare v jsonb := public.get_order(test.id('po'));
begin
  v := public.save_order(test.id('po'), 'purchase_order', v || jsonb_build_object('sales_order_id', test.id('order'), 'brand_name', 'Kite'), v -> 'lines');
  perform test.check(v ->> 'brand_name' = 'Kite' and (v #>> '{lines,0,sales_order_id}')::bigint = test.id('order') and v #> '{lines,0,so_item_id}' <> 'null', 'a link one cannot see is kept');
end $$;

-- ── Who may what ──────────────────────────────────────────────────────────
select test.be('2');
do $$
declare v jsonb;
begin
  v := public.save_order(null, 'sales_order', test.head(), jsonb_build_array(test.line(10)), jsonb_build_array(test.charge(10)));
  insert into test.ids values ('sams', (v ->> 'id')::bigint);
  perform test.check(jsonb_array_length(v -> 'charges') = 1 and (select count(*) from public.order_charges) = 1, 'Sam sees the charges of their own');
  perform test.check(public.get_order(test.id('order')) is null, 'and not the order of someone else');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', test.id('order'), 'sales_order', test.head(), jsonb_build_array(test.line(1)))) like 'This order was removed%', 'nor change it');
  perform test.check(public.set_order_state(array[test.id('order'), test.id('sams')], 'close') = array[test.id('sams')] and public.set_order_state(array[test.id('sams')], 'reopen') = array[test.id('sams')], 'closes only their own');
  insert into public.order_files (order_id, file_name, file_path, file_size, mime_type) values (test.id('sams'), 'a.pdf', 'order_files/' || test.id('sams') || '/a.pdf', 10, 'application/pdf');
  perform test.expect_error(format('insert into public.order_files (order_id, file_name, file_path, file_size, mime_type) values (%s, %L, %L, 10, %L)', test.id('order'), 'a.pdf', 'order_files/' || test.id('order') || '/a.pdf', 'application/pdf'), '42501', 'no file on the order of someone else');
  perform test.expect_error(format('insert into public.order_files (order_id, file_name, file_path, file_size, mime_type) values (%s, %L, %L, 10, %L)', test.id('sams'), 'a.pdf', 'order_files/1/b.pdf', 'application/pdf'), '23514', 'nor into another folder');
  perform test.expect_error(format('insert into public.order_files (order_id, file_name, file_path, file_size, mime_type) values (%s, %L, %L, 3000000, %L)', test.id('sams'), 'b.pdf', 'order_files/' || test.id('sams') || '/b.pdf', 'application/pdf'), '23514', 'nor above 2 MB');
  insert into storage.objects (bucket_id, name) values ('Dikho', 'order_files/' || test.id('sams') || '/a.pdf');
  perform test.expect_error(format('insert into storage.objects (bucket_id, name) values (%L, %L)', 'Dikho', 'order_files/' || test.id('order') || '/a.pdf'), '42501', 'Storage says the same');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'order_files/999999/a.pdf')$f$, '42501', 'and knows which orders there are');
  perform test.expect_error(format('insert into public.order_charges (order_id, kind, position, ledger_id, name, value, amount) values (%s, %L, 1, %s, %L, 1, 1)', test.id('sams'), 'charge', test.id('freight'), 'x'), 'PT400', 'charges only with their order');
  perform test.expect_error(format('delete from public.order_charges where order_id = %s', test.id('sams')), 'PT400', 'nor are they taken away alone');
  perform test.check(public.order_choices('sales_order') #>> '{banks,0,name}' is not null, 'the bank accounts to print');
  perform test.check(not exists (select 1 from jsonb_array_elements(public.order_choices('sales_order') -> 'ledgers') as l where (l ->> 'id')::bigint = test.id('party')), 'no clients among the ledgers');
  update public.order_settings set terms = 'x' where document = 'sales_order';
  perform test.check((select terms from public.order_settings where document = 'sales_order') = '', 'the terms are not theirs to change');
end $$;
-- Ada only adds: one step, so nothing has to be changed afterwards.
select test.be('6');
do $$
declare v jsonb;
begin
  v := public.save_order(null, 'sales_order', test.head(), jsonb_build_array(test.line(10)), jsonb_build_array(test.charge(10)));
  perform test.check((v ->> 'total')::numeric = 13 and jsonb_array_length(v -> 'lines') = 1 and jsonb_array_length(v -> 'charges') = 1, 'whoever may only add can');
  perform test.expect_error(format('select public.save_order(%s, %L, %L, %L)', v ->> 'id', 'sales_order', v, v -> 'lines'), 'PT403', 'but not change it');
  perform test.check(public.set_order_state(array[(v ->> 'id')::bigint], 'cancel') = '{}', 'nor cancel it');
end $$;
select test.be('7');
do $$
begin
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1))), 'PT403', 'whoever edits need not add');
  perform test.check(public.get_order(test.id('order')) is not null, 'Ed sees them all');
  delete from public.salesorder where id = test.id('sams');
  perform test.check(public.get_order(test.id('sams')) is not null, 'and deletes none');
end $$;
select test.be('4');
do $$
begin
  perform test.expect_error(format('select public.save_order(null, %L, %L, %L)', 'sales_order', test.head(), jsonb_build_array(test.line(1))), 'PT403', 'no permission, no order');
  perform test.check((select count(*) from public.order_charges) = 0 and (select count(*) from public.order_files) = 0 and (select count(*) from public.order_settings) = 0, 'and nothing to see');
  perform test.expect_error($f$select public.order_choices('sales_order')$f$, 'PT403', 'nor to choose from');
end $$;
select test.be('5');
do $$
begin
  perform test.expect_error($f$select public.order_choices('sales_order')$f$, 'PT401', 'staff only');
  perform test.expect_error($f$select public.set_order_state(array[1::bigint], 'close')$f$, 'PT401', 'staff only here too');
  perform test.check(not public.can_use_order(test.id('order'), 'view') and (select count(*) from public.order_charges) = 0, 'and not a word about an order');
end $$;
select test.act_as_anon();
select test.expect_error($f$select public.order_choices('sales_order')$f$, '42501', 'not without signing in');
select test.expect_error($f$select public.get_order(1)$f$, '42501', 'nor an order');
reset role;

-- ── Android 1.1.1 and older orders: straight into the tables ──────────────
select test.be('1');
do $$
declare
  v_id bigint;
  v_line bigint;
  v jsonb;
  v_before public.salesorder;
begin
  insert into public.salesorder (company, order_number, order_date, sub_total, tax_total, total, layout, cancelled_at, round_off)
  values ('order  CLIENT', 'A-1', '2026-12-18', 100, 18, 118, 'item', now(), 7) returning id into v_id;
  insert into public.salesorderdocument (sales_order_id, name, taxable_amount, cgst_amount, sgst_amount, tax_amount, after_tax_amount, gst_type, item_id, quantity)
  values (v_id, 'Typed line', 100, 9, 9, 18, 118, 'Intra-State', test.id('item'), 5) returning id into v_line;
  select * into v_before from public.salesorder where id = v_id;
  perform test.check(v_before.total = 118 and v_before.layout is null and v_before.cancelled_at is null and v_before.round_off = 0 and v_before.client_id = test.id('client'), 'as before, and the client is found by name');
  perform test.check((select item_id is null and quantity is null from public.salesorderdocument where id = v_line), 'without details only the dashboard writes');
  update public.salesorderdocument set taxable_amount = 200, cgst_amount = 18, sgst_amount = 18, tax_amount = 36, after_tax_amount = 236 where id = v_line;
  update public.salesorder set sub_total = 200, tax_total = 36, total = 236, company = 'Other Client' where id = v_id;
  perform test.check((select total = 236 and client_id = test.id('other') from public.salesorder where id = v_id), 'and changes as before');

  -- Opened in the new form and saved, it is a new one, and its line needs no item.
  v := public.get_order(v_id);
  v := public.save_order(v_id, 'sales_order', v || '{"layout": "item", "gst_type": "Intra-State", "round_method": "none"}',
    jsonb_build_array(v #> '{lines,0}' || '{"quantity": 1, "unit_price": 200, "gst_kind": "taxable", "gst_rate": 18, "name": "Typed better"}'));
  perform test.check(v ->> 'layout' = 'item' and (v ->> 'total')::numeric = 236 and v #>> '{lines,0,name}' = 'Typed better' and v ->> 'company' = 'Other Client', 'an old order becomes a new one');

  -- From here Android may change what is not money.
  update public.salesorder set sub_total = 1, tax_total = 1, total = 2, brand_name = 'Kite', round_off = 3, client_id = null where id = v_id;
  perform test.check((select total = 236 and sub_total = 200 and round_off = 0 and brand_name = 'Kite' and client_id = test.id('other') from public.salesorder where id = v_id), 'the totals stay, the brand changes');
  update public.salesorderdocument set document_note = 'From the phone', quantity = 9 where id = v_line;
  perform test.check((select document_note = 'From the phone' and quantity = 1 from public.salesorderdocument where id = v_line), 'a note too');
  perform test.expect_error(format('update public.salesorderdocument set taxable_amount = 1 where id = %s', v_line), 'PT409', 'but no amount');
  perform test.expect_error(format('delete from public.salesorderdocument where id = %s', v_line), 'PT409', 'no line is taken away');
  perform test.expect_error(format('insert into public.salesorderdocument (sales_order_id, name) values (%s, %L)', v_id, 'x'), 'PT409', 'and none added');
  perform test.expect_error(format('update public.salesorder set company = %L where id = %s', 'Order Client', v_id), 'PT409', 'nor the client');
  insert into test.ids values ('android', v_id);
end $$;

-- ── Closing, cancelling, deleting ─────────────────────────────────────────
do $$
declare
  v_id bigint := test.id('android');
  v jsonb;
begin
  perform test.check(public.set_order_state(array[v_id], 'reopen') = '{}', 'an open order is not reopened');
  perform test.check(public.set_order_state(array[v_id], 'close') = array[v_id] and public.set_order_state(array[v_id], 'close') = '{}', 'closed once');
  v := public.get_order(v_id);
  perform test.check(v ->> 'closed_by' = test.uid('1')::text, 'and by whom');
  perform test.check(test.say(format('select public.save_order(%s, %L, %L, %L)', v_id, 'sales_order', v, v -> 'lines')) = 'This order is closed, so it cannot be changed.', 'a closed order stays');
  perform test.expect_error(format('update public.salesorder set brand_name = %L where id = %s', 'x', v_id), 'PT409', 'for Android too');
  perform test.expect_error(format('update public.salesorderdocument set document_note = %L where sales_order_id = %s', 'x', v_id), 'PT409', 'with its lines');
  perform test.check(public.set_order_state(array[v_id], 'cancel') = array[v_id], 'a closed order can be cancelled');
  v := public.get_order(v_id);
  perform test.check(v ->> 'order_status' = 'Cancelled' and v -> 'closed_at' = 'null' and jsonb_array_length(v -> 'lines') = 1, 'it keeps what was in it');
  perform test.check(public.set_order_state(array[v_id], 'reopen') = '{}' and public.set_order_state(array[v_id], 'close') = '{}', 'and that is the end');
  perform test.expect_error(format('select public.set_order_state(array[%s::bigint], %L)', v_id, 'burn'), 'PT400', 'three states');
  delete from public.salesorder where id = v_id;
  perform test.check(not exists (select 1 from public.salesorderdocument where sales_order_id = v_id), 'only deleting is left');

  delete from public.salesorder where id = test.id('po');
  perform test.check(not exists (select 1 from public.salesorderdocument where purchase_order_id = test.id('po')) and jsonb_array_length(public.get_order(test.id('order')) -> 'lines') = 2, 'a purchase order takes its own lines along');
  perform test.expect_error(format('delete from public.items where id = %s', test.id('item')), 'PT409', 'an item in use stays');
  perform test.expect_error(format('delete from public.ledgers where id = %s', test.id('bank')), 'PT409', 'a bank account in use too');
  perform test.expect_error(format('delete from public.ledgers where id = %s', test.id('freight')), 'PT409', 'and the ledger of a charge');
  update public.clients set company_name = 'Renamed Client' where id = test.id('client');
  perform test.check(test.say(format('delete from public.clients where id = %s', test.id('client'))) like 'This client has sales orders%', 'a client with orders stays, whatever its name now');
  perform test.check((public.get_order(test.id('order')) ->> 'company') = 'Order Client', 'and the order keeps the name of the day');
end $$;

-- Files: Sam deletes the order, and then what it left behind.
select test.be('3');
delete from storage.objects where name = 'order_files/' || test.id('sams') || '/a.pdf';
select test.be('2');
do $$
declare v_name text := 'order_files/' || test.id('sams') || '/a.pdf';
begin
  perform test.check(exists (select 1 from storage.objects where name = v_name), 'nobody removes a file that is in use');
  delete from public.salesorder where id = test.id('sams');
  perform test.check(not exists (select 1 from public.order_files) and not exists (select 1 from public.order_charges), 'files and charges go with the order');
  delete from storage.objects where name = v_name;
end $$;
reset role;
select test.check(not exists (select 1 from storage.objects where name like 'order_files/%'), 'and then the file itself');

-- ── Settings ──────────────────────────────────────────────────────────────
select test.be('1');
do $$
begin
  update public.order_settings set terms = 'Pay on time.', title = 'Pro-forma', bank_ledger_id = test.id('bank') where document = 'sales_order';
  perform test.check(public.order_choices('sales_order') #>> '{settings,terms}' = 'Pay on time.', 'the terms a new order starts with');
  perform test.check(public.order_choices('sales_order') #> '{company,id}' is null, 'no ids of the company');
  perform test.expect_error(format('update public.order_settings set bank_ledger_id = %s where document = %L', test.id('freight'), 'sales_order'), 'PT400', 'only a bank account');
  perform test.expect_error($f$insert into public.order_settings (document, title) values ('invoice', 'x')$f$, '42501', 'two rows and no more');
end $$;
reset role;
select test.check((select count(*) from public.audit_log where event_type = 'settings.orders') = 1, 'and who changed them');
rollback;
