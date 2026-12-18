-- Units, item groups and items (20261217210000_items.sql), checked against the real
-- functions and row rules with synthetic people and items. Run by
-- scripts/db/verify-local.sh; everything is rolled back at the end.
--
-- People:
--   owner   Owner (holds every business permission)         e1111111-...
--   fay     staff on the Finance template                   e2222222-...
--   ada     staff: items view and create only               e3333333-...
--   joe     staff: items view only                          e4444444-...
--   nia     staff: no permission at all                     e5555555-...
--   gus     signed in, but not staff                        e6666666-...
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email)
select (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, 'item' || n || '@example.invalid'
from unnest(array['1', '2', '3', '4', '5', '6']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  ('e1111111-1111-4111-8111-111111111111', 'Olive Owner', 'owner', null),
  ('e2222222-2222-4222-8222-222222222222', 'Fay Finance', 'staff', (select id from public.permission_templates where key = 'finance')),
  ('e3333333-3333-4333-8333-333333333333', 'Ada Adds', 'staff', null),
  ('e4444444-4444-4444-8444-444444444444', 'Joe Reader', 'staff', null),
  ('e5555555-5555-4555-8555-555555555555', 'Nia Nothing', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope) values
  ('e3333333-3333-4333-8333-333333333333', 'items.view', 'grant', 'all'),
  ('e3333333-3333-4333-8333-333333333333', 'items.create', 'grant', 'all'),
  ('e4444444-4444-4444-8444-444444444444', 'items.view', 'grant', 'all');
insert into auth.sessions (id, user_id)
select (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid, (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid
from unnest(array['1', '2', '3', '4', '5', '6']) as n;

create function test.be(n text) returns void language sql as $$
  select test.act_as((format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid, (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid) $$;
create table test.ids (name text primary key, id bigint);
grant select, insert, update on test.ids to public;
insert into test.ids select 'sale', id from public.ledgers where name = 'Sale';
insert into test.ids select 'purchase', id from public.ledgers where name = 'Purchase';
insert into test.ids select 'pcs', id from public.item_units where name = 'PIECES';
insert into test.ids select 'bag', id from public.item_units where name = 'BAGS';
insert into test.ids select 'days', id from public.item_units where name = 'DAYS';
insert into test.ids select 'default', id from public.item_groups where built_in;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;
-- An item with what every item needs, and `p_more` on top.
create function test.item(p_name text, p_more jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('name', p_name, 'kind', 'goods', 'group_id', test.id('default'), 'unit_id', test.id('pcs'),
    'income_ledger_id', test.id('sale'), 'expense_ledger_id', test.id('purchase'), 'gst_type', 'taxable', 'gst_rate', 18) || p_more $$;
create function test.two_units(p_first numeric, p_second numeric) returns jsonb language sql stable as $$
  select jsonb_build_object('second_unit_id', test.id('bag'), 'unit_parts', p_first, 'second_unit_parts', p_second) $$;
create function test.say(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'it succeeded'; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema test to public;

-- ── What is there from the start ──────────────────────────────────────────
do $$
begin
  perform test.check((select count(*) from public.item_units where built_in) = 54, 'all 54 standard units are there');
  perform test.check((select string_agg(u.name, ',' order by u.name) from public.item_units u join public.item_units o on o.id = u.gst_unit_id where o.name = 'OTHERS') = 'DAYS,FEETS,HOURS,MONTH,WEEK', 'five of them are OTHERS for GST');
  perform test.check((select g.code from public.ledgers l join public.ledger_groups g on g.id = l.group_id where l.id = test.id('sale')) = 'income'
    and (select g.code from public.ledgers l join public.ledger_groups g on g.id = l.group_id where l.id = test.id('purchase')) = 'expense', 'and the ledgers Sale and Purchase');
  perform test.check((select string_agg(t.key || ':' || n.keys, ' ' order by t.key) from public.permission_templates t
    join lateral (select string_agg(substr(p.permission_key, 7), ',' order by p.permission_key) as keys from public.template_permissions p where p.template_id = t.id and p.permission_key like 'items.%') n on n.keys is not null)
    = 'administrator:create,delete,edit,export,view finance:create,edit,export,view management:export,view operations:view procurement:view sales_executive:view sales_manager:view', 'who gets which permission');
end
$$;

-- ── Units and groups ──────────────────────────────────────────────────────
select test.be('2');
insert into public.item_units (name, code, gst_unit_id) values ('  Ad   Slots ', ' slot ', test.id('pcs'));
insert into public.item_groups (name, parent_id) values ('Outdoor', test.id('default'));
insert into public.item_groups (name, parent_id) select 'Hoardings', id from public.item_groups where name = 'Outdoor';
insert into test.ids select 'slots', id from public.item_units where name = 'Ad Slots';
insert into test.ids select lower(name), id from public.item_groups where not built_in;
do $$
begin
  perform test.check((select code from public.item_units where id = test.id('slots')) = 'SLOT', 'a unit is tidied as it is saved');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('pieces', 'P', test.id('pcs'))$f$, 'PT409', 'a unit name is used once');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('', 'P', test.id('pcs'))$f$, 'PT400', 'a unit needs a name');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('Spots', ' ', test.id('pcs'))$f$, 'PT400', 'and a code');
  perform test.expect_error($f$insert into public.item_units (name, code) values ('Spots', 'SP')$f$, 'PT400', 'and a standard unit');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('Spots', 'SP', test.id('slots'))$f$, 'PT400', 'not one of our own');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('Spots', 'SP', test.id('days'))$f$, 'PT400', 'nor one that is itself reported as another');
  perform test.expect_error($f$insert into public.item_units (name, code, built_in) values ('Fake', 'F', true)$f$, '42501', 'nobody can make a built-in unit');
  perform test.expect_error($f$update public.item_units set name = 'Bits' where id = test.id('pcs')$f$, 'PT403', 'a built-in unit cannot be changed');
  update public.item_units set name = 'Ad slots a day' where id = test.id('slots');

  perform test.expect_error($f$insert into public.item_groups (name, parent_id) values ('OUTDOOR', test.id('default'))$f$, 'PT409', 'a group name is used once');
  perform test.expect_error($f$insert into public.item_groups (name) values ('Loose')$f$, 'PT400', 'a group needs a parent');
  perform test.expect_error($f$insert into public.item_groups (name, built_in) values ('Fake', true)$f$, '42501', 'nobody can make a built-in group');
  perform test.expect_error($f$update public.item_groups set name = 'Other' where id = test.id('default')$f$, 'PT403', 'the built-in group cannot be changed');
  perform test.expect_error($f$update public.item_groups set parent_id = test.id('hoardings') where id = test.id('outdoor')$f$, 'PT400', 'a group cannot go inside itself');
  delete from public.item_groups where id = test.id('hoardings');
  delete from public.item_units where id = test.id('slots');
  perform test.check((select count(*) from public.item_groups where not built_in) = 2 and exists (select 1 from public.item_units where id = test.id('slots')), 'Finance cannot delete units or groups');
end
$$;

-- ── Items ─────────────────────────────────────────────────────────────────
do $$
declare v jsonb;
begin
  v := public.save_item(null, test.item('  Flex   Banner ', test.two_units(1, 10) || jsonb_build_object('group_id', test.id('hoardings'), 'sku', ' FB-1 ', 'hsn_code', '4911',
    'cess_rate', 1.5, 'reorder_level', 5, 'reorder_in_second', true, 'opening_quantity', 12.5, 'opening_rate', 80, 'second_prices_worked_out', true)),
    '[{"mrp":150,"mrp_discount":15,"sale_price":100,"sale_discount":5,"sale_discount_percent":true,"purchase_price":33.333}]');
  insert into test.ids select 'banner', (v ->> 'id')::bigint;
  perform test.check(v ->> 'name' = 'Flex Banner' and v ->> 'sku' = 'FB-1', 'names are tidied');
  perform test.check(jsonb_array_length(v -> 'item_prices') = 2 and (v -> 'item_prices' -> 1 ->> 'mrp')::numeric = 15 and (v -> 'item_prices' -> 1 ->> 'mrp_discount')::numeric = 1.5
    and (v -> 'item_prices' -> 1 ->> 'sale_price')::numeric = 10 and (v -> 'item_prices' -> 1 ->> 'purchase_price')::numeric = 3.33, 'the second unit costs a tenth, rounded to two decimals');
  perform test.check((v -> 'item_prices' -> 1 ->> 'sale_discount')::numeric = 5 and (v -> 'item_prices' -> 1 ->> 'sale_discount_percent')::boolean, 'five percent stays five percent');

  v := public.save_item(test.id('banner'), test.item('Flex Banner', test.two_units(1, 4) || '{"second_prices_worked_out":true}'));
  perform test.check((v -> 'item_prices' -> 0 ->> 'sale_price')::numeric = 100 and (v -> 'item_prices' -> 1 ->> 'sale_price')::numeric = 25, 'without prices they stay, and the second follows the new conversion');
  v := public.save_item(test.id('banner'), test.item('Flex Banner', test.two_units(1, 4)), '[{"sale_price":100},{"second_unit":true,"sale_price":30}]');
  perform test.check((v -> 'item_prices' -> 1 ->> 'sale_price')::numeric = 30, 'a second price can be typed instead');
  v := public.save_item(test.id('banner'), test.item('Flex Banner', '{"income_in_second":true,"opening_in_second":true,"opening_quantity":1}'));
  perform test.check(jsonb_array_length(v -> 'item_prices') = 1 and v ->> 'unit_parts' is null and not (v ->> 'income_in_second')::boolean and not (v ->> 'opening_in_second')::boolean, 'without a second unit nothing is left of it');

  v := public.save_item(null, test.item('Media planning', '{"kind":"service","hsn_code":"998361","sku":"X","reorder_level":3,"opening_quantity":3,"opening_rate":3}'), '[{"mrp":5,"sale_price":1000}]');
  insert into test.ids select 'planning', (v ->> 'id')::bigint;
  perform test.check(num_nonnulls(v ->> 'sku', v ->> 'reorder_level', v ->> 'opening_quantity', v ->> 'opening_rate', v -> 'item_prices' -> 0 ->> 'mrp') = 0, 'a service has no stock, SKU or MRP');
  v := public.save_item(null, test.item('Deposit', '{"gst_applicable":false,"hsn_code":"99","cess_rate":2,"reverse_charge":true}'));
  perform test.check(num_nonnulls(v ->> 'gst_type', v ->> 'gst_rate', v ->> 'hsn_code', v ->> 'cess_rate') = 0 and not (v ->> 'reverse_charge')::boolean, 'an item without GST has nothing of it');
  v := public.save_item(null, test.item('Books', '{"gst_type":"exempt"}'));
  perform test.check(v ->> 'gst_rate' is null, 'an exempt item has no rate');

  perform test.expect_error($f$select public.save_item(null, test.item('flex banner'))$f$, 'PT409', 'an item name is used once');
  perform public.save_item(test.id('banner'), test.item('FLEX Banner', '{"sku":"FB-1"}'));
  perform test.check(test.say($f$select public.save_item(null, test.item('Other', '{"sku":"fb-1"}'))$f$) = 'Another item already has this SKU.', 'so is a SKU');
  perform test.expect_error($f$select public.save_item(null, test.item(' '))$f$, 'PT400', 'an item needs a name');
  perform test.expect_error($f$select public.save_item(null, test.item(repeat('x', 1001)))$f$, '23514', 'of at most 1000 characters');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"unit_id":null}'))$f$, '23502', 'a unit');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"group_id":null}'))$f$, '23502', 'a group');
  perform test.expect_error($f$select public.save_item(null, test.item('A', jsonb_build_object('income_ledger_id', test.id('purchase'))))$f$, 'PT400', 'an income ledger');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"expense_ledger_id":null}'))$f$, 'PT400', 'an expense ledger');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"gst_type":null}'))$f$, '23514', 'and a GST rate, unless GST does not apply');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"gst_rate":null}'))$f$, '23514', 'a taxable item has a rate');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"gst_rate":101}'))$f$, '23514', 'of at most 100');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"hsn_code":"12AB"}'))$f$, '23514', 'an HSN code has digits');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"opening_quantity":"NaN"}'))$f$, '23514', 'a quantity is a number');
  perform test.expect_error($f$select public.save_item(null, test.item('A', '{"opening_quantity":-1}'))$f$, '23514', 'and not below zero');
  perform test.expect_error($f$select public.save_item(null, test.item('A', test.two_units(1, 0)))$f$, '23514', 'a conversion is above zero');
  perform test.expect_error($f$select public.save_item(null, test.item('A', test.two_units(1, null)))$f$, '23514', 'and has both sides');
  perform test.expect_error($f$select public.save_item(null, test.item('A', test.two_units(1, 2) || jsonb_build_object('second_unit_id', test.id('pcs'))))$f$, '23514', 'the two units differ');
  perform test.expect_error($f$select public.save_item(null, test.item('A'), '[{"sale_price":-1}]')$f$, '23514', 'a price is not below zero');
  perform test.expect_error($f$select public.save_item(null, test.item('A'), '[{"sale_discount":101,"sale_discount_percent":true}]')$f$, '23514', 'nor a discount above 100 percent');
  perform test.expect_error($f$select public.save_item(null, test.item('A'), '[{"sale_price":1},{"sale_price":2}]')$f$, 'PT400', 'one set of prices for each unit');
  perform test.expect_error($f$select public.save_item(null, '[]')$f$, 'PT400', 'an item is an object');
  perform test.expect_error($f$select public.save_item(987654321, test.item('A'))$f$, 'PT404', 'an item that is gone cannot be saved');
  perform test.check(not exists (select 1 from public.items where name in ('A', 'Other')), 'nothing is left of an item that was refused');
  update public.items set active = false where id = test.id('planning');
  perform test.check(not (select active from public.items where id = test.id('planning')), 'the switch in the list works');
  delete from public.items where id = test.id('planning');
  perform test.check(exists (select 1 from public.items where id = test.id('planning')), 'Finance cannot delete items');
