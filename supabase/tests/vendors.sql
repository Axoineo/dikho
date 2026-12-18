-- Vendor details (20261217150000_vendor_details.sql), checked against the real
-- functions, row rules and Storage rules with synthetic people and companies.
-- Run by scripts/db/verify-local.sh; everything is rolled back at the end.
--
-- People:
--   owner   Owner (holds every business permission)             d1111111-...
--   sam     staff: vendors view, create, edit; no orders         d2222222-...
--   vera    staff: vendors view only                             d3333333-...
--   dev     staff: vendors view and delete; no orders            d4444444-...
--   nia     staff: no vendor permission at all                   d5555555-...
--   cara    staff: vendors view and create                       d6666666-...
\set ON_ERROR_STOP on
begin;

insert into auth.users (id, email) values
  ('d1111111-1111-4111-8111-111111111111', 'owner@example.invalid'),
  ('d2222222-2222-4222-8222-222222222222', 'sam@example.invalid'),
  ('d3333333-3333-4333-8333-333333333333', 'vera@example.invalid'),
  ('d4444444-4444-4444-8444-444444444444', 'dev@example.invalid'),
  ('d5555555-5555-4555-8555-555555555555', 'nia@example.invalid'),
  ('d6666666-6666-4666-8666-666666666666', 'cara@example.invalid');

insert into public.staff_members (user_id, full_name, system_role) values
  ('d1111111-1111-4111-8111-111111111111', 'Olive Owner', 'owner'),
  ('d2222222-2222-4222-8222-222222222222', 'Sam Sales', 'staff'),
  ('d3333333-3333-4333-8333-333333333333', 'Vera Viewer', 'staff'),
  ('d4444444-4444-4444-8444-444444444444', 'Dev Delete', 'staff'),
  ('d5555555-5555-4555-8555-555555555555', 'Nia Nothing', 'staff'),
  ('d6666666-6666-4666-8666-666666666666', 'Cara Create', 'staff');

insert into public.staff_permission_overrides (user_id, permission_key, effect, scope) values
  ('d2222222-2222-4222-8222-222222222222', 'vendors.view', 'grant', 'all'),
  ('d2222222-2222-4222-8222-222222222222', 'vendors.create', 'grant', 'all'),
  ('d2222222-2222-4222-8222-222222222222', 'vendors.edit', 'grant', 'all'),
  ('d3333333-3333-4333-8333-333333333333', 'vendors.view', 'grant', 'all'),
  ('d4444444-4444-4444-8444-444444444444', 'vendors.view', 'grant', 'all'),
  ('d4444444-4444-4444-8444-444444444444', 'vendors.delete', 'grant', 'all'),
  ('d6666666-6666-4666-8666-666666666666', 'vendors.view', 'grant', 'all'),
  ('d6666666-6666-4666-8666-666666666666', 'vendors.create', 'grant', 'all');

insert into auth.sessions (id, user_id) values
  ('dddddddd-0000-4000-8000-000000000001', 'd1111111-1111-4111-8111-111111111111'),
  ('dddddddd-0000-4000-8000-000000000002', 'd2222222-2222-4222-8222-222222222222'),
  ('dddddddd-0000-4000-8000-000000000003', 'd3333333-3333-4333-8333-333333333333'),
  ('dddddddd-0000-4000-8000-000000000004', 'd4444444-4444-4444-8444-444444444444'),
  ('dddddddd-0000-4000-8000-000000000005', 'd5555555-5555-4555-8555-555555555555'),
  ('dddddddd-0000-4000-8000-000000000006', 'd6666666-6666-4666-8666-666666666666');

-- Supabase grants these on storage.objects; the local stand-in does not.
grant select, insert, update, delete on storage.objects to authenticated, anon;
insert into storage.buckets (id, name) values ('Dikho', 'Dikho') on conflict (id) do nothing;

-- Ids shared between blocks that run as different people.
create table test.ids (name text primary key, id bigint);
grant select, insert, update on test.ids to public;

insert into public.media (id, name) values (990001, 'Test outdoor');
insert into public.sub_media (id, media_id, name) values (990001, 990001, 'Test hoarding');

-- ── Sam adds a vendor with everything on it ───────────────────────────────
select test.act_as('d2222222-2222-4222-8222-222222222222', 'dddddddd-0000-4000-8000-000000000002');
do $$
declare
  v jsonb;
  v_id bigint;
  v_main bigint;
  v_branch bigint;
  v_yard bigint;
