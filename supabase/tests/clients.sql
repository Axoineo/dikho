-- Client details (20261217120000_client_details.sql), checked against the real
-- functions, row rules and Storage rules with synthetic people and companies.
-- Run by scripts/db/verify-local.sh; everything is rolled back at the end.
--
-- People:
--   owner   Owner (holds every business permission)             c1111111-...
--   sam     staff: clients view, create, edit; no orders         c2222222-...
--   vera    staff: clients view only                             c3333333-...
--   dev     staff: clients view and delete; no orders            c4444444-...
--   nia     staff: no client permission at all                   c5555555-...
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email) values
  ('c1111111-1111-4111-8111-111111111111', 'owner@example.invalid'),
  ('c2222222-2222-4222-8222-222222222222', 'sam@example.invalid'),
  ('c3333333-3333-4333-8333-333333333333', 'vera@example.invalid'),
  ('c4444444-4444-4444-8444-444444444444', 'dev@example.invalid'),
  ('c5555555-5555-4555-8555-555555555555', 'nia@example.invalid');

insert into public.staff_members (user_id, full_name, system_role) values
  ('c1111111-1111-4111-8111-111111111111', 'Olive Owner', 'owner'),
  ('c2222222-2222-4222-8222-222222222222', 'Sam Sales', 'staff'),
  ('c3333333-3333-4333-8333-333333333333', 'Vera Viewer', 'staff'),
  ('c4444444-4444-4444-8444-444444444444', 'Dev Delete', 'staff'),
  ('c5555555-5555-4555-8555-555555555555', 'Nia Nothing', 'staff');

insert into public.staff_permission_overrides (user_id, permission_key, effect, scope) values
  ('c2222222-2222-4222-8222-222222222222', 'clients.view', 'grant', 'all'),
  ('c2222222-2222-4222-8222-222222222222', 'clients.create', 'grant', 'all'),
  ('c2222222-2222-4222-8222-222222222222', 'clients.edit', 'grant', 'all'),
  ('c3333333-3333-4333-8333-333333333333', 'clients.view', 'grant', 'all'),
  ('c4444444-4444-4444-8444-444444444444', 'clients.view', 'grant', 'all'),
  ('c4444444-4444-4444-8444-444444444444', 'clients.delete', 'grant', 'all');

insert into auth.sessions (id, user_id) values
  ('cccccccc-0000-4000-8000-000000000001', 'c1111111-1111-4111-8111-111111111111'),
  ('cccccccc-0000-4000-8000-000000000002', 'c2222222-2222-4222-8222-222222222222'),
  ('cccccccc-0000-4000-8000-000000000003', 'c3333333-3333-4333-8333-333333333333'),
  ('cccccccc-0000-4000-8000-000000000004', 'c4444444-4444-4444-8444-444444444444'),
  ('cccccccc-0000-4000-8000-000000000005', 'c5555555-5555-4555-8555-555555555555');

-- Supabase grants these on storage.objects; the local stand-in does not.
grant select, insert, update, delete on storage.objects to authenticated, anon;
insert into storage.buckets (id, name) values ('Dikho', 'Dikho') on conflict (id) do nothing;

-- Ids shared between blocks that run as different people.
create table test.ids (name text primary key, id bigint);
grant select, insert, update on test.ids to public;

-- ── Who holds clients.export ──────────────────────────────────────────────
do $$
begin
  perform test.check(exists (select 1 from public.effective_permissions_for('c1111111-1111-4111-8111-111111111111') where permission_key = 'clients.export'), 'an Owner can export clients');
  perform test.check(not exists (select 1 from public.effective_permissions_for('c2222222-2222-4222-8222-222222222222') where permission_key = 'clients.export'), 'staff cannot unless given it');
  perform test.check((select array_agg(t.key order by t.key) from public.template_permissions p join public.permission_templates t on t.id = p.template_id
    where p.permission_key = 'clients.export' and t.built_in) = array['administrator', 'finance', 'management'], 'three built-in templates include the export');
end
$$;

-- ── Sam adds a client with everything on it ───────────────────────────────
select test.act_as('c2222222-2222-4222-8222-222222222222', 'cccccccc-0000-4000-8000-000000000002');
do $$
declare
  v jsonb;
  v_id bigint;
  v_office bigint;
  v_store bigint;