end
$$;

-- ── Images ────────────────────────────────────────────────────────────────
reset role;
create function test.image(p_item bigint, p_file text, p_main boolean default false, p_type text default 'image/png') returns void language sql as $$
  insert into public.item_images (item_id, is_main, file_name, file_path, file_size, mime_type) values (p_item, p_main, p_file, 'items_images/' || test.id('banner') || '/' || p_file, 10, p_type) $$;
grant execute on function test.image(bigint, text, boolean, text) to public;
-- Supabase grants these on storage.objects; the local stand-in does not.
grant select, insert, update, delete on storage.objects to authenticated, anon;
insert into storage.buckets (id, name) values ('Dikho', 'Dikho') on conflict (id) do nothing;
select test.be('2');
do $$
begin
  insert into storage.objects (bucket_id, name) values ('Dikho', 'items_images/' || test.id('banner') || '/a.png');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'items_images/987654321/a.png')$f$, '42501', 'no file for an item that is not there');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'items_images/a.png')$f$, '42501', 'nor outside an item''s folder');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'items_images/' || test.id('banner') || '/x/a.png')$f$, '42501', 'nor below it');
  perform test.image(test.id('banner'), 'main.png', true);
  perform test.image(test.id('banner'), n || '.png') from generate_series(1, 4) n;
  perform test.expect_error($f$select test.image(test.id('banner'), 'main2.png', true)$f$, 'PT409', 'one main image');
  perform test.expect_error($f$select test.image(test.id('banner'), '5.png')$f$, 'PT409', 'and four more');
  perform test.expect_error($f$select test.image(test.id('planning'), '6.png')$f$, '23514', 'an image points into its own item''s folder');
  perform test.expect_error($f$select test.image(test.id('banner'), 'x.svg', false, 'image/svg+xml')$f$, 'PT409', 'the limit comes first');
  delete from public.item_images where file_name = '4.png';
  perform test.expect_error($f$select test.image(test.id('banner'), 'x.svg', false, 'image/svg+xml')$f$, '23514', 'no SVG');
  perform test.expect_error($f$insert into public.item_images (item_id, file_name, file_path, file_size, mime_type, uploaded_by) values (test.id('banner'), 'y.png', 'items_images/' || test.id('banner') || '/y.png', 1, 'image/png', 'e1111111-1111-4111-8111-111111111111')$f$, '42501', 'in one''s own name only');
  perform test.expect_error($f$update public.item_images set file_name = 'z'$f$, '42501', 'and never rewritten');
