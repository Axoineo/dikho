-- Invoices (20261219120000_invoices.sql), checked against the real rules with synthetic people,
-- clients and invoices. Run by scripts/db/verify-local.sh; rolled back at the end.
--
-- People:
--   1 olive  Owner
--   2 fin    adds and edits invoices, records and edits receipts
--   3 vic    sees invoices only
--   4 nia    staff without any permission
--   5 gus    signed in, but not staff
--   6 dee    sees and deletes invoices
--
-- Settlements are checked at the end of a transaction; this one never ends, so
-- test.settle() asks for those checks where a test needs them.
\set ON_ERROR_STOP on
begin;

create function test.uid(n text) returns uuid language sql as $$ select (format('e%s-%s-4%s-8%s-%s', repeat(n, 7), repeat(n, 4), repeat(n, 3), repeat(n, 3), repeat(n, 12)))::uuid $$;
insert into auth.users (id, email) select test.uid(n), 'invoices' || n || '@example.invalid' from unnest(array['1', '2', '3', '4', '5', '6']) as n;
insert into public.staff_members (user_id, full_name, system_role, template_id) values
  (test.uid('1'), 'Olive Owner', 'owner', null), (test.uid('2'), 'Fin Finance', 'staff', null), (test.uid('3'), 'Vic Viewer', 'staff', null),
  (test.uid('4'), 'Nia Nothing', 'staff', null), (test.uid('6'), 'Dee Deletes', 'staff', null);
insert into public.staff_permission_overrides (user_id, permission_key, effect, scope)
select test.uid(v.n), v.key, 'grant', 'all' from (values
  ('2', 'invoices.view'), ('2', 'invoices.create'), ('2', 'invoices.edit'), ('2', 'clients.view'), ('2', 'items.view'),
  ('2', 'payments.view'), ('2', 'payments.record'), ('2', 'payments.edit'), ('2', 'payments.delete'),
  ('3', 'invoices.view'),
  ('6', 'invoices.view'), ('6', 'invoices.delete')) as v (n, key);