begin
  v := public.save_client(null,
    '{"company_name":"  Blue Kite Foods Pvt Ltd ","contact_person":"Asha Rao","country_dialcode":91,"contact":9876500001,
      "alternate_dialcode":971,"alternate_contact":501234567,"email":"asha@example.invalid","status":1,
      "gstin":"24AAACB1234C1Z5","registration":"Registered","pan_number":"AAACB1234C","entity_type":"Private limited company",
      "cin":"U15400GJ2015PTC082345","address_line1":"1 Ring Road","city":"Surat","state":"Gujarat","pincode":"395007","country":"India",
      "shipping_same_as_billing":false,"credit_period":2,"credit_period_unit":"months","late_interest_rate":18.5,
      "opening_balance":999,"opening_balance_type":"credit"}',
    '[{"kind":"billing","address_name":"Mumbai office","gstin":"27AAACB1234C1Z9","address_line1":"2 Link Road","city":"Mumbai","state":"Maharashtra"},
      {"kind":"shipping","address_name":"Store","party_name":"Blue Kite Store","address_line1":"3 Dock Road","state":"Gujarat","is_default":true,"contact_person":"Ravi","contact":9876500002,"country_dialcode":91}]',
    '[{"bill_number":"INV-1","bill_date":"2026-03-01","due_date":"2026-03-31","bill_type":"sale","total_amount":1000,"received_amount":200},
      {"bill_number":"CN-1","bill_type":"credit_note","total_amount":300}]');
  v_id := (v ->> 'id')::bigint;
  insert into test.ids values ('kite', v_id);

  perform test.check(v ->> 'company_name' = 'Blue Kite Foods Pvt Ltd', 'the name is trimmed');
  perform test.check((v ->> 'alternate_contact')::numeric = 501234567 and (v ->> 'alternate_dialcode')::int = 971, 'the second phone is saved');
  perform test.check(v ->> 'cin' = 'U15400GJ2015PTC082345' and v ->> 'entity_type' = 'Private limited company', 'entity type and CIN are saved');
  perform test.check((v ->> 'credit_period')::int = 2 and v ->> 'credit_period_unit' = 'months' and (v ->> 'late_interest_rate')::numeric = 18.5, 'payment terms are saved');
  perform test.check(jsonb_array_length(v -> 'client_addresses') = 2 and jsonb_array_length(v -> 'client_opening_bills') = 2 and v -> 'client_documents' = '[]'::jsonb, 'addresses and bills come back with the client');
  perform test.check((v ->> 'opening_balance')::numeric = 500 and v ->> 'opening_balance_type' = 'debit', 'the balance is the sum of the bills (800 owed less a 300 credit), not what was typed');
  perform test.check((select pending_amount from public.client_opening_bills where client_id = v_id and bill_number = 'INV-1') = 800, 'pending is total less received');

  -- A second edit: change one address in place, drop one, add one, move "in use".
  select id into v_office from public.client_addresses where client_id = v_id and kind = 'billing';
  select id into v_store from public.client_addresses where client_id = v_id and kind = 'shipping';
  v := public.save_client(v_id,
    '{"company_name":"Blue Kite Foods Pvt Ltd","status":0,"shipping_same_as_billing":false,"opening_balance":250,"opening_balance_type":"credit"}',
    jsonb_build_array(
      jsonb_build_object('kind', 'shipping', 'address_name', 'New store', 'address_line1', '9 Pier Road', 'is_default', true),
      jsonb_build_object('id', v_store, 'kind', 'shipping', 'address_name', 'Old store', 'address_line1', '3 Dock Road', 'is_default', false)),
    '[]');
  perform test.check((select address_name from public.client_addresses where id = v_store) = 'Old store', 'an address that keeps its id is changed in place');
  perform test.check(not exists (select 1 from public.client_addresses where id = v_office), 'an address left out is removed');
  perform test.check((select array_agg(address_name) from public.client_addresses where client_id = v_id and is_default) = array['New store'], 'one shipping address is in use, the new one');
  perform test.check((v ->> 'opening_balance')::numeric = 250 and v ->> 'opening_balance_type' = 'credit', 'without bills the typed balance counts');
  perform test.check(v -> 'client_opening_bills' = '[]'::jsonb and (v ->> 'status')::int = 0 and v ->> 'gstin' is null, 'the saved client is exactly what was sent');

  v := public.save_client(v_id, '{"company_name":"Blue Kite Foods Pvt Ltd","opening_balance":0,"opening_balance_type":"debit"}');
  perform test.check(v ->> 'opening_balance' is null and v ->> 'opening_balance_type' is null, 'a zero balance is no balance');
  perform test.check((v ->> 'shipping_same_as_billing')::boolean and (v ->> 'status')::int = 1, 'shipping follows billing, and active, unless told otherwise');
  perform test.check(jsonb_array_length(v -> 'client_addresses') = 2, 'addresses the caller does not mention stay');

  v := public.save_client(null, '{"company_name":"Credit Heavy"}', '[]',
    '[{"bill_number":"1","total_amount":100},{"bill_number":"2","bill_type":"sale_return","total_amount":400},{"bill_number":"3","bill_type":"debit_note","total_amount":50}]');
  perform test.check((v ->> 'opening_balance')::numeric = 250 and v ->> 'opening_balance_type' = 'credit', 'returns outweigh sales: the balance is a credit');
  insert into test.ids values ('credit', (v ->> 'id')::bigint);
  v := public.save_client((v ->> 'id')::bigint, '{"company_name":"Credit Heavy","opening_balance":7,"opening_balance_type":"debit"}');
  perform test.check(jsonb_array_length(v -> 'client_opening_bills') = 3 and (v ->> 'opening_balance')::numeric = 250 and v ->> 'opening_balance_type' = 'credit',
    'bills the caller does not mention stay, and so does their sum');