begin
  v := public.save_vendor(null,
    '{"company_name":"  Red Fort Outdoor Pvt Ltd ","alias":"Red Fort","vendor_type":"Organization","contact_person":"Ravi Shah",
      "country_code":"IN","country_dialcode":91,"contact":"9876500011","alternate_dialcode":971,"alternate_contact":"501234567",
      "email":"ravi@example.invalid","status":1,"media_id":990001,"sub_media_id":990001,
      "gstin":"24AAACR1234C1Z5","gstin_date":"2019-07-01","registration":"Registered","pan_number":"AAACR1234C",
      "entity_type":"Private limited company","cin":"U74300GJ2015PTC082345","tds_percentage":2,"tds_section":"194C",
      "payment_term_months":2,"payment_term_type":"Campaign End Date","payment_term_invoice_date":"2026-04-01","late_interest_rate":18.5,
      "opening_balance":999,"opening_balance_type":"debit","dispatch_same_as_billing":false,
      "vendor_bank_name":"Example Bank","vendor_ifsc_code":"EXBK0000001","vendor_account_number":"001234567890","vendor_confirm_account_number":"001234567890"}',
    '[{"address_name":"Head office","address":"1 Ring Road","address_line2":"Near the fort","city":"Surat","state":"Gujarat","zipcode":"395007","country":"India","country_code":"IN","is_default":true},
      {"address_name":"Mumbai office","gstin":"27AAACR1234C1Z9","address":"2 Link Road","city":"Mumbai","state":"Maharashtra","country":"India","country_code":"IN"}]',
    '[{"address_name":"Yard","party_name":"Red Fort Yard","address_line1":"3 Dock Road","state":"Gujarat","is_default":true,"contact_person":"Meena","contact":9876500012,"country_dialcode":91}]',
    '[{"bill_number":"PB-1","bill_date":"2026-03-01","due_date":"2026-03-31","bill_type":"purchase","total_amount":1000,"paid_amount":200},
      {"bill_number":"DN-1","bill_type":"debit_note","total_amount":300}]');
  v_id := (v ->> 'id')::bigint;
  insert into test.ids values ('fort', v_id);

  perform test.check(v ->> 'company_name' = 'Red Fort Outdoor Pvt Ltd' and v ->> 'alias' = 'Red Fort' and v ->> 'vendor_type' = 'Organization', 'name, alias and type are saved, the name trimmed');
  perform test.check(v ->> 'contact' = '9876500011' and v ->> 'alternate_contact' = '501234567' and (v ->> 'alternate_dialcode')::int = 971, 'both phones are saved');
  perform test.check((v ->> 'media_id')::int = 990001 and (v ->> 'sub_media_id')::int = 990001, 'media and sub media are saved');
  perform test.check(v ->> 'cin' = 'U74300GJ2015PTC082345' and v ->> 'entity_type' = 'Private limited company' and v ->> 'tds_section' = '194C' and (v ->> 'tds_percentage')::numeric = 2, 'tax details are saved');
  perform test.check(v ->> 'payment_term_value' is null and (v ->> 'payment_term_months')::int = 2 and v ->> 'payment_term_type' = 'Campaign End Date' and v ->> 'payment_term_invoice_date' = '2026-04-01' and (v ->> 'late_interest_rate')::numeric = 18.5, 'payment terms are saved');
  perform test.check(v ->> 'vendor_account_number' = '001234567890' and v ->> 'vendor_confirm_account_number' = '001234567890' and v ->> 'vendor_ifsc_code' = 'EXBK0000001', 'the bank account keeps its leading zeros');
  perform test.check(v ->> 'created_at' is not null, 'a new vendor has a date');
  perform test.check(jsonb_array_length(v -> 'vendor_addresses') = 2 and jsonb_array_length(v -> 'vendor_dispatch_addresses') = 1 and jsonb_array_length(v -> 'vendor_opening_bills') = 2 and v -> 'vendor_documents' = '[]'::jsonb, 'addresses and bills come back with the vendor');
  perform test.check((v ->> 'opening_balance')::numeric = 500 and v ->> 'opening_balance_type' = 'credit', 'the balance is the sum of the bills (800 we owe less a 300 debit note), not what was typed');
  perform test.check((select pending_amount from public.vendor_opening_bills where vendor_id = v_id and bill_number = 'PB-1') = 800, 'pending is total less paid');

  -- A second edit: the other billing address becomes the main one, each keeping its
  -- row, because purchase orders point to the rows.
  select id into v_main from public.vendor_addresses where vendor_id = v_id and is_default;
  select id into v_branch from public.vendor_addresses where vendor_id = v_id and not is_default;
  select id into v_yard from public.vendor_dispatch_addresses where vendor_id = v_id;
  v := public.save_vendor(v_id,
    '{"company_name":"Red Fort Outdoor Pvt Ltd","status":0,"payment_term_value":45,"payment_term_months":3,"dispatch_same_as_billing":false,"opening_balance":250.006,"opening_balance_type":"debit"}',
    jsonb_build_array(
      jsonb_build_object('id', v_branch, 'address_name', 'Mumbai office', 'address', '2 Link Road', 'state', 'Maharashtra', 'is_default', true),
      jsonb_build_object('id', v_main, 'address_name', 'Old office', 'address', '1 Ring Road', 'state', 'Gujarat')),
    jsonb_build_array(
      jsonb_build_object('address_name', 'New yard', 'address_line1', '9 Pier Road', 'is_default', true),
      jsonb_build_object('id', v_yard, 'address_name', 'Old yard', 'address_line1', '3 Dock Road')),
    '[]');
  perform test.check((select array_agg(id) from public.vendor_addresses where vendor_id = v_id and is_default) = array[v_branch], 'one billing address is the main one, the other row');
  perform test.check((select address_name from public.vendor_addresses where id = v_main) = 'Old office', 'an address that keeps its id is changed in place');
  perform test.check((select array_agg(address_name) from public.vendor_dispatch_addresses where vendor_id = v_id and is_default) = array['New yard'], 'one dispatch address is in use, the new one');
  perform test.check((select address_name from public.vendor_dispatch_addresses where id = v_yard) = 'Old yard', 'the other dispatch address keeps its row');
  perform test.check((v ->> 'opening_balance')::numeric = 250.01 and v ->> 'opening_balance_type' = 'debit', 'without bills the typed balance counts, to two decimals');
  perform test.check((v ->> 'payment_term_value')::int = 45 and v ->> 'payment_term_months' is null, 'a payment term is days or months, never both');
  perform test.check(v -> 'vendor_opening_bills' = '[]'::jsonb and (v ->> 'status')::int = 0 and v ->> 'gstin' is null and v ->> 'alias' is null and v ->> 'media_id' is null, 'the saved vendor is exactly what was sent');
  perform test.check(v ->> 'updated_at' is not null, 'an edit has a date');

  v := public.save_vendor(v_id, '{"company_name":"Red Fort Outdoor Pvt Ltd","opening_balance":0.004,"opening_balance_type":"debit"}');
  perform test.check(v ->> 'opening_balance' is null and v ->> 'opening_balance_type' is null, 'a balance that rounds to zero is no balance');
  perform test.check((v ->> 'dispatch_same_as_billing')::boolean and (v ->> 'status')::int = 1, 'dispatch follows billing, and active, unless told otherwise');
  perform test.check(jsonb_array_length(v -> 'vendor_addresses') = 2 and jsonb_array_length(v -> 'vendor_dispatch_addresses') = 2, 'addresses the caller does not mention stay');

  v := public.save_vendor(v_id, '{"company_name":"Red Fort Outdoor Pvt Ltd","opening_balance":40}');
  perform test.check((v ->> 'opening_balance')::numeric = 40 and v ->> 'opening_balance_type' = 'credit', 'a balance without a side is one we owe');

  v := public.save_vendor(v_id, '{"company_name":"Red Fort Outdoor Pvt Ltd"}',
    jsonb_build_array(jsonb_build_object('id', v_main, 'is_default', true)), '[]');
  perform test.check(jsonb_array_length(v -> 'vendor_addresses') = 1 and v -> 'vendor_addresses' -> 0 ->> 'id' = v_main::text, 'an address left out is removed');
  perform test.check(v -> 'vendor_addresses' -> 0 ->> 'address' = '' and v -> 'vendor_addresses' -> 0 ->> 'state' = '', 'a main address may be empty');
  perform test.check(v -> 'vendor_dispatch_addresses' = '[]'::jsonb, 'and so are dispatch addresses');

  v := public.save_vendor(null, '{"company_name":"Debit Heavy"}', '[{"is_default":true}]', '[]',
    '[{"bill_number":"1","total_amount":100},{"bill_number":"2","bill_type":"purchase_return","total_amount":400},{"bill_number":"3","bill_type":"credit_note","total_amount":50}]');
  perform test.check((v ->> 'opening_balance')::numeric = 250 and v ->> 'opening_balance_type' = 'debit', 'returns outweigh purchases: the vendor owes us');
  insert into test.ids values ('debit', (v ->> 'id')::bigint);
  perform test.check((public.save_vendor(null, '{"company_name":"Both Terms","payment_term_value":30,"payment_term_months":3}', '[{"is_default":true}]') ->> 'payment_term_months') is null, 'a new vendor has days or months too, never both');
  v := public.save_vendor((v ->> 'id')::bigint, '{"company_name":"Debit Heavy","opening_balance":7,"opening_balance_type":"credit"}');
  perform test.check(jsonb_array_length(v -> 'vendor_opening_bills') = 3 and (v ->> 'opening_balance')::numeric = 250 and v ->> 'opening_balance_type' = 'debit',
    'bills the caller does not mention stay, and so does their sum');