insert into auth.sessions (id, user_id) select (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid, test.uid(n) from unnest(array['1', '2', '3', '4', '5', '6']) as n;
create function test.be(n text) returns void language sql as $$ select test.act_as(test.uid(n), (format('eeeeeeee-0000-4000-8000-00000000000%s', n))::uuid) $$;

create table test.ids (name text primary key, id bigint);
grant select, insert, update, delete on test.ids to public;
create function test.id(p text) returns bigint language sql stable as $$ select id from test.ids where name = p $$;
create function test.keep(p text, p_id bigint) returns void language sql as $$
  insert into test.ids values (p, p_id) on conflict (name) do update set id = excluded.id $$;

insert into public.clients (company_name, status) values ('Invoice Client', 1), ('Other Invoice Client', 1);
insert into test.ids select case company_name when 'Invoice Client' then 'client' else 'other' end, id from public.clients where company_name in ('Invoice Client', 'Other Invoice Client');
insert into test.ids select 'party', id from public.ledgers where client_id = test.id('client');
insert into test.ids select 'other_party', id from public.ledgers where client_id = test.id('other');
insert into public.ledgers (group_id, name) select g.id, v.name from (values ('Invoice Bank', 'bank'), ('Invoice Cash', 'cash'), ('Invoice TDS', 'tds_receivable'), ('Invoice Freight', 'income')) as v (name, code)
  join public.ledger_groups g on g.code = v.code;
insert into test.ids select lower(split_part(name, ' ', 2)), id from public.ledgers where name like 'Invoice %' and client_id is null and vendor_id is null;
insert into test.ids select 'sale', id from public.ledgers where name = 'Sale' and client_id is null and vendor_id is null;
insert into public.items (kind, name, group_id, unit_id, gst_type, gst_rate, hsn_code, income_ledger_id, expense_ledger_id)
select 'service', 'Invoice Board', (select id from public.item_groups where built_in), (select id from public.item_units where name = 'PIECES'), 'taxable', 18, '998361',
  test.id('sale'), (select id from public.ledgers where name = 'Purchase');
insert into test.ids select 'item', id from public.items where name = 'Invoice Board';
insert into public.number_series (document, name, method, prefix, suffix, start_number) values ('sales_invoice', 'Invoice test series', 'automatic_override', 'INV/{MMM}', '/{YY}', '141');
insert into test.ids select 'series', id from public.number_series where name = 'Invoice test series';

-- An invoice as the form sends it; `p` changes or adds columns.
create function test.head(p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('layout', 'item', 'gst_type', 'Intra-State', 'invoice_date', '2026-12-18', 'invoice_number', 'T-' || gen_random_uuid(),
    'client_id', test.id('client'), 'price_with_tax', false) || p $$;
create function test.line(p_price numeric, p_quantity numeric default 1, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('item_id', test.id('item'), 'quantity', p_quantity, 'unit_price', p_price, 'gst_kind', 'taxable', 'gst_rate', 18, 'hsn_code', '998361') || p $$;
create function test.pay(p_amount numeric, p jsonb default '{}') returns jsonb language sql stable as $$
  select jsonb_build_object('ledger_id', test.id('bank'), 'voucher_date', '2026-12-18', 'amount', p_amount, 'payment_mode', 'NEFT') || p $$;
-- The same invoice again, to save a change: its own head, with what it was saved as.
create function test.again(v jsonb, p jsonb default '{}') returns jsonb language sql stable as $$
  select test.head() || jsonb_build_object('invoice_number', v ->> 'invoice_number', 'updated_at', v ->> 'updated_at', 'client_id', (v ->> 'client_id')::bigint) || p $$;
-- What a ledger moved by in an entry: debit less credit.
create function test.moved(p_voucher bigint, p_ledger bigint) returns numeric language sql stable as $$
  select coalesce(sum(debit - credit), 0) from public.voucher_lines where voucher_id = p_voucher and ledger_id = p_ledger $$;
insert into test.ids select system_key, id from public.ledgers where system_key is not null;
create function test.system(p_key text) returns bigint language sql stable as $$ select test.id(p_key) $$;
-- Runs the checks that wait for the end of the transaction, now.
create function test.settle() returns void language plpgsql as $$
begin
  set constraints all immediate;
  set constraints all deferred;
end $$;
create function test.then_settle(p_sql text) returns void language plpgsql as $$
begin
  execute p_sql;
  perform test.settle();
end $$;
create function test.say(p_sql text) returns text language plpgsql as $$
begin execute p_sql; return 'it succeeded'; exception when others then return sqlerrm; end $$;
grant execute on all functions in schema test to public;

-- ── The figures, as HisabKitab shows them (tests/invoice-record.test.js has the same) ──
select test.be('2');
do $$
declare
  v jsonb;
begin
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "amount", "discount_value": 100}')));
  perform test.check((v ->> 'gross')::numeric = 1800 and (v ->> 'cgst_total')::numeric = 162 and (v ->> 'sgst_total')::numeric = 162 and (v ->> 'total')::numeric = 2124,
    '₹100 off each of 2 × 1,000 at 18%: ' || (v ->> 'gross') || ' ' || (v ->> 'total'));
  perform test.check(v #>> '{lines,0,discount_kind}' = 'amount' and (v #>> '{lines,0,discount_value}')::numeric = 100 and v #>> '{lines,0,name}' = 'Invoice Board'
    and (v #>> '{lines,0,ledger_id}')::bigint = test.id('sale'), 'a line keeps its discount, name and sales ledger');
  perform test.check(v ->> 'party_name' = 'Invoice Client' and v ->> 'created_by' = test.uid('2')::text and v ->> 'voucher_id' is not null and v ->> 'cancelled_at' is null, 'who, whose, and in the books');
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "percent", "discount_value": 10}')));
  perform test.check((v ->> 'gross')::numeric = 1800, '10% off each: ' || (v ->> 'gross'));
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "total", "discount_value": 100}')));
  perform test.check((v ->> 'gross')::numeric = 1900, '₹100 off the line: ' || (v ->> 'gross'));
  v := public.save_invoice(null, test.head('{"price_with_tax": true}'), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "amount", "discount_value": 100}')));
  perform test.check((v ->> 'gross')::numeric = 1525.42, '₹100 off each, prices with tax: ' || (v ->> 'gross'));
  v := public.save_invoice(null, test.head('{"price_with_tax": true}'), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "percent", "discount_value": 10}')));
  perform test.check((v ->> 'gross')::numeric = 1525.42, '10% off each, prices with tax: ' || (v ->> 'gross'));
  v := public.save_invoice(null, test.head('{"price_with_tax": true}'), jsonb_build_array(test.line(1000, 2, '{"discount_kind": "total", "discount_value": 100}')));
  perform test.check((v ->> 'gross')::numeric = 1610.17, '₹100 off the line, prices with tax: ' || (v ->> 'gross'));
  -- Amounts only: a discount there is always off the line.
  v := public.save_invoice(null, test.head('{"layout": "account"}'),
    jsonb_build_array(jsonb_build_object('ledger_id', test.id('freight'), 'unit_price', 1000, 'gst_kind', 'taxable', 'gst_rate', 18, 'discount_kind', 'percent', 'discount_value', 100)));
  perform test.check((v ->> 'gross')::numeric = 900 and v #>> '{lines,0,discount_kind}' = 'total' and v #>> '{lines,0,quantity}' is null, 'amounts only: ' || (v ->> 'gross'));
  v := public.save_invoice(null, test.head('{"gst_type": "Inter-State"}'), jsonb_build_array(test.line(1000)));
  perform test.check((v ->> 'igst_total')::numeric = 180 and (v ->> 'cgst_total')::numeric = 0 and (v ->> 'total')::numeric = 1180, 'another state: IGST');

  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(100, 1, '{"discount_kind": "amount", "discount_value": 101}')))$q$, 'PT400', 'more off than the price');
  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(100, 1, '{"discount_kind": "percent", "discount_value": 101}')))$q$, 'PT400', 'more than 100% off');
  perform test.expect_error($q$select public.save_invoice(null, test.head('{"client_id": null}'), jsonb_build_array(test.line(100)))$q$, 'PT400', 'no client');
  perform test.expect_error($q$select public.save_invoice(null, test.head(), '[]')$q$, 'PT400', 'no lines');
  perform test.expect_error($q$select public.save_invoice(null, test.head('{"layout": "account"}'), jsonb_build_array(jsonb_build_object('ledger_id', test.id('bank'), 'unit_price', 1, 'gst_kind', 'na')))$q$, 'PT400', 'a bank ledger is no income');
  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(100)), '[]', jsonb_build_array(test.pay(10, jsonb_build_object('ledger_id', test.id('freight')))))$q$, 'PT400', 'money comes into a bank or cash ledger');