end
$$;
reset role;

-- ── What is in use stays ──────────────────────────────────────────────────
select test.be('1');
do $$
begin
  perform public.save_item(test.id('banner'), test.item('Flex Banner', jsonb_build_object('group_id', test.id('hoardings'), 'unit_id', test.id('slots'))));
  perform test.expect_error($f$delete from public.item_units where id = test.id('slots')$f$, 'PT409', 'a unit that items use');
  perform test.expect_error($f$delete from public.item_units where id = test.id('pcs')$f$, 'PT403', 'a built-in unit');
  perform test.expect_error($f$delete from public.item_groups where id = test.id('hoardings')$f$, 'PT409', 'a group with items');
  perform test.expect_error($f$delete from public.item_groups where id = test.id('outdoor')$f$, 'PT409', 'a group with groups');
  perform test.expect_error($f$delete from public.item_groups where id = test.id('default')$f$, 'PT403', 'the built-in group');
  perform test.check(test.say($f$delete from public.ledgers where id = test.id('sale')$f$) = 'This ledger is used by items, so it cannot be deleted. Make it inactive instead.', 'a ledger that items use');
  perform test.expect_error($f$update public.ledgers set group_id = (select id from public.ledger_groups where code = 'expense') where id = test.id('sale')$f$, 'PT409', 'and it stays an income ledger');
  update public.ledgers set name = 'Sales' where id = test.id('sale');
  insert into public.ledgers (group_id, name) select id, 'Not used' from public.ledger_groups where code = 'income';
  update public.ledgers set group_id = (select id from public.ledger_groups where code = 'expense') where name = 'Not used';
  delete from public.ledgers where name = 'Not used';
  perform test.check(not exists (select 1 from public.ledgers where name = 'Not used'), 'a ledger that no item uses moves and goes as before');

  delete from public.items where id = test.id('banner');
  perform test.check(not exists (select 1 from public.item_prices where item_id = test.id('banner')) and not exists (select 1 from public.item_images), 'an item takes its prices and images along');
  delete from public.item_units where id = test.id('slots');
  delete from public.item_groups where id = test.id('hoardings');
  perform test.check(not exists (select 1 from public.item_units where id = test.id('slots')) and not exists (select 1 from public.item_groups where id = test.id('hoardings')), 'what is no longer used can go');