end
$$;

-- ── All or nothing, and what is refused ───────────────────────────────────
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v_debit bigint := (select id from test.ids where name = 'debit');
  v_theirs bigint := (select a.id from public.vendor_addresses a where a.vendor_id = (select id from test.ids where name = 'debit'));
  v_count integer := (select count(*) from public.vendors);
begin
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"Half Saved"}', '[{"is_default":true,"gstin":"BAD"}]')$f$, '23514', 'a bad GSTIN on an address stops the save');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"Half Saved"}', '[{"is_default":true}]', '[{"gstin":"BAD"}]')$f$, '23514', 'on a dispatch address too');
  perform test.check((select count(*) from public.vendors) = v_count, 'and nothing of it is left behind');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Red Fort Renamed"}', null, null, '[{"bill_number":"1","total_amount":10,"paid_amount":11}]')$f$, v_fort), '23514', 'more paid than billed is refused');
  perform test.check((select company_name from public.vendors where id = v_fort) = 'Red Fort Outdoor Pvt Ltd', 'and the vendor keeps its old details');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Red Fort Outdoor Pvt Ltd"}', '[{"id":%s,"is_default":true}]')$f$, v_fort, v_theirs), 'PT409', 'another vendor''s address is refused');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Red Fort Outdoor Pvt Ltd"}', null, '[{"id":999999}]')$f$, v_fort), 'PT409', 'and so is a dispatch address that is gone');
  perform test.check((select vendor_id from public.vendor_addresses where id = v_theirs) = v_debit, 'the other vendor keeps its address');

  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"  "}', '[{"is_default":true}]')$f$, 'PT400', 'a vendor needs a name');
  perform test.expect_error($f$select public.save_vendor(null, '{}', '[{"is_default":true}]')$f$, 'PT400', 'a missing name is refused too');
  perform test.expect_error($f$select public.save_vendor(null, '[]', '[{"is_default":true}]')$f$, 'PT400', 'the vendor must be an object');
  perform test.expect_error($f$select public.save_vendor(null, null, '[{"is_default":true}]')$f$, 'PT400', 'and must be there');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '{}')$f$, 'PT400', 'addresses must be a list');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '7')$f$, 'PT400', 'so must dispatch addresses');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', null, '"x"')$f$, 'PT400', 'and bills');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}')$f$, 'PT400', 'a new vendor needs its main address row: purchase orders point to it');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[]')$f$, 'PT400', 'an empty list has none');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"state":"Goa"}]')$f$, 'PT400', 'a list without a main one is refused');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true},{"is_default":true}]')$f$, 'PT400', 'and so is one with two');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Debit Heavy"}', '[]')$f$, v_debit), 'PT400', 'an edit cannot remove the main one');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', (select jsonb_agg(jsonb_build_object('is_default', n = 1)) from generate_series(1, 52) as n))$f$, 'PT400', 'at most 50 further addresses');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', (select jsonb_agg(jsonb_build_object('is_default', n = 1)) from generate_series(1, 26) as n), (select jsonb_agg('{}'::jsonb) from generate_series(1, 26)))$f$, 'PT400', 'billing and dispatch together');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '[]', (select jsonb_agg('{"bill_number":"1","total_amount":1}'::jsonb) from generate_series(1, 501)))$f$, 'PT400', 'at most 500 bills');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","dispatch_same_as_billing":false}', '[{"is_default":true}]')$f$, 'PT400', 'dispatch from elsewhere needs an address');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","dispatch_same_as_billing":false}', '[{"is_default":true}]', '[{"is_default":true},{"is_default":true}]')$f$, '23505', 'two dispatch addresses cannot both be in use');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","late_interest_rate":101}', '[{"is_default":true}]')$f$, '23514', 'interest is at most 100 percent');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","payment_term_months":-1}', '[{"is_default":true}]')$f$, '23514', 'months are never negative');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","opening_balance":-5,"opening_balance_type":"debit"}', '[{"is_default":true}]')$f$, 'PT400', 'a balance is never negative');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","opening_balance":1000000000000}', '[{"is_default":true}]')$f$, 'PT400', 'nor longer than the database keeps for clients');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","opening_balance":"NaN"}', '[{"is_default":true}]')$f$, 'PT400', 'nor not a number');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '[]', '[{"bill_number":"1","total_amount":999999999999.99},{"bill_number":"2","total_amount":1}]')$f$, 'PT400', 'also as the sum of its bills');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","opening_balance":5,"opening_balance_type":"both"}', '[{"is_default":true}]')$f$, '23514', 'a balance is debit or credit');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","entity_type":"Club"}', '[{"is_default":true}]')$f$, '23514', 'an unknown entity type is refused');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","cin":"U15400"}', '[{"is_default":true}]')$f$, '23514', 'a short CIN is refused');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","alternate_contact":"98-76"}', '[{"is_default":true}]')$f$, '23514', 'a phone is digits only');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A","media_id":987654321}', '[{"is_default":true}]')$f$, '23503', 'media that does not exist is refused');
  perform test.expect_error(format($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true,"address_name":"%s"}]')$f$, repeat('x', 101)), '23514', 'an address name has 100 characters');
  perform test.expect_error(format($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true,"address_line2":"%s"}]')$f$, repeat('x', 301)), '23514', 'a second line has 300');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '[]', '[{"bill_number":"1","total_amount":10,"bill_date":"2026-05-02","due_date":"2026-05-01"}]')$f$, '23514', 'a bill is not due before its date');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '[]', '[{"bill_number":" ","total_amount":10}]')$f$, '23514', 'a bill needs a number');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"A"}', '[{"is_default":true}]', '[]', '[{"bill_number":"1","total_amount":10,"bill_type":"sale"}]')$f$, '23514', 'and a type a supplier has');
  perform test.expect_error($f$select public.save_vendor(987654321, '{"company_name":"Ghost"}')$f$, 'PT404', 'a vendor that is gone cannot be saved');
  perform test.check((select count(*) from public.vendors) = v_count, 'none of the refused vendors exist');