end
$$;

-- ── The entry in the books ──────────────────────────────────────────────────
do $$
declare
  v jsonb;
  v_voucher bigint;
begin
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000)),
    jsonb_build_array(jsonb_build_object('kind', 'charge', 'ledger_id', test.id('freight'), 'value', 10, 'is_percent', true, 'gst_rate', 18)));
  perform test.check((v ->> 'total')::numeric = 1298, 'a 10% charge with its GST: ' || (v ->> 'total'));
  v_voucher := (v ->> 'voucher_id')::bigint;
  perform test.check((select kind = 'sale' and number = v ->> 'invoice_number' and voucher_date = '2026-12-18' from public.vouchers where id = v_voucher), 'a sale entry with the invoice number');
  perform test.check((select sum(debit) = sum(credit) and sum(debit) = 1298 from public.voucher_lines where voucher_id = v_voucher), 'it balances');
  perform test.check(test.moved(v_voucher, test.id('party')) = 1298, 'the client owes the total');
  perform test.check(test.moved(v_voucher, test.id('sale')) = -1000 and test.moved(v_voucher, test.id('freight')) = -100, 'sales and the charge are credited');
  perform test.check(test.moved(v_voucher, test.system('output_cgst')) = -99 and test.moved(v_voucher, test.system('output_sgst')) = -99, 'output GST is credited');

  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000.40, 1, '{"gst_kind": "na", "gst_rate": null}')));
  perform test.check((v ->> 'round_off')::numeric = -0.40 and (v ->> 'total')::numeric = 1000, 'rounded to the rupee');
  perform test.check(test.moved((v ->> 'voucher_id')::bigint, test.system('round_off')) = 0.40, 'round off is in the books');

  -- An entry made by an invoice is changed through the invoice only.
  v := public.delete_vouchers(array[v_voucher]);
  perform test.check(jsonb_array_length(v -> 'deleted') = 0 and v #>> '{kept,0,reason}' like 'An invoice made this entry%', 'a sale entry is not deleted on its own');
end
$$;

-- ── Numbers ─────────────────────────────────────────────────────────────────
do $$
declare
  v jsonb;
begin
  v := public.save_invoice(null, test.head(jsonb_build_object('number_series_id', test.id('series'), 'invoice_number', null)), jsonb_build_array(test.line(100)));
  perform test.check(v ->> 'invoice_number' = 'INV/DEC141/26', 'the series gives the first number: ' || (v ->> 'invoice_number'));
  v := public.save_invoice(null, test.head(jsonb_build_object('number_series_id', test.id('series'), 'invoice_number', null)), jsonb_build_array(test.line(100)));
  perform test.check(v ->> 'invoice_number' = 'INV/DEC142/26', 'then the next: ' || (v ->> 'invoice_number'));
  v := public.save_invoice(null, test.head(jsonb_build_object('number_series_id', test.id('series'), 'number_body', '150')), jsonb_build_array(test.line(100)));
  perform test.check(v ->> 'invoice_number' = 'INV/DEC150/26', 'typed over: ' || (v ->> 'invoice_number'));
  perform test.check(public.next_order_number(test.id('series'), '2026-12-18') = '{"prefix": "INV/DEC", "body": "151", "suffix": "/26"}'::jsonb,
    'the next free number follows the highest');
  perform test.expect_error(format($q$select public.save_invoice(null, test.head(jsonb_build_object('number_series_id', %s, 'number_body', '150')), jsonb_build_array(test.line(100)))$q$, test.id('series')),
    'PT409', 'a number once in a financial year');
  perform test.expect_error(format($q$select public.save_invoice(null, test.head('{"invoice_number": "%s"}'), jsonb_build_array(test.line(100)))$q$, 'INV/DEC150/26'),
    'PT409', 'also when typed without a series');
end
$$;

-- ── Saving twice, and changes with history ──────────────────────────────────
do $$
declare
  v jsonb;
  v_again jsonb;
  v_head jsonb := test.head('{"request_id": "7d9c2c0e-1111-4222-8333-444455556666"}');
begin
  v := public.save_invoice(null, v_head, jsonb_build_array(test.line(100)));
  v_again := public.save_invoice(null, v_head, jsonb_build_array(test.line(999)));
  perform test.check(v_again ->> 'id' = v ->> 'id' and (v_again ->> 'repeated')::boolean and (v_again ->> 'total')::numeric = (v ->> 'total')::numeric, 'the same request saves once');

  v_again := public.save_invoice((v ->> 'id')::bigint, test.again(v, '{"po_number": "PO-1"}'), jsonb_build_array(test.line(200)));
  perform test.check((v_again ->> 'total')::numeric = 236 and v_again ->> 'po_number' = 'PO-1' and (v_again ->> 'changes')::int = 1, 'a change is saved and counted');
  perform test.check((select (before ->> 'total')::numeric = 118 and changed_by = test.uid('2') from public.invoice_history where invoice_id = (v ->> 'id')::bigint and action = 'changed'),
    'what it was is kept');
  perform test.check(test.moved((v_again ->> 'voucher_id')::bigint, test.id('party')) = 236 and v_again ->> 'voucher_id' = v ->> 'voucher_id', 'the same entry, with the new total');
  perform test.expect_error(format('select public.save_invoice(%s, test.again(%L::jsonb), jsonb_build_array(test.line(300)))', v ->> 'id', v), 'PT409', 'a change over an older version');
end
$$;

-- ── Money received on the form, and receipts that settle ────────────────────
do $$
declare
  v jsonb;
  v_receipt jsonb;
  v_id bigint;
  v_voucher bigint;
begin
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000)), '[]', jsonb_build_array(test.pay(500)));
  v_id := (v ->> 'id')::bigint;
  perform test.keep('paid', v_id);
  perform test.settle();
  perform test.check((v ->> 'settled')::numeric = 500 and jsonb_array_length(v -> 'payments') = 1 and (v #>> '{payments,0,amount}')::numeric = 500, 'received 500 on the form');
  v_voucher := (v #>> '{payments,0,id}')::bigint;
  perform test.check((select kind = 'receipt' and from_invoice_id = v_id and payment_mode = 'NEFT' from public.vouchers where id = v_voucher), 'it is a receipt of this invoice');
  perform test.check(test.moved(v_voucher, test.id('bank')) = 500 and test.moved(v_voucher, test.id('party')) = -500, 'into the bank, from the client');

  v := public.save_invoice(v_id, test.again(v), jsonb_build_array(test.line(1000)), '[]', jsonb_build_array(test.pay(700, jsonb_build_object('id', v_voucher))));
  perform test.settle();
  perform test.check((v ->> 'settled')::numeric = 700 and (v #>> '{payments,0,id}')::bigint = v_voucher and test.moved(v_voucher, test.id('bank')) = 700, 'the same receipt, changed to 700');
  perform test.check((select count(*) from public.voucher_history where voucher_id = v_voucher and action = 'changed') = 1, 'the receipt keeps what it was');

  perform test.expect_error(format('select test.then_settle(%L)', format('select public.save_invoice(%s, test.again(%L::jsonb), jsonb_build_array(test.line(1000)), ''[]'', jsonb_build_array(test.pay(2000, jsonb_build_object(''id'', %s))))', v_id, v, v_voucher)),
    'PT409', 'more received than the total');

  -- The rest: 400 into the bank, 80 of TDS.
  v_receipt := public.save_receipt(null, jsonb_build_object('kind', 'receipt', 'voucher_date', '2026-12-18', 'payment_mode', 'UPI'),
    jsonb_build_array(jsonb_build_object('ledger_id', test.id('bank'), 'debit', 400, 'credit', 0), jsonb_build_object('ledger_id', test.id('tds'), 'debit', 80, 'credit', 0),
      jsonb_build_object('ledger_id', test.id('party'), 'debit', 0, 'credit', 480)),
    jsonb_build_array(jsonb_build_object('invoice_id', v_id, 'amount', 480, 'adjust_ledger_id', test.id('tds'), 'adjust_amount', 80)));
  perform test.settle();
  perform test.keep('receipt', (v_receipt ->> 'id')::bigint);
  perform test.check(jsonb_array_length(v_receipt -> 'settlements') = 1 and (public.get_invoice(v_id) ->> 'settled')::numeric = 1180, 'settled in full, with TDS');
  perform test.check(not exists (select 1 from jsonb_array_elements(public.open_invoices(test.id('client'))) as e where (e.value ->> 'id')::bigint = v_id), 'a paid invoice is not open');
  perform test.check(exists (select 1 from jsonb_array_elements(public.open_invoices(test.id('client'), (v_receipt ->> 'id')::bigint)) as e
    where (e.value ->> 'id')::bigint = v_id and (e.value ->> 'due')::numeric = 480), 'but it is for the receipt that settles it, with what it settles');

  perform test.expect_error(format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 50, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 50, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 100)))$q$,
    test.id('bank'), test.id('cash'), test.id('party')), 'PT400', 'a receipt comes into one bank or cash ledger');
  perform test.expect_error(format('select test.then_settle(%L)', format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 100, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 100)), jsonb_build_array(jsonb_build_object('invoice_id', %s, 'amount', 1)))$q$,
    test.id('bank'), test.id('party'), v_id)), 'PT409', 'more settled than the invoice total');
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(1000)));
  perform test.keep('open', (v ->> 'id')::bigint);
  perform test.expect_error(format('select test.then_settle(%L)', format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 100, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 100)), jsonb_build_array(jsonb_build_object('invoice_id', %s, 'amount', 200)))$q$,
    test.id('bank'), test.id('party'), v ->> 'id')), 'PT409', 'more settled than received');
  perform test.expect_error(format('select test.then_settle(%L)', format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 100, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 100)), jsonb_build_array(jsonb_build_object('invoice_id', %s, 'amount', 100)))$q$,
    test.id('bank'), test.id('other_party'), v ->> 'id')), 'PT409', 'money from another client settles none of this one''s invoices');
  perform test.expect_error(format('select test.then_settle(%L)', format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 100, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 100)), jsonb_build_array(jsonb_build_object('invoice_id', %s, 'amount', 100, 'adjust_ledger_id', %s, 'adjust_amount', 20)))$q$,
    test.id('bank'), test.id('party'), v ->> 'id', test.id('tds'))), 'PT409', 'what is adjusted is entered on that ledger');

  perform test.expect_error(format('select public.save_invoice(%s, test.again(%L::jsonb, jsonb_build_object(''client_id'', %s)), jsonb_build_array(test.line(1000)))', v_id, public.get_invoice(v_id), test.id('other')),
    'PT409', 'the client of an invoice receipts settle stays');