end
$$;

-- ── All or nothing, and what is refused ───────────────────────────────────
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
begin
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"Half Saved"}', '[{"kind":"shipping","address_line1":"x","gstin":"BAD"}]')$f$, '23514', 'a bad GSTIN on an address stops the save');
  perform test.check(not exists (select 1 from public.clients where company_name = 'Half Saved'), 'and nothing of it is left behind');
  perform test.expect_error(format($f$select public.save_client(%s, '{"company_name":"Blue Kite Renamed"}', '[]', '[{"bill_number":"1","total_amount":10,"received_amount":11}]')$f$, v_kite), '23514', 'more received than billed is refused');
  perform test.check((select company_name from public.clients where id = v_kite) = 'Blue Kite Foods Pvt Ltd', 'and the client keeps its old details');
  perform test.expect_error(format($f$select public.save_client(%s, '{"company_name":"Blue Kite Foods Pvt Ltd"}', '[{"id":999999,"kind":"billing"}]')$f$, v_kite), 'PT409', 'an address that is not this client''s is refused');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"  "}')$f$, 'PT400', 'a client needs a name');
  perform test.expect_error($f$select public.save_client(null, '{}')$f$, 'PT400', 'a missing name is refused too');
  perform test.expect_error($f$select public.save_client(null, '[]')$f$, 'PT400', 'the client must be an object');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', '{}')$f$, 'PT400', 'addresses must be a list');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', null, '7')$f$, 'PT400', 'and so must bills');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', (select jsonb_agg('{"kind":"billing"}'::jsonb) from generate_series(1, 51)))$f$, 'PT400', 'at most 50 further addresses');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', '[]', (select jsonb_agg('{"bill_number":"1","total_amount":1}'::jsonb) from generate_series(1, 501)))$f$, 'PT400', 'at most 500 bills');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","shipping_same_as_billing":false}')$f$, 'PT400', 'shipping elsewhere needs an address to ship to');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', '[{"kind":"billing","is_default":true}]')$f$, '23514', 'a further billing address is never the one in use');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","shipping_same_as_billing":false}', '[{"kind":"shipping","is_default":true},{"kind":"shipping","is_default":true}]')$f$, '23505', 'two shipping addresses cannot both be in use');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","credit_period":10}')$f$, '23514', 'a credit period needs days or months');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","credit_period":10,"credit_period_unit":"weeks"}')$f$, '23514', 'and only those two');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","late_interest_rate":101}')$f$, '23514', 'interest is at most 100 percent');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","opening_balance":-5,"opening_balance_type":"debit"}')$f$, '23514', 'a balance is never negative');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","opening_balance":5}')$f$, '23514', 'a balance says who owes whom');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","entity_type":"Club"}')$f$, '23514', 'an unknown entity type is refused');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A","cin":"U15400"}')$f$, '23514', 'a short CIN is refused');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', '[]', '[{"bill_number":"1","total_amount":10,"bill_date":"2026-05-02","due_date":"2026-05-01"}]')$f$, '23514', 'a bill is not due before its date');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"A"}', '[]', '[{"bill_number":" ","total_amount":10}]')$f$, '23514', 'a bill needs a number');
  perform test.expect_error($f$select public.save_client(987654321, '{"company_name":"Ghost"}')$f$, 'PT404', 'a client that is gone cannot be saved');
  perform test.check(not exists (select 1 from public.clients where company_name in ('A', 'Ghost')), 'none of the refused clients exist');