end
$$;

-- ── One vendor per name ───────────────────────────────────────────────────
do $$
begin
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"RED  fort outdoor pvt ltd"}', '[{"is_default":true}]')$f$, 'PT409', 'the same name in other capitals and spacing is refused');
  perform test.expect_error($f$insert into public.vendors (company_name) values (' red fort outdoor pvt ltd')$f$, 'PT409', 'also when a row is added directly, as Android does');
  perform test.expect_error($f$update public.vendors set company_name = 'Red Fort Outdoor Pvt Ltd' where company_name = 'Debit Heavy'$f$, 'PT409', 'a vendor cannot take another''s name');
  insert into public.vendors (company_name, status) values ('Red Fort Outdoor Ltd', 1);
  perform test.check(exists (select 1 from public.vendors where company_name = 'Red Fort Outdoor Ltd'), 'a name that differs by a word is its own vendor');
  update public.vendors set company_name = 'Red Fort OUTDOOR Ltd' where company_name = 'Red Fort Outdoor Ltd';
  perform test.check(exists (select 1 from public.vendors where company_name = 'Red Fort OUTDOOR Ltd'), 'a vendor can change the capitals of its own name');
end
$$;
reset role;

-- The public form registers through the API's service role, with nobody signed in.
select set_config('request.jwt.claims', '{"role":"service_role"}', false);
set role service_role;
do $$
declare
  v jsonb;