end
$$;
reset role;

-- ── Who sees what ─────────────────────────────────────────────────────────
select test.be('3');
do $$
declare v jsonb := public.save_item(null, test.item('Standee'), '[{"sale_price":900}]');
begin
  insert into test.ids select 'standee', (v ->> 'id')::bigint;
  perform test.check((v -> 'item_prices' -> 0 ->> 'sale_price')::numeric = 900, 'whoever may only add can save a new item with prices');
  perform test.expect_error($f$select public.save_item(test.id('standee'), test.item('Standee 2'))$f$, 'PT403', 'and change none');
  update public.item_prices set sale_price = 1;
  perform test.check((select min(sale_price) from public.item_prices) > 1, 'nor the prices');
end
$$;
reset role;
select test.be('4');
do $$
begin
  perform test.check((select count(*) from public.items) > 0 and (select count(*) from public.item_prices) > 0, 'items.view opens items and prices');
  perform test.check((select count(*) from public.item_ledgers() where name in ('Sales', 'Purchase')) = 2 and (select count(*) from public.ledgers) = 0, 'and the names of income and expense ledgers, not the ledgers');
  perform test.check((select count(*) from public.item_ledgers() where nature not in ('income', 'expense')) = 0, 'and no other names');
  perform test.expect_error($f$select public.save_item(null, test.item('Mine'))$f$, 'PT403', 'but adds none');
  perform test.expect_error($f$insert into public.item_groups (name, parent_id) values ('Mine', test.id('default'))$f$, '42501', 'no groups');
  perform test.expect_error($f$insert into public.item_units (name, code, gst_unit_id) values ('Mine', 'M', test.id('pcs'))$f$, '42501', 'no units');
  perform test.expect_error($f$insert into public.item_prices (item_id, second_unit) values (test.id('standee'), true)$f$, '42501', 'no prices');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'items_images/' || test.id('standee') || '/a.png')$f$, '42501', 'no files');
  update public.items set name = 'Hijacked';
  delete from public.items;
  perform test.check(not exists (select 1 from public.items where name = 'Hijacked') and exists (select 1 from public.items), 'and changes and deletes none');
  perform test.check((select count(*) from storage.objects where name like 'items_images/%') = 1, 'but sees the files');