end
$$;

-- ── One client per name ───────────────────────────────────────────────────
do $$
begin
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"BLUE  kite foods pvt ltd"}')$f$, 'PT409', 'the same name in other capitals and spacing is refused');
  perform test.expect_error($f$insert into public.clients (company_name) values (' blue kite foods pvt ltd')$f$, 'PT409', 'also when a row is added directly, as Android does');
  perform test.expect_error($f$update public.clients set company_name = 'Blue Kite Foods Pvt Ltd' where company_name = 'Credit Heavy'$f$, 'PT409', 'a client cannot take another''s name');
  insert into public.clients (company_name, status) values ('Blue Kite Foods Ltd', 1);
  perform test.check(exists (select 1 from public.clients where company_name = 'Blue Kite Foods Ltd'), 'a name that differs by a word is its own client');
  update public.clients set company_name = 'Blue Kite FOODS Ltd' where company_name = 'Blue Kite Foods Ltd';
  perform test.check(exists (select 1 from public.clients where company_name = 'Blue Kite FOODS Ltd'), 'a client can change the capitals of its own name');
end
$$;
reset role;

-- Names used twice before the guard existed.
alter table public.clients disable trigger clients_name_is_free;
insert into public.clients (company_name, status) values ('Old Twin', 1), ('old twin', 1);
alter table public.clients enable trigger clients_name_is_free;
insert into test.ids select 'twin' || row_number() over (order by id), id from public.clients where lower(company_name) = 'old twin';
select test.act_as('c2222222-2222-4222-8222-222222222222', 'cccccccc-0000-4000-8000-000000000002');
do $$
declare
  v_twin bigint := (select id from test.ids where name = 'twin1');
begin
  update public.clients set company_name = 'Old Twin', email = 'twin@example.invalid' where id = v_twin;
  perform test.check((select email from public.clients where id = v_twin) = 'twin@example.invalid', 'a name already used twice does not block other edits');
end
$$;

-- ── Documents ─────────────────────────────────────────────────────────────
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
  v_credit bigint := (select id from test.ids where name = 'credit');
  v_count integer;
begin
  insert into storage.objects (bucket_id, name) values ('Dikho', format('clients_documents/%s/1-gst.pdf', v_kite));
  insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type)
  values (v_kite, 'gst.pdf', format('clients_documents/%s/1-gst.pdf', v_kite), 1200, 'application/pdf');
  perform test.check((select uploaded_by from public.client_documents where client_id = v_kite) = 'c2222222-2222-4222-8222-222222222222', 'a document records who added it');

  perform test.expect_error(format($f$insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'clients_documents/%s/x.pdf', 1, 'application/pdf')$f$, v_credit, v_kite), '23514', 'a document cannot point into another client''s folder');
  perform test.expect_error(format($f$insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type, uploaded_by) values (%s, 'x.pdf', 'clients_documents/%s/x.pdf', 1, 'application/pdf', 'c1111111-1111-4111-8111-111111111111')$f$, v_kite, v_kite), '42501', 'nor be added in someone else''s name');
  perform test.expect_error(format($f$insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type) values (%s, 'x.html', 'clients_documents/%s/x.html', 1, 'text/html')$f$, v_kite, v_kite), '23514', 'only PDF and pictures');
  perform test.expect_error(format($f$insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'clients_documents/%s/x.pdf', 10485761, 'application/pdf')$f$, v_kite, v_kite), '23514', 'at most 10 MB');
  update public.client_documents set file_name = 'other.pdf' where client_id = v_kite;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a document is never rewritten');

  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'clients_documents/987654321/x.pdf')$f$, '42501', 'no upload for a client that does not exist');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'clients_documents/x.pdf')$f$, '42501', 'no upload outside a client''s folder');
  perform test.expect_error(format($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'clients_documents/%s/deep/x.pdf')$f$, v_kite), '42501', 'no deeper folders');
  perform test.expect_error(format($f$insert into storage.objects (bucket_id, name) values ('Other', 'clients_documents/%s/x.pdf')$f$, v_kite), '42501', 'no other bucket');
  update storage.objects set name = format('clients_documents/%s/replaced.pdf', v_kite) where name like 'clients_documents/%';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a stored file is never replaced');
  perform test.expect_error($f$select public.delete_clients(array[1])$f$, 'PT403', 'editing does not include deleting clients');