begin
  perform public.public_register_vendor(
    '{"company_name":"red fort outdoor pvt ltd","contact":"9876500013","vendor_document_file_path":"vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf","vendor_document_file_name":"gst.pdf"}',
    '{"address":"5 New Road","state":"Gujarat","city":"Surat","country":"India"}');
end
$$;
reset role;
insert into test.ids
select 'public', max(id) from public.vendors where company_name = 'red fort outdoor pvt ltd';
select test.check((select id from test.ids where name = 'public') is not null, 'a registration with a name already in use is kept for staff to compare');

select test.act_as('d2222222-2222-4222-8222-222222222222', 'dddddddd-0000-4000-8000-000000000002');
do $$
declare
  v_public bigint := (select id from test.ids where name = 'public');
  v_main bigint := (select a.id from public.vendor_addresses a where a.vendor_id = (select id from test.ids where name = 'public'));
  v jsonb;
begin
  v := public.save_vendor(v_public, '{"company_name":"red fort outdoor pvt ltd","email":"new@example.invalid","status":1}', jsonb_build_array(jsonb_build_object('id', v_main, 'address', '5 New Road', 'state', 'Gujarat', 'is_default', true)));
  perform test.check(v ->> 'email' = 'new@example.invalid', 'a name already used twice does not block other edits');
  perform test.check(v ->> 'vendor_document_file_name' = 'gst.pdf', 'and the document from the public form stays');
end
$$;

-- ── What the Android app and the old dashboard write ──────────────────────
do $$
declare
  v_debit bigint := (select id from test.ids where name = 'debit');
  v jsonb;
  v_id bigint;
begin
  update public.vendors set opening_balance = 0, payment_term_value = null, contact_person = 'From the phone' where id = v_debit;
  perform test.check((select opening_balance = 250 and opening_balance_type = 'debit' and contact_person = 'From the phone' from public.vendors where id = v_debit), 'a balance entered bill by bill stays the sum of its bills');

  insert into public.vendors (company_name, opening_balance, payment_term_value, status) values ('Phone Media', 75, 30, 1) returning id into v_id;
  insert into public.vendor_addresses (vendor_id, address, state, city, country, country_code, is_default) values (v_id, '6 Hill Road', 'Goa', 'Panaji', 'India', 'IN', true);
  insert into test.ids values ('phone', v_id);
  perform test.check((select opening_balance_type is null and dispatch_same_as_billing from public.vendors where id = v_id), 'a vendor added there has no side and dispatches from its billing address');

  v := public.save_vendor(v_id, '{"company_name":"Phone Media","payment_term_months":2,"opening_balance":80,"opening_balance_type":"debit"}');
  update public.vendors set payment_term_value = null, opening_balance = 90 where id = v_id;
  perform test.check((select payment_term_months = 2 and opening_balance = 90 and opening_balance_type = 'debit' from public.vendors where id = v_id), 'months and the side stay when the phone saves without knowing them');
  update public.vendors set payment_term_value = 15 where id = v_id;
  perform test.check((select payment_term_value = 15 and payment_term_months is null from public.vendors where id = v_id), 'days typed there replace the months');
end
$$;

-- ── Documents ─────────────────────────────────────────────────────────────
reset role;
-- The file from the public form, uploaded by the API: no staff member owns it. And
-- one of Red Fort's that no record names, left by an upload that stopped halfway.
insert into storage.objects (bucket_id, name) values ('Dikho', 'vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf'), ('Dikho', 'clients_documents/1/other.pdf');
insert into storage.objects (bucket_id, name) select 'Dikho', format('vendors_documents/%s/9-loose.pdf', id) from test.ids where name = 'fort';
select test.act_as('d2222222-2222-4222-8222-222222222222', 'dddddddd-0000-4000-8000-000000000002');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v_debit bigint := (select id from test.ids where name = 'debit');
  v_public bigint := (select id from test.ids where name = 'public');
  v_count integer;