end
$$;
reset role;
select test.be('5');
do $$
begin
  perform test.check((select count(*) from public.items) + (select count(*) from public.item_prices) + (select count(*) from public.item_units) + (select count(*) from public.item_groups) + (select count(*) from storage.objects where name like 'items_images/%') = 0, 'staff without permissions see nothing');
  perform test.expect_error('select * from public.item_ledgers()', 'PT403', 'and no ledger names');
end
$$;
reset role;
select test.be('6');
do $$
begin
  perform test.check((select count(*) from public.items) + (select count(*) from public.item_units) + (select count(*) from public.item_groups) = 0, 'someone who is not staff sees nothing');
  perform test.expect_error('select * from public.item_ledgers()', 'PT401', 'no ledger names');
  perform test.expect_error($f$select public.save_item(null, test.item('Mine'))$f$, 'PT403', 'and adds nothing');
end
$$;
reset role;
select test.act_as_anon();
do $$
declare t text;
begin
  foreach t in array array['item_units', 'item_groups', 'items', 'item_prices', 'item_images'] loop
    perform test.expect_error('select 1 from public.' || t, '42501', 'the public cannot read ' || t);
  end loop;
  perform test.expect_error('select * from public.item_ledgers()', '42501', 'nor ledger names');
  perform test.expect_error($f$select public.save_item(null, '{}')$f$, '42501', 'nor write items');
end
$$;
reset role;

rollback;
