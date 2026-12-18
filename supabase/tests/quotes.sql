-- Estimates and quotes (20261220120000_quotes.sql), checked against the real rules with
-- synthetic people, clients and quotes. Run by scripts/db/verify-local.sh; rolled back.
--
-- People:
--   1 olive  Owner
--   2 sam    adds, edits, closes and cancels quotes; adds invoices
--   3 vic    sees quotes only
--   4 nia    staff without any permission
--   5 gus    signed in, but not staff
--   6 dee    sees and deletes quotes
\set ON_ERROR_STOP on
begin;

create function test.uid(n text) returns uuid language sql as $$ select (format('f%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid $$;
insert into auth.users (id, email) select test.uid(n), 'quotes' || n || '@example.invalid' from unnest(array['1', '2', '3', '4', '5', '6']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  (test.uid('1'), 'Olive Owner', 'owner', null), (test.uid('2'), 'Sam Sales', 'staff', null), (test.uid('3'), 'Vic Viewer', 'staff', null),
  (test.uid('4'), 'Nia Nothing', 'staff', null), (test.uid('6'), 'Dee Deletes', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope)
select test.uid(v.n), v.key, 'grant', 'all' from (values
  ('2', 'quotes.view'), ('2', 'quotes.create'), ('2', 'quotes.edit'), ('2', 'clients.view'), ('2', 'items.view'),
  ('2', 'invoices.view'), ('2', 'invoices.create'), ('2', 'invoices.edit'),
  ('3', 'quotes.view'),
  ('6', 'quotes.view'), ('6', 'quotes.delete')) as v (n, key);
insert into auth.sessions (id, user_id) select (format('ffffffff-0000-4000-8000-00000000000%s', n))::uuid, test.uid(n) from unnest(array['1', '2', '3', '4', '5', '6']) as n;
create function test.be(n text) returns void language sql as $$ select test.act_as(test.uid(n), (format('ffffffff-0000-4000-8000-00000000000%s', n))::uuid) $$;

create table test.ids (name text primary key, id bigint);
grant select, insert, update, delete on test.ids to public;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;

insert into public.clients (company_name, status) values ('Quote Client', 1), ('Other Quote Client', 1);
insert into test.ids select case company_name when 'Quote Client' then 'client' else 'other' end, id from public.clients where company_name in ('Quote Client', 'Other Quote Client');
insert into public.ledgers (group_id, name) select g.id, v.name from (values ('Quote Bank', 'bank'), ('Quote Freight', 'income')) as v (name, code)
  join public.ledger_groups g on g.code = v.code;
insert into test.ids select lower(split_part(name, ' ', 2)), id from public.ledgers where name like 'Quote %' and client_id is null and vendor_id is null;
insert into test.ids select 'sale', id from public.ledgers where name = 'Sale' and client_id is null and vendor_id is null;
insert into public.items (kind, name, group_id, unit_id, gst_type, gst_rate, hsn_code, income_ledger_id, expense_ledger_id)
select 'service', 'Quote Board', (select id from public.item_groups where built_in), (select id from public.item_units where name = 'PIECES'), 'taxable', 18, '998361',
  test.id('sale'), (select id from public.ledgers where name = 'Purchase');
insert into test.ids select 'item', id from public.items where name = 'Quote Board';
insert into public.number_series (document, name, method, prefix, start_number) values ('quote', 'Quote test series', 'automatic', 'PI_', '1033');
insert into test.ids select 'series', id from public.number_series where name = 'Quote test series';

create function test.head(p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('layout', 'item', 'gst_type', 'Intra-State', 'quote_date', '2026-12-18', 'quote_number', 'Q-' || gen_random_uuid(),
    'client_id', test.id('client'), 'price_with_tax', false, 'title', 'Pro-forma Invoice') || p $$;
create function test.line(p_price numeric, p_quantity numeric default 1, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('item_id', test.id('item'), 'quantity', p_quantity, 'unit_price', p_price, 'gst_kind', 'taxable', 'gst_rate', 18, 'hsn_code', '998361') || p $$;
create function test.again(v jsonb, p jsonb default '{}') returns jsonb language sql stable as $$
  select test.head() || jsonb_build_object('quote_number', v ->> 'quote_number', 'updated_at', v ->> 'updated_at', 'client_id', (v ->> 'client_id')::bigint) || p $$;
-- An invoice of the quote's lines: `p_lines` as [[quote line id, quantity]].
create function test.invoice(v jsonb, p_lines jsonb, p jsonb default '{}') returns jsonb language plpgsql as $$
begin
  return public.save_invoice(null,
    jsonb_build_object('layout', 'item', 'gst_type', 'Intra-State', 'invoice_date', '2026-12-18', 'invoice_number', 'I-' || gen_random_uuid(),
      'client_id', (v ->> 'client_id')::bigint, 'quote_id', (v ->> 'id')::bigint) || p,
    (select jsonb_agg(test.line(1000, (x ->> 1)::numeric, jsonb_build_object('quote_line_id', (x ->> 0)::bigint))) from jsonb_array_elements(p_lines) x));
end $$;
create function test.progress(p_id bigint) returns jsonb language sql stable as $$
  select to_jsonb(p) from public.quote_progress(array[p_id]) p $$;
grant execute on all functions in schema test to public;

-- ── Saving ──────────────────────────────────────────────────────────────────
select test.be('2');
do $$
declare
  v jsonb;
  w jsonb;
begin
  v := public.save_quote(null, test.head('{"valid_for": 15, "valid_unit": "days"}'), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "amount", "discount_value": 100}'), test.line(500, 4)),
    jsonb_build_array(jsonb_build_object('kind', 'charge', 'ledger_id', test.id('freight'), 'value', 100, 'gst_rate', 18)));
  perform test.check((v ->> 'gross')::numeric = 3800 and (v ->> 'charges_total')::numeric = 100 and (v ->> 'cgst_total')::numeric = 351
    and (v ->> 'total')::numeric = 4602, 'figures as on an invoice: ' || (v ->> 'gross') || ' ' || (v ->> 'total'));
  perform test.check(v ->> 'valid_until' = '2027-01-02' and v ->> 'title' = 'Pro-forma Invoice' and v ->> 'party_name' = 'Quote Client', 'valid until, title, client');
  perform test.check(v #>> '{lines,0,name}' = 'Quote Board' and (v #>> '{lines,0,billed}')::numeric = 0 and v ->> 'invoiced' = 'false', 'lines, nothing billed');
  perform test.check(not exists (select 1 from public.vouchers x where x.voucher_date = '2026-12-18' and x.kind = 'sale'), 'a quote is not in the books');

  w := public.save_quote(null, test.head('{"valid_for": 1, "valid_unit": "months", "quote_date": "2027-01-31"}'), jsonb_build_array(test.line(10)));
  perform test.check(w ->> 'valid_until' = '2027-02-28', 'a month after 31 January: ' || (w ->> 'valid_until'));

  -- Numbering from a series.
  w := public.save_quote(null, test.head(jsonb_build_object('number_series_id', test.id('series'), 'quote_number', null)), jsonb_build_array(test.line(10)));
  perform test.check(w ->> 'quote_number' = 'PI_1033', 'the series gives PI_1033: ' || (w ->> 'quote_number'));
  w := public.save_quote(null, test.head(jsonb_build_object('number_series_id', test.id('series'), 'quote_number', null)), jsonb_build_array(test.line(10)));
  perform test.check(w ->> 'quote_number' = 'PI_1034', 'then PI_1034');
  perform test.check((public.next_order_number(test.id('series'), '2026-12-18') ->> 'body') = '1035', 'and shows 1035 next');
  perform test.expect_error(format('select public.save_quote(null, test.head(%L), jsonb_build_array(test.line(10)))', jsonb_build_object('quote_number', 'pi_1033')), 'PT409', 'a number is used once a year');

  -- The same form twice saves one quote.
  w := test.head('{"request_id": "0e0e0e0e-0000-4000-8000-000000000001"}');
  perform public.save_quote(null, w, jsonb_build_array(test.line(10)));
  perform test.check((public.save_quote(null, w, jsonb_build_array(test.line(10))) ->> 'repeated')::boolean, 'a repeated form is told so');

  -- A change keeps the ids of the lines that stay.
  w := public.save_quote((v ->> 'id')::bigint, test.again(v, '{"valid_for": 15, "valid_unit": "days"}'),
    jsonb_build_array(test.line(500, 5, jsonb_build_object('id', (v #>> '{lines,1,id}')::bigint)), test.line(1000, 2, jsonb_build_object('id', (v #>> '{lines,0,id}')::bigint))));
  perform test.check(w #>> '{lines,0,id}' = v #>> '{lines,1,id}' and w #>> '{lines,1,id}' = v #>> '{lines,0,id}' and (w #>> '{lines,0,quantity}')::numeric = 5
    and w -> 'charges' = '[]'::jsonb, 'lines keep their ids in a new order, charges go');
  perform test.expect_error(format('select public.save_quote(%s, test.again(%L::jsonb), jsonb_build_array(test.line(10)))', v ->> 'id', v), 'PT409', 'a change over an older version');
  -- A line id of another quote is a new line.
  v := public.save_quote(null, test.head(), jsonb_build_array(test.line(10, 1, jsonb_build_object('id', (w #>> '{lines,0,id}')::bigint))));
  perform test.check(v #>> '{lines,0,id}' <> w #>> '{lines,0,id}', 'an id of another quote is not taken');
  perform test.check((select count(*) from public.quote_lines where quote_id = (w ->> 'id')::bigint) = 2, 'and that quote keeps its lines');

  perform test.expect_error($q$select public.save_quote(null, test.head('{"valid_for": 0, "valid_unit": "days"}'), jsonb_build_array(test.line(10)))$q$, 'PT400', 'valid for at least a day');
  perform test.expect_error($q$select public.save_quote(null, test.head('{"client_id": null}'), jsonb_build_array(test.line(10)))$q$, 'PT400', 'a client is needed');
  perform test.expect_error($q$select public.save_quote(null, test.head(), '[]')$q$, 'PT400', 'a line is needed');
  perform test.expect_error($q$select public.save_quote(null, test.head(), jsonb_build_array(test.line(10, 1, '{"discount_kind": "percent", "discount_value": 101}')))$q$, 'PT400', 'no more than 100% off');
end $$;

-- ── Invoicing it ────────────────────────────────────────────────────────────
do $$
declare
  v jsonb;
  w jsonb;
  i jsonb;
  j jsonb;
begin
  v := public.save_quote(null, test.head(), jsonb_build_array(test.line(1000, 4), test.line(1000, 2)));
  perform test.check(test.progress((v ->> 'id')::bigint) = jsonb_build_object('quote_id', (v ->> 'id')::bigint, 'quantity', 6, 'billed', 0, 'invoices', 0), 'nothing invoiced yet');
  i := test.invoice(v, jsonb_build_array(jsonb_build_array((v #>> '{lines,0,id}')::bigint, 1)));
  perform test.check((i ->> 'quote_id')::bigint = (v ->> 'id')::bigint and (i #>> '{lines,0,quote_line_id}')::bigint = (v #>> '{lines,0,id}')::bigint, 'the invoice names the quote and its line');
  w := public.get_quote((v ->> 'id')::bigint);
  perform test.check((w #>> '{lines,0,billed}')::numeric = 1 and (w #>> '{lines,1,billed}')::numeric = 0 and w ->> 'invoiced' = 'true'
    and jsonb_array_length(w -> 'invoices') = 1, 'one of the first line is billed');
  perform test.check((test.progress((v ->> 'id')::bigint) ->> 'billed')::numeric = 1 and (test.progress((v ->> 'id')::bigint) ->> 'invoices')::int = 1, 'progress: 1 of 6');
  -- Billing more than the line does not count more than the line.
  j := test.invoice(v, jsonb_build_array(jsonb_build_array((v #>> '{lines,0,id}')::bigint, 9), jsonb_build_array((v #>> '{lines,1,id}')::bigint, 2)));
  perform test.check((test.progress((v ->> 'id')::bigint) ->> 'billed')::numeric = 6, 'fully invoiced: 6 of 6');
  -- A cancelled invoice bills nothing.
  perform public.cancel_invoices(array[(j ->> 'id')::bigint], 'test');
  perform test.check((test.progress((v ->> 'id')::bigint) ->> 'billed')::numeric = 1, 'a cancelled invoice bills nothing');
  -- A line of another quote is not billed.
  w := public.save_quote(null, test.head(), jsonb_build_array(test.line(10)));
  j := test.invoice(v, jsonb_build_array(jsonb_build_array((w #>> '{lines,0,id}')::bigint, 1)));
  perform test.check(j #>> '{lines,0,quote_line_id}' is null, 'a line of another quote is dropped');
  perform test.expect_error(format('select test.invoice(%L::jsonb, %L::jsonb, %L::jsonb)', v, jsonb_build_array(jsonb_build_array((v #>> '{lines,0,id}')::bigint, 1)),
    jsonb_build_object('client_id', test.id('other'))), 'PT400', 'an invoice is for the quote''s client');
  perform test.expect_error(format('select public.save_quote(%s, test.again(%L::jsonb, %L::jsonb), jsonb_build_array(test.line(10)))', v ->> 'id', public.get_quote((v ->> 'id')::bigint),
    jsonb_build_object('client_id', test.id('other'))), 'PT409', 'nor can the quote''s client change');

  -- Cancel, close, reopen.
  perform test.check(public.set_quote_state(array[(v ->> 'id')::bigint], 'cancel') -> 'kept' -> 0 ->> 'reason' = 'Invoices were made from it. Close it instead.', 'an invoiced quote is not cancelled');
  perform test.check(public.set_quote_state(array[(v ->> 'id')::bigint], 'close') -> 'done' = jsonb_build_array((v ->> 'id')::bigint), 'but closed');
  perform test.expect_error(format('select test.invoice(%L::jsonb, %L::jsonb)', v, jsonb_build_array(jsonb_build_array((v #>> '{lines,0,id}')::bigint, 1))), 'PT409', 'a closed quote is not invoiced');
  perform test.expect_error(format('select public.save_quote(%s, test.again(%L::jsonb), jsonb_build_array(test.line(10)))', v ->> 'id', public.get_quote((v ->> 'id')::bigint)), 'PT409', 'nor changed');
  -- The invoice made before can still change.
  perform public.save_invoice((i ->> 'id')::bigint, jsonb_build_object('layout', 'item', 'gst_type', 'Intra-State', 'invoice_date', '2026-12-18', 'invoice_number', i ->> 'invoice_number',
    'client_id', test.id('client'), 'quote_id', (v ->> 'id')::bigint, 'updated_at', i ->> 'updated_at'),
    jsonb_build_array(test.line(1000, 2, jsonb_build_object('quote_line_id', (v #>> '{lines,0,id}')::bigint))));
  perform test.check((test.progress((v ->> 'id')::bigint) ->> 'billed')::numeric = 2, 'an invoice of a closed quote can still change');
  perform public.set_quote_state(array[(v ->> 'id')::bigint], 'reopen');
  perform test.check(public.get_quote((v ->> 'id')::bigint) ->> 'closed_at' is null, 'reopened');

  w := public.save_quote(null, test.head(), jsonb_build_array(test.line(10)));
  perform test.check(public.set_quote_state(array[(w ->> 'id')::bigint], 'cancel') -> 'done' = jsonb_build_array((w ->> 'id')::bigint), 'a quote without invoices is cancelled');
  perform test.expect_error(format('select test.invoice(%L::jsonb, %L::jsonb)', w, jsonb_build_array(jsonb_build_array((w #>> '{lines,0,id}')::bigint, 1))), 'PT409', 'a cancelled quote is not invoiced');
  perform test.check(public.set_quote_state(array[(w ->> 'id')::bigint], 'reopen') -> 'kept' -> 0 ->> 'reason' = 'It is cancelled.', 'nor reopened');
  perform test.check(public.set_quote_state(array[(w ->> 'id')::bigint], 'close') -> 'kept' -> 0 ->> 'reason' = 'It is cancelled.', 'nor closed');
  perform test.expect_error(format('select public.save_quote(%s, test.again(%L::jsonb), jsonb_build_array(test.line(10)))', w ->> 'id', public.get_quote((w ->> 'id')::bigint)), 'PT409', 'nor changed');
  perform test.expect_error('select public.set_quote_state(array[1], ''open'')', 'PT400', 'only close, reopen or cancel');

  insert into test.ids values ('invoiced', (v ->> 'id')::bigint), ('cancelled', (w ->> 'id')::bigint);
end $$;

-- ── Deleting ────────────────────────────────────────────────────────────────
select test.be('6');
do $$
declare
  v jsonb;
begin
  v := public.delete_quotes(array[test.id('invoiced'), test.id('cancelled')]);
  perform test.check(v -> 'deleted' = jsonb_build_array(test.id('cancelled')) and v -> 'kept' -> 0 ->> 'reason' = 'Invoices were made from it.', 'an invoiced quote stays: ' || v::text);
  perform test.check(not exists (select 1 from public.quotes where id = test.id('cancelled')), 'the other is gone');
  perform test.expect_error('select public.save_quote(null, test.head(), jsonb_build_array(test.line(10)))', 'PT403', 'dee cannot add');
end $$;

-- ── Who may ─────────────────────────────────────────────────────────────────
select test.be('3');
do $$
begin
  perform test.check((select count(*) from public.quotes) > 0 and public.get_quote(test.id('invoiced')) ->> 'id' is not null, 'vic sees quotes');
  perform test.check(public.get_quote(test.id('invoiced')) -> 'invoices' = '[]'::jsonb, 'but not the invoices made from them');
  perform test.expect_error('select public.save_quote(null, test.head(), jsonb_build_array(test.line(10)))', 'PT403', 'vic cannot add');
  perform test.expect_error(format('select public.set_quote_state(array[%s], ''close'')', test.id('invoiced')), 'PT403', 'nor close');
  perform test.expect_error(format('select public.delete_quotes(array[%s])', test.id('invoiced')), 'PT403', 'nor delete');
  perform test.expect_error(format('update public.quotes set total = 1 where id = %s', test.id('invoiced')), '42501', 'nor write the table');
end $$;
select test.be('4');
do $$
begin
  perform test.check((select count(*) from public.quotes) = 0 and (select count(*) from public.quote_lines) = 0, 'nia sees no quotes');
  perform test.expect_error(format('select public.get_quote(%s)', test.id('invoiced')), 'PT403', 'nor opens one');
  perform test.expect_error('select public.quote_choices()', 'PT403', 'nor reads the choices');
  perform test.expect_error(format('select * from public.quote_progress(array[%s])', test.id('invoiced')), 'PT403', 'nor the progress');
end $$;
select test.be('5');
do $$
begin
  perform test.check((select count(*) from public.quotes) = 0, 'gus sees no quotes');
  perform test.expect_error(format('select public.get_quote(%s)', test.id('invoiced')), 'PT401', 'gus is not staff');
end $$;
select test.act_as_anon();
do $$
begin
  perform test.expect_error('select count(*) from public.quotes', '42501', 'anonymous: no table');
  perform test.expect_error(format('select public.get_quote(%s)', test.id('invoiced')), '42501', 'anonymous: no function');
end $$;

reset role;
select 'quotes: all checks passed';
rollback;