begin
  insert into storage.objects (bucket_id, name) values ('Dikho', format('vendors_documents/%s/1-gst.pdf', v_fort)), ('Dikho', format('vendors_documents/%s/2-pan.png', v_fort));
  insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type)
  values (v_fort, 'gst.pdf', format('vendors_documents/%s/1-gst.pdf', v_fort), 1200, 'application/pdf');
  insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type)
  values (v_fort, 'pan.png', format('vendors_documents/%s/2-pan.png', v_fort), 900, 'image/png');
  perform test.check((select bool_and(uploaded_by = 'd2222222-2222-4222-8222-222222222222') from public.vendor_documents where vendor_id = v_fort), 'a document records who added it');
  perform test.check((select vendor_document_file_name = 'gst.pdf' and vendor_document_file_path = format('vendors_documents/%s/1-gst.pdf', v_fort) from public.vendors where id = v_fort), 'the first one is the one Android shows');

  insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type)
  values (v_public, 'pan.pdf', format('vendors_documents/%s/1-pan.pdf', v_public), 700, 'application/pdf');
  perform test.check((select vendor_document_file_name from public.vendors where id = v_public) = 'gst.pdf', 'a document from the public form keeps its place');
  update public.vendors set vendor_document_file_path = null, vendor_document_file_name = null where id = v_public;
  perform test.check((select vendor_document_file_name from public.vendors where id = v_public) = 'pan.pdf', 'once it is removed the first of the others takes over');
  update public.vendors set vendor_document_file_path = 'vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf', vendor_document_file_name = 'gst.pdf' where id = v_public;

  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'vendors_documents/%s/x.pdf', 1, 'application/pdf')$f$, v_debit, v_fort), '23514', 'a document cannot point into another vendor''s folder');
  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'vendors_documents/public/x.pdf', 1, 'application/pdf')$f$, v_debit), '23514', 'nor into the public one');
  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type, uploaded_by) values (%s, 'x.pdf', 'vendors_documents/%s/x.pdf', 1, 'application/pdf', 'd1111111-1111-4111-8111-111111111111')$f$, v_fort, v_fort), '42501', 'nor be added in someone else''s name');
  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (%s, 'x.html', 'vendors_documents/%s/x.html', 1, 'text/html')$f$, v_fort, v_fort), '23514', 'only PDF and pictures');
  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'vendors_documents/%s/x.pdf', 10485761, 'application/pdf')$f$, v_fort, v_fort), '23514', 'at most 10 MB');
  update public.vendor_documents set file_name = 'other.pdf' where vendor_id = v_fort;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a document is never rewritten');

  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'vendors_documents/987654321/x.pdf')$f$, '42501', 'no upload for a vendor that does not exist');
  perform test.expect_error($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'vendors_documents/public/x.pdf')$f$, '42501', 'no upload into the public folder');
  update storage.objects set name = format('vendors_documents/%s/replaced.pdf', v_fort) where name like 'vendors_documents/%';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a stored file is never replaced');

  -- A file goes after the record that names it, never before.
  delete from storage.objects where name = format('vendors_documents/%s/2-pan.png', v_fort);
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a file that is still a document cannot be deleted');
  delete from storage.objects where name = 'vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'nor one from the public form that the vendor still names');
  delete from public.vendor_documents where vendor_id = v_fort and file_name = 'gst.pdf';
  perform test.check((select vendor_document_file_name from public.vendors where id = v_fort) = 'pan.png', 'Android shows the next document');
  delete from storage.objects where name = format('vendors_documents/%s/1-gst.pdf', v_fort);
  get diagnostics v_count = row_count;
  perform test.check(v_count = 1, 'then the file can go');

  perform test.expect_error($f$select public.delete_vendors(array[1])$f$, 'PT403', 'editing does not include deleting vendors');
end
$$;
reset role;

-- ── Cara may add a vendor with its documents, and change nothing after ────
select test.act_as('d6666666-6666-4666-8666-666666666666', 'dddddddd-0000-4000-8000-000000000006');
do $$
declare
  v jsonb;
  v_id bigint;
  v_count integer;
begin
  v := public.save_vendor(null, '{"company_name":"Cara Signs","dispatch_same_as_billing":false,"opening_balance":5}', '[{"is_default":true,"state":"Goa"},{"state":"Kerala"}]', '[{"address_line1":"x","is_default":true}]', '[{"bill_number":"1","total_amount":10}]');
  v_id := (v ->> 'id')::bigint;
  perform test.check((v ->> 'opening_balance')::numeric = 10 and jsonb_array_length(v -> 'vendor_addresses') = 2, 'someone who may only add vendors can add one with everything');
  insert into storage.objects (bucket_id, name) values ('Dikho', format('vendors_documents/%s/1-a.pdf', v_id));
  insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (v_id, 'a.pdf', format('vendors_documents/%s/1-a.pdf', v_id), 10, 'application/pdf');
  perform test.check((select vendor_document_file_name from public.vendors where id = v_id) = 'a.pdf', 'and its document shows on Android');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Cara Signs 2"}')$f$, v_id), 'PT403', 'but not edit it');
  delete from public.vendor_documents where vendor_id = v_id;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'nor remove the document');
  delete from storage.objects where name = format('vendors_documents/%s/1-a.pdf', v_id);
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'nor its file');
  delete from storage.objects where name like '%/9-loose.pdf';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'nor a file nobody names');
end
$$;
reset role;