end
$$;
reset role;

-- ── Vera reads and changes nothing ────────────────────────────────────────
select test.act_as('c3333333-3333-4333-8333-333333333333', 'cccccccc-0000-4000-8000-000000000003');
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
  v_credit bigint := (select id from test.ids where name = 'credit');
  v_count integer;
begin
  perform test.check((select count(*) from public.client_opening_bills where client_id = v_credit) = 3, 'a viewer sees the bills');
  perform test.check((select count(*) from public.client_documents where client_id = v_kite) = 1, 'and the documents');
  perform test.check((select count(*) from storage.objects where name like 'clients_documents/%') = 1, 'and can open the files');
  perform test.expect_error($f$select public.save_client(null, '{"company_name":"Vera Co"}')$f$, 'PT403', 'a viewer cannot add a client');
  perform test.expect_error(format($f$select public.save_client(%s, '{"company_name":"Vera Co"}')$f$, v_kite), 'PT403', 'or edit one');
  perform test.expect_error(format($f$select public.delete_clients(array[%s])$f$, v_credit), 'PT403', 'or delete one');
  perform test.expect_error(format($f$insert into public.client_addresses (client_id, kind) values (%s, 'billing')$f$, v_kite), '42501', 'or add an address directly');
  perform test.expect_error(format($f$insert into public.client_opening_bills (client_id, bill_number, total_amount) values (%s, '9', 1)$f$, v_kite), '42501', 'or a bill');
  perform test.expect_error(format($f$insert into public.client_documents (client_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'clients_documents/%s/x.pdf', 1, 'application/pdf')$f$, v_kite, v_kite), '42501', 'or a document');
  perform test.expect_error(format($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'clients_documents/%s/x.pdf')$f$, v_kite), '42501', 'or upload a file');
  update public.client_opening_bills set total_amount = 1;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a direct change touches nothing');
  delete from public.client_opening_bills;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a direct delete touches nothing');
  delete from storage.objects where name like 'clients_documents/%';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'and removes no file');
end
$$;
reset role;

-- ── Nia sees nothing; signed-out callers get nothing ──────────────────────
select test.act_as('c5555555-5555-4555-8555-555555555555', 'cccccccc-0000-4000-8000-000000000005');
do $$
begin
  perform test.check((select count(*) from public.client_addresses) + (select count(*) from public.client_opening_bills) + (select count(*) from public.client_documents) = 0, 'without clients.view none of it shows');
  perform test.check((select count(*) from storage.objects where name like 'clients_documents/%') = 0, 'nor the files');
end
$$;
reset role;
select test.act_as_anon();
select test.expect_error($$select * from public.client_addresses$$, '42501', 'anon cannot read addresses');
select test.expect_error($$select * from public.client_opening_bills$$, '42501', 'anon cannot read bills');
select test.expect_error($$select * from public.client_documents$$, '42501', 'anon cannot read documents');
select test.expect_error($$select public.save_client(null, '{"company_name":"Anon"}')$$, '42501', 'anon cannot save a client');
select test.expect_error($$select public.delete_clients(array[1])$$, '42501', 'anon cannot delete one');
select test.check((select count(*) from storage.objects) = 0, 'anon sees no files');
reset role;