end
$$;

-- ── Cancelling and deleting ─────────────────────────────────────────────────
do $$
declare
  v jsonb;
  v_result jsonb;
  v_voucher bigint;
begin
  v_result := public.cancel_invoices(array[test.id('paid')], 'Raised twice');
  perform test.check(jsonb_array_length(v_result -> 'done') = 0 and v_result #>> '{kept,0,reason}' like 'Receipts settle this invoice%', 'a settled invoice is not cancelled');

  v := public.get_invoice(test.id('open'));
  v_voucher := (v ->> 'voucher_id')::bigint;
  v_result := public.cancel_invoices(array[test.id('open')], '  Raised twice  ');
  perform test.check(v_result -> 'done' = jsonb_build_array(test.id('open')), 'an unpaid invoice is cancelled');
  v := public.get_invoice(test.id('open'));
  perform test.check(v ->> 'cancelled_at' is not null and v ->> 'cancel_reason' = 'Raised twice' and v ->> 'voucher_id' is null and v ->> 'cancelled_by' = test.uid('2')::text, 'with when, why and by whom');
  perform test.check(not exists (select 1 from public.vouchers where id = v_voucher), 'and out of the books');
  perform test.check((select count(*) from public.invoice_history where invoice_id = test.id('open') and action = 'cancelled') = 1, 'what it was is kept');
  perform test.expect_error(format('select public.save_invoice(%s, test.again(%L::jsonb), jsonb_build_array(test.line(1)))', test.id('open'), v), 'PT409', 'a cancelled invoice cannot be changed');
  perform test.expect_error(format($q$select public.save_invoice(null, test.head('{"invoice_number": "%s"}'), jsonb_build_array(test.line(1)))$q$, v ->> 'invoice_number'), 'PT409', 'and keeps its number');
  perform test.expect_error(format('select test.then_settle(%L)', format($q$select public.save_receipt(null, '{"kind": "receipt", "voucher_date": "2026-12-18"}', jsonb_build_array(jsonb_build_object('ledger_id', %s, 'debit', 10, 'credit', 0), jsonb_build_object('ledger_id', %s, 'debit', 0, 'credit', 10)), jsonb_build_array(jsonb_build_object('invoice_id', %s, 'amount', 10)))$q$,
    test.id('bank'), test.id('party'), test.id('open'))), 'PT409', 'nor is it settled');

  perform test.expect_error(format('select public.delete_invoices(array[%s])', test.id('open')), 'PT403', 'Fin does not delete invoices');
  v := public.save_invoice(null, test.head(), jsonb_build_array(test.line(10)), '[]', jsonb_build_array(test.pay(5)));
  perform test.keep('to_delete', (v ->> 'id')::bigint);
  perform test.keep('to_delete_receipt', (v #>> '{payments,0,id}')::bigint);
end
$$;

select test.be('6');
do $$
declare
  v_result jsonb;
begin
  v_result := public.delete_invoices(array[test.id('to_delete'), test.id('open')]);
  perform test.check(v_result -> 'deleted' = jsonb_build_array(test.id('open')) and v_result #>> '{kept,0,reason}' like 'Receipts settle this invoice%', 'Dee deletes only what no receipt settles');
  perform test.check(not exists (select 1 from public.sales_invoices where id = test.id('open')), 'it is gone');
  perform test.check((select count(*) from public.invoice_history where invoice_id = test.id('open')) = 2, 'and its history stays');
  perform test.expect_error(format('select public.cancel_invoices(array[%s])', test.id('to_delete')), 'PT403', 'Dee does not cancel');
end
$$;

-- ── Who may ─────────────────────────────────────────────────────────────────
select test.be('3');
do $$
begin
  perform test.check((select count(*) from public.sales_invoices) > 0 and (select count(*) from public.sales_invoice_lines) > 0, 'Vic sees invoices and their lines');
  perform test.check(public.get_invoice(test.id('paid')) ->> 'id' = test.id('paid')::text, 'and opens one');
  perform test.check((select count(*) from public.vouchers where kind = 'sale') > 0, 'and their entries');
  perform test.check(not exists (select 1 from public.vouchers where kind = 'receipt'), 'but no receipts');
  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(1)))$q$, 'PT403', 'Vic adds none');
  perform test.expect_error(format('select public.cancel_invoices(array[%s])', test.id('to_delete')), 'PT403', 'nor cancels');
  perform test.expect_error(format('select public.open_invoices(%s)', test.id('client')), 'PT403', 'nor settles');
  perform test.expect_error(format('update public.sales_invoices set total = 1 where id = %s', test.id('paid')), '42501', 'nor writes the table');
  perform test.expect_error(format('insert into public.invoice_settlements (invoice_id, voucher_id, amount) values (%s, %s, 1)', test.id('paid'), test.id('receipt')), '42501', 'nor settles directly');
end
$$;

select test.be('4');
do $$
begin
  perform test.check(not exists (select 1 from public.sales_invoices) and not exists (select 1 from public.invoice_settlements), 'Nia sees no invoices');
  perform test.check(not exists (select 1 from public.vouchers where kind = 'sale'), 'nor their entries');
  perform test.expect_error(format('select public.get_invoice(%s)', test.id('paid')), 'PT403', 'nor opens one');
  perform test.expect_error('select public.invoice_choices()', 'PT403', 'nor reads what an invoice may use');
end
$$;

select test.be('5');
do $$
begin
  perform test.check(not exists (select 1 from public.sales_invoices), 'Gus sees nothing');
  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(1)))$q$, 'PT401', 'Gus is not staff');