-- ── Vera reads and changes nothing ────────────────────────────────────────
select test.act_as('d3333333-3333-4333-8333-333333333333', 'dddddddd-0000-4000-8000-000000000003');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v_debit bigint := (select id from test.ids where name = 'debit');
  v_count integer;
begin
  perform test.check((select count(*) from public.vendor_opening_bills where vendor_id = v_debit) = 3, 'a viewer sees the bills');
  perform test.check((select count(*) from public.vendor_documents where vendor_id = v_fort) = 1, 'and the documents');
  perform test.check((select count(*) from public.vendor_dispatch_addresses) = 1, 'and the dispatch addresses');
  perform test.check((select count(*) from storage.objects where name like 'vendors_documents/%') = 4, 'and can open the files');
  perform test.expect_error($f$select public.save_vendor(null, '{"company_name":"Vera Co"}', '[{"is_default":true}]')$f$, 'PT403', 'a viewer cannot add a vendor');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Vera Co"}')$f$, v_fort), 'PT403', 'or edit one');
  perform test.expect_error(format($f$select public.delete_vendors(array[%s])$f$, v_debit), 'PT403', 'or delete one');
  perform test.expect_error(format($f$insert into public.vendor_dispatch_addresses (vendor_id) values (%s)$f$, v_fort), '42501', 'or add an address directly');
  perform test.expect_error(format($f$insert into public.vendor_opening_bills (vendor_id, bill_number, total_amount) values (%s, '9', 1)$f$, v_fort), '42501', 'or a bill');
  perform test.expect_error(format($f$insert into public.vendor_documents (vendor_id, file_name, file_path, file_size, mime_type) values (%s, 'x.pdf', 'vendors_documents/%s/x.pdf', 1, 'application/pdf')$f$, v_fort, v_fort), '42501', 'or a document');
  perform test.expect_error(format($f$insert into storage.objects (bucket_id, name) values ('Dikho', 'vendors_documents/%s/x.pdf')$f$, v_fort), '42501', 'or upload a file');
  update public.vendor_opening_bills set total_amount = 1;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a direct change touches nothing');
  update public.vendor_dispatch_addresses set city = 'x';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'on an address either');
  delete from public.vendor_opening_bills;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'a direct delete touches nothing');
  delete from public.vendor_dispatch_addresses;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'on an address either');
  delete from storage.objects where name like 'vendors_documents/%';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'and removes no file');
end
$$;
reset role;

-- ── Nia sees nothing; signed-out callers get nothing ──────────────────────
select test.act_as('d5555555-5555-4555-8555-555555555555', 'dddddddd-0000-4000-8000-000000000005');
do $$
declare
  v_count integer;
begin
  perform test.check((select count(*) from public.vendor_dispatch_addresses) + (select count(*) from public.vendor_opening_bills) + (select count(*) from public.vendor_documents) = 0, 'without vendors.view none of it shows');
  perform test.check((select count(*) from storage.objects where name like 'vendors_documents/%') = 0, 'nor the files');
  delete from storage.objects;
  get diagnostics v_count = row_count;
  perform test.check(v_count = 0, 'and no file can be deleted by someone who cannot see who uses it');
end
$$;
reset role;
select test.act_as_anon();
select test.expect_error($$select * from public.vendor_dispatch_addresses$$, '42501', 'anon cannot read addresses');
select test.expect_error($$select * from public.vendor_opening_bills$$, '42501', 'anon cannot read bills');
select test.expect_error($$select * from public.vendor_documents$$, '42501', 'anon cannot read documents');
select test.expect_error($$select public.save_vendor(null, '{"company_name":"Anon"}', '[{"is_default":true}]')$$, '42501', 'anon cannot save a vendor');
select test.expect_error($$select public.delete_vendors(array[1])$$, '42501', 'anon cannot delete one');
select test.check((select count(*) from storage.objects) = 0, 'anon sees no files');
reset role;

-- ── Deleting ──────────────────────────────────────────────────────────────
-- A purchase order points to Red Fort's address. A sales order to a client of the
-- same name as "Debit Heavy" is no reason to keep that vendor.
insert into public.salesorder (order_number, company, vendor_address_id)
select 'T/PO/9', 'Red Fort Outdoor Pvt Ltd', a.id from public.vendor_addresses a where a.vendor_id = (select id from test.ids where name = 'fort');
insert into public.salesorder (order_number, company) values ('T/SO/9', 'Debit Heavy');

-- An address a purchase order uses: Sam cannot see orders, and is still stopped.
select test.act_as('d2222222-2222-4222-8222-222222222222', 'dddddddd-0000-4000-8000-000000000002');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v_used bigint := (select a.id from public.vendor_addresses a where a.vendor_id = (select id from test.ids where name = 'fort'));
  v jsonb;
begin
  perform test.check((select count(*) from public.salesorder) = 0, 'Sam cannot see any order');
  perform test.expect_error(format($f$select public.save_vendor(%s, '{"company_name":"Red Fort Outdoor Pvt Ltd"}', '[{"address":"8 New Road","is_default":true}]')$f$, v_fort), 'PT409', 'an address with purchase orders cannot be left out');
  perform test.expect_error(format($f$delete from public.vendor_addresses where id = %s$f$, v_used), 'PT409', 'or deleted directly');
  v := public.save_vendor(v_fort, '{"company_name":"Red Fort Outdoor Pvt Ltd"}', jsonb_build_array(
    jsonb_build_object('address', '8 New Road', 'state', 'Gujarat', 'is_default', true), jsonb_build_object('id', v_used, 'address', '1 Ring Road', 'state', 'Gujarat')));
  perform test.check((select count(*) from public.vendor_addresses where vendor_id = v_fort) = 2, 'it can stop being the main one');