-- ── Deleting ──────────────────────────────────────────────────────────────
-- One order names Blue Kite (in other capitals), one names the twins. A purchase
-- order addressed to a vendor of the same name as "Credit Heavy" is no reason to
-- keep that client.
insert into public.vendors (id, company_name) values (990001, 'Credit Heavy');
insert into public.vendor_addresses (id, vendor_id, address, country, state) values (990001, 990001, '1 Yard', 'India', 'Gujarat');
insert into public.salesorder (order_number, company, vendor_address_id) values
  ('T/SO/1', 'BLUE KITE foods pvt ltd', null), ('T/SO/2', 'Old Twin', null), ('T/PO/1', 'Credit Heavy', 990001);

select test.act_as('c4444444-4444-4444-8444-444444444444', 'cccccccc-0000-4000-8000-000000000004');
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
  v_credit bigint := (select id from test.ids where name = 'credit');
  v_twin1 bigint := (select id from test.ids where name = 'twin1');
  v_twin2 bigint := (select id from test.ids where name = 'twin2');
  v jsonb;
begin
  perform test.check((select count(*) from public.salesorder) = 0, 'Dev cannot see any order');
  v := public.delete_clients(array[v_kite, v_credit, v_credit, 987654321]);
  perform test.check(v -> 'deleted' = jsonb_build_array(v_credit), 'the client without orders is deleted, once');
  perform test.check(jsonb_array_length(v -> 'kept') = 1 and v -> 'kept' -> 0 ->> 'name' = 'Blue Kite Foods Pvt Ltd' and v -> 'kept' -> 0 ->> 'reason' like '%sales orders%', 'the one with orders is kept, with the reason');
  perform test.check(v -> 'files' = '[]'::jsonb, 'no files to remove for it');
  perform test.check(not exists (select 1 from public.client_opening_bills where client_id = v_credit), 'its bills went with it');
  perform test.expect_error(format($f$delete from public.clients where id = %s$f$, v_kite), 'PT409', 'a direct delete is stopped too');

  v := public.delete_clients(array[v_twin2]);
  perform test.check(v -> 'deleted' = jsonb_build_array(v_twin2), 'one of two clients with the same name can go, the order keeps the other');
  v := public.delete_clients(array[v_twin1]);
  perform test.check(v -> 'deleted' = '[]'::jsonb and jsonb_array_length(v -> 'kept') = 1, 'the last one cannot');

  perform test.expect_error($f$select public.delete_clients('{}')$f$, 'PT400', 'nothing chosen is refused');
  perform test.expect_error($f$select public.delete_clients(null)$f$, 'PT400', 'so is nothing at all');
  perform test.expect_error($f$select public.delete_clients((select array_agg(x::bigint) from generate_series(1, 101) as x))$f$, 'PT400', 'at most 100 at a time');
end
$$;
reset role;

delete from public.salesorder where order_number = 'T/SO/1';

-- A row rule that quietly stops a delete: the client must not be called deleted,
-- or the dashboard would remove the files of a client that is still there.
create policy "test: kite stays" on public.clients as restrictive for delete to authenticated
  using (company_name <> 'Blue Kite Foods Pvt Ltd');
select test.act_as('c4444444-4444-4444-8444-444444444444', 'cccccccc-0000-4000-8000-000000000004');
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
  v jsonb := public.delete_clients(array[v_kite]);
begin
  perform test.check(v -> 'deleted' = '[]'::jsonb and jsonb_array_length(v -> 'kept') = 1, 'a delete that did nothing is not called a delete');
  perform test.check(v -> 'files' = '[]'::jsonb, 'and none of its files are listed for removal');
  perform test.check(exists (select 1 from public.clients where id = v_kite), 'the client is still there');
end
$$;
reset role;
drop policy "test: kite stays" on public.clients;

select test.act_as('c4444444-4444-4444-8444-444444444444', 'cccccccc-0000-4000-8000-000000000004');
do $$
declare
  v_kite bigint := (select id from test.ids where name = 'kite');
  v jsonb;
  v_count integer;
begin
  v := public.delete_clients(array[v_kite]);
  perform test.check(v -> 'deleted' = jsonb_build_array(v_kite), 'once its order is gone the client can be deleted');
  perform test.check(v -> 'files' = jsonb_build_array(format('clients_documents/%s/1-gst.pdf', v_kite)), 'its files are listed for removal');
  delete from storage.objects where name = format('clients_documents/%s/1-gst.pdf', v_kite);
  get diagnostics v_count = row_count;
  perform test.check(v_count = 1, 'and whoever may delete clients may remove them');
end
$$;
reset role;

rollback;