end
$$;

select test.act_as_anon();
do $$
begin
  perform test.expect_error('select count(*) from public.sales_invoices', '42501', 'anonymous: no invoices');
  perform test.expect_error($q$select public.save_invoice(null, '{}', '[]')$q$, '42501', 'anonymous: no saving');
  perform test.expect_error($q$select public.get_invoice(1)$q$, '42501', 'anonymous: no opening');
end
$$;

-- ── Locked books ────────────────────────────────────────────────────────────
reset role;
select test.be('1');
select public.set_books_lock('2026-12-31');
select test.be('2');
do $$
declare
  v jsonb := public.get_invoice(test.id('to_delete'));
  v_result jsonb;
begin
  perform test.expect_error($q$select public.save_invoice(null, test.head(), jsonb_build_array(test.line(1)))$q$, 'PT409', 'no new invoice in locked books');
  perform test.expect_error(format('select public.save_invoice(%s, test.again(%L::jsonb, ''{"invoice_date": "2027-01-05"}''), jsonb_build_array(test.line(10)))', v ->> 'id', v), 'PT409', 'nor moved out of them');
  v_result := public.cancel_invoices(array[test.id('to_delete')]);
  perform test.check(jsonb_array_length(v_result -> 'done') = 0 and v_result #>> '{kept,0,reason}' like 'Entries are locked%', 'nor cancelled in them');
  v := public.save_invoice(null, test.head('{"invoice_date": "2027-01-05"}'), jsonb_build_array(test.line(1)));
  perform test.check(v ->> 'invoice_date' = '2027-01-05', 'after the lock is fine');
end
$$;
select test.be('1');
select public.set_books_lock(null);

reset role;
select 'invoices: all checks passed' as result;
rollback;