end
$$;
reset role;
select test.check((select a.address from public.salesorder s join public.vendor_addresses a on a.id = s.vendor_address_id where s.order_number = 'T/PO/9') = '1 Ring Road', 'the purchase order keeps the address it was made with');

select test.act_as('d4444444-4444-4444-8444-444444444444', 'dddddddd-0000-4000-8000-000000000004');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v_debit bigint := (select id from test.ids where name = 'debit');
  v_public bigint := (select id from test.ids where name = 'public');
  v jsonb;
  v_count integer;
begin
  v := public.delete_vendors(array[v_fort, v_debit, v_debit, 987654321]);
  perform test.check(v -> 'deleted' = jsonb_build_array(v_debit), 'the vendor without purchase orders is deleted, once');
  perform test.check(jsonb_array_length(v -> 'kept') = 1 and v -> 'kept' -> 0 ->> 'name' = 'Red Fort Outdoor Pvt Ltd' and v -> 'kept' -> 0 ->> 'reason' = 'This vendor has purchase orders, so it cannot be deleted. Make it inactive instead.', 'the one with purchase orders is kept, with the reason');
  perform test.check(v -> 'files' = '[]'::jsonb, 'no files to remove for it');
  perform test.check(not exists (select 1 from public.vendor_opening_bills where vendor_id = v_debit) and not exists (select 1 from public.vendor_addresses where vendor_id = v_debit), 'its bills and addresses went with it');
  perform test.expect_error(format($f$delete from public.vendors where id = %s$f$, v_fort), 'PT409', 'a direct delete is stopped too');

  v := public.delete_vendors(array[v_public]);
  perform test.check(v -> 'deleted' = jsonb_build_array(v_public), 'a registration can be deleted');
  perform test.check(v -> 'files' @> '["vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf"]' and jsonb_array_length(v -> 'files') = 2, 'both its documents are listed for removal, the public one too');
  delete from storage.objects where name = 'vendors_documents/public/0f0f0f0f-0000-4000-8000-000000000001.pdf';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 1, 'and whoever may delete vendors may remove them');

  delete from storage.objects where name like '%/9-loose.pdf';
  get diagnostics v_count = row_count;
  perform test.check(v_count = 1, 'and a file nobody names');

  perform test.expect_error($f$select public.delete_vendors('{}')$f$, 'PT400', 'nothing chosen is refused');
  perform test.expect_error($f$select public.delete_vendors(null)$f$, 'PT400', 'so is nothing at all');
  perform test.expect_error($f$select public.delete_vendors((select array_agg(x::bigint) from generate_series(1, 101) as x))$f$, 'PT400', 'at most 100 at a time');
end
$$;
reset role;
update public.vendors set status = 0 where id = (select id from test.ids where name = 'fort');
select test.act_as('d4444444-4444-4444-8444-444444444444', 'dddddddd-0000-4000-8000-000000000004');
select test.check(public.delete_vendors(array[(select id from test.ids where name = 'fort')]) -> 'kept' -> 0 ->> 'reason' = 'This vendor has purchase orders, so it cannot be deleted.', 'an inactive one is not told to become inactive');
reset role;

delete from public.salesorder where order_number = 'T/PO/9';

-- A row rule that quietly stops a delete: the vendor must not be called deleted,
-- or the dashboard would remove the files of a vendor that is still there.
create policy "test: fort stays" on public.vendors as restrictive for delete to authenticated
  using (company_name <> 'Red Fort Outdoor Pvt Ltd');
select test.act_as('d4444444-4444-4444-8444-444444444444', 'dddddddd-0000-4000-8000-000000000004');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v jsonb := public.delete_vendors(array[v_fort]);
begin
  perform test.check(v -> 'deleted' = '[]'::jsonb and jsonb_array_length(v -> 'kept') = 1, 'a delete that did nothing is not called a delete');
  perform test.check(v -> 'files' = '[]'::jsonb, 'and none of its files are listed for removal');
  perform test.check(exists (select 1 from public.vendors where id = v_fort), 'the vendor is still there');
end
$$;
reset role;
drop policy "test: fort stays" on public.vendors;

select test.act_as('d4444444-4444-4444-8444-444444444444', 'dddddddd-0000-4000-8000-000000000004');
do $$
declare
  v_fort bigint := (select id from test.ids where name = 'fort');
  v jsonb := public.delete_vendors(array[v_fort]);
begin
  perform test.check(v -> 'deleted' = jsonb_build_array(v_fort), 'once its purchase order is gone the vendor can be deleted');
  perform test.check(v -> 'files' = jsonb_build_array(format('vendors_documents/%s/2-pan.png', v_fort)), 'a document named twice is listed once');
end
$$;
reset role;

rollback;
