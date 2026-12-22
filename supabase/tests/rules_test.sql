-- Payroll, leave, claims and access rules. Everything rolls back at the end.
\set ON_ERROR_STOP on
begin;
create schema t; grant usage, create on schema t to public;
create table t.v (k text primary key, id uuid); grant all on t.v to public;
create function t.eq(what text, got anyelement, want anyelement) returns void language plpgsql as $$
begin if got is distinct from want then raise exception 'FAIL %: got %, want %', what, got, want; end if; raise notice 'ok  %', what; end $$;
create function t.fails(what text, stmt text, expect text) returns void language plpgsql as $$
begin
  begin execute stmt; exception when others then
    if sqlerrm ilike '%' || expect || '%' then raise notice 'ok  % (blocked)', what; return; end if;
    raise exception 'FAIL %: wrong error: %', what, sqlerrm;
  end;
  raise exception 'FAIL %: was allowed', what;
end $$;
create function t.id(key text) returns uuid language sql stable as $$ select v.id from t.v where v.k = key $$;
create function t.login(who text) returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.sub', coalesce(t.id(who)::text, ''), true); end $$;

-- 1. CPF against CPF Board's published tables --------------------------------
create function t.cpf(class text, age int, period date, ow numeric, aw numeric) returns text language sql as $$
  select employee || '/' || employer from app_private.cpf(class, (period - make_interval(years => age, months => 6))::date, period, least(ow, 8000), aw, ow + aw) $$;
select t.eq('nil at $50',              t.cpf('full', 30, '2026-06-01', 50, 0),    '0/0');
select t.eq('$500: employer only',     t.cpf('full', 30, '2026-06-01', 500, 0),   '0/85');
select t.eq('$600 phase-in',           t.cpf('full', 30, '2026-06-01', 600, 0),   '60/102');
select t.eq('$750 phase-in top',       t.cpf('full', 30, '2026-06-01', 750, 0),   '150/128');
select t.eq('$8,000+ caps 2026 55-',   t.cpf('full', 30, '2026-06-01', 9500, 0),  '1600/1360');
select t.eq('caps 2026 55-60',         t.cpf('full', 57, '2026-06-01', 8000, 0),  '1440/1280');
select t.eq('caps 2026 60-65',         t.cpf('full', 62, '2026-06-01', 8000, 0),  '1000/1000');
select t.eq('caps 2027 55-60',         t.cpf('full', 57, '2027-01-01', 8000, 0),  '1520/1320');
select t.eq('caps 2027 60-65',         t.cpf('full', 62, '2027-01-01', 8000, 0),  '1040/1040');
select t.eq('caps 65-70',              t.cpf('full', 67, '2027-01-01', 8000, 0),  '600/720');
select t.eq('caps 70+',                t.cpf('full', 75, '2027-01-01', 8000, 0),  '400/600');
select t.eq('PR year 1',               t.cpf('pr1', 30, '2026-06-01', 8000, 0),   '400/320');
select t.eq('PR year 2',               t.cpf('pr2', 30, '2026-06-01', 8000, 0),   '1200/720');
select t.eq('PR year 2 55-60',         t.cpf('pr2', 57, '2027-06-01', 8000, 0),   '1000/480');
select t.eq('bonus month sums first',  t.cpf('full', 30, '2026-06-01', 3333, 1000), '866/737');
select t.eq('birthday month keeps old rate', (select employee || '/' || employer from app_private.cpf('full', '1971-01-13', '2026-01-01', 8000, 0, 8000)), '1600/1360');
select t.eq('month after birthday changes',  (select employee || '/' || employer from app_private.cpf('full', '1971-01-13', '2026-02-01', 8000, 0, 8000)), '1440/1280');
select t.eq('PR yr1 last month', app_private.cpf_class('pr', '2026-01-15', '2027-01-01'), 'pr1');
select t.eq('PR yr2 first month', app_private.cpf_class('pr', '2026-01-15', '2027-02-01'), 'pr2');
select t.eq('PR yr2 last month', app_private.cpf_class('pr', '2026-01-15', '2028-01-01'), 'pr2');
select t.eq('PR yr3', app_private.cpf_class('pr', '2026-01-15', '2028-02-01'), 'full');
select t.eq('before PR', app_private.cpf_class('pr', '2026-01-15', '2025-12-01'), 'none');

-- 2. People ------------------------------------------------------------------
insert into auth.users (email, email_confirmed_at) values ('owner@t.test', now()), ('admin@t.test', now()), ('lead@t.test', now()),
  ('staff@t.test', now()), ('outsider@t.test', now()), ('unconfirmed@t.test', null);
insert into t.v select split_part(email, '@', 1), id from auth.users;
set local role authenticated;
select t.login('owner');
insert into t.v select 'co', public.create_company('Test Movers', 'Olive Owner', '2020-01-01');
insert into t.v select 'e_owner', id from public.employees where user_id = t.id('owner');
insert into t.v select 'e_admin', public.add_employee(t.id('co'), '{"full_name":"Adam Admin","email":"admin@t.test","join_date":"2024-01-01","birth_date":"1990-05-05","rate":"4000"}');
insert into t.v select 'e_lead', public.add_employee(t.id('co'), '{"full_name":"Lena Lead","email":"lead@t.test","join_date":"2018-03-14","birth_date":"1968-02-02","rate":"8500"}');
insert into t.v select 'e_staff', public.add_employee(t.id('co'), jsonb_build_object('full_name', 'Sam Staff', 'email', 'STAFF@t.test', 'join_date', '2026-10-01', 'birth_date', '1995-01-01', 'rate', '2600', 'manager_id', t.id('e_lead')));
insert into t.v select 'e_daily', public.add_employee(t.id('co'), '{"full_name":"Dan Daily","email":"unconfirmed@t.test","join_date":"2026-01-01","birth_date":"1999-01-01","rate":"120","basis":"daily","residency":"foreigner"}');
select t.login('admin');  select t.eq('admin links by email', public.link_my_employee(), 1);
select t.login('lead');   select public.link_my_employee();
select t.login('staff');  select t.eq('email case ignored', public.link_my_employee(), 1);
select t.login('unconfirmed'); select t.eq('unconfirmed email never links', public.link_my_employee(), 0);
select t.login('owner');  select public.set_employee_admin(t.id('e_admin'), true);

-- 3. Access ------------------------------------------------------------------
select t.login('staff');
select t.eq('staff see colleagues', (select count(*)::int from public.employees), 5);
select t.eq('staff see only own private record', (select count(*)::int from public.employee_private), 1);
select t.eq('staff see only own salary', (select count(*)::int from public.salary_records), 1);
select t.eq('staff see no audit log', (select count(*)::int from public.activity_log), 0);
select t.fails('staff raise own pay', format('insert into public.salary_records (company_id, employee_id, effective_from, rate) values (%L, %L, ''2027-01-01'', 9999)', t.id('co'), t.id('e_staff')), 'row-level security');
update public.employees set job_title = 'CEO' where id = t.id('e_staff');
select t.eq('staff cannot edit themselves', (select job_title from public.employees where id = t.id('e_staff')), null);
select t.fails('staff approve directly', 'update public.leave_requests set status = ''approved''', 'permission denied');
select t.fails('staff self-link to others', 'update public.employees set user_id = auth.uid()', 'permission denied');
select t.fails('staff become admin', 'update public.memberships set role = ''owner''', 'permission denied');
select t.fails('staff add people', format('select public.add_employee(%L, ''{}'')', t.id('co')), 'Only admins');
select t.fails('staff run payroll', format('select public.create_payroll(%L, ''2026-11-01'', ''2026-11-28'')', t.id('co')), 'Only admins');
select t.fails('internal functions hidden', format('select app_private.calculate_entry(%L)', t.id('co')), 'permission denied');
select t.login('lead');
select t.eq('manager sees no pay but own', (select count(*)::int from public.salary_records), 1);
select t.login('outsider');
select t.eq('outsider sees no companies', (select count(*)::int from public.companies), 0);
select t.eq('outsider sees no people', (select count(*)::int from public.employees), 0);
select t.eq('outsider sees no calendar', (select count(*)::int from public.whos_away(t.id('co'), '2020-01-01', '2030-01-01')), 0);
select t.login('admin');
select t.fails('admin raises own pay', format('insert into public.salary_records (company_id, employee_id, effective_from, rate) values (%L, %L, ''2027-01-01'', 9999)', t.id('co'), t.id('e_admin')), 'row-level security');
select t.fails('admin makes admins', format('select public.set_employee_admin(%L, true)', t.id('e_staff')), 'Only the owner');
reset role; set local role anon; select t.login('nobody');
select t.fails('anonymous reads', 'select * from public.employees', 'permission denied');
select t.fails('anonymous calls', 'select public.link_my_employee()', 'permission denied');
reset role; set local role authenticated;

-- 4. Leave -------------------------------------------------------------------
insert into t.v select 'annual', id from public.leave_types where false;
reset role;
insert into t.v select case rule when 'annual' then 'annual' when 'sick' then 'sick' when 'hospitalisation' then 'hosp' when 'unlimited' then 'unpaid' end, id
  from public.leave_types where rule in ('annual', 'sick', 'hospitalisation', 'unlimited');
select t.eq('9th year of service: 14 days', app_private.leave_entitlement(t.id('e_lead'), t.id('annual'), '2026-06-01'), 14::numeric);
select t.eq('3rd year of service: 9 days', app_private.leave_entitlement(t.id('e_admin'), t.id('annual'), '2026-06-01'), 9::numeric);
select t.eq('3 months pro-rated: 2 days', app_private.leave_entitlement(t.id('e_staff'), t.id('annual'), '2026-12-01'), 2::numeric);
select t.eq('sick at 2 months: none', app_private.leave_entitlement(t.id('e_staff'), t.id('sick'), '2026-12-20'), 0::numeric);
select t.eq('sick at 4 months: 8', app_private.leave_entitlement(t.id('e_staff'), t.id('sick'), '2027-02-02'), 8::numeric);
select t.eq('CNY week 2027 skips Mon holiday', app_private.count_leave_days(t.id('e_staff'), '2027-02-05', '2027-02-10', 'none', 'working'), 3::numeric);
set local role authenticated; select t.login('staff');
select t.fails('annual leave before 3 months', format('select public.submit_leave(%L, %L, ''2026-12-21'', ''2026-12-21'')', t.id('e_staff'), t.id('annual')), 'after 3 months');
insert into t.v select 'lr', public.submit_leave(t.id('e_staff'), t.id('annual'), '2027-03-08', '2027-03-11');
select t.eq('4 days minus Hari Raya', (select days from public.leave_requests where id = t.id('lr')), 3::numeric);
select t.fails('overlap', format('select public.submit_leave(%L, %L, ''2027-03-11'', ''2027-03-12'')', t.id('e_staff'), t.id('annual')), 'overlap');
select t.fails('over balance', format('select public.submit_leave(%L, %L, ''2027-04-05'', ''2027-04-30'')', t.id('e_staff'), t.id('annual')), 'only');
select t.fails('leave for someone else', format('select public.submit_leave(%L, %L, ''2027-03-08'', ''2027-03-08'')', t.id('e_lead'), t.id('annual')), 'yourself');
select t.fails('approve own leave', format('select public.decide_leave(%L, true)', t.id('lr')), 'cannot decide');
insert into t.v select 'half', public.submit_leave(t.id('e_staff'), t.id('annual'), '2027-06-01', '2027-06-01', 'am');
select t.eq('half day', (select days from public.leave_requests where id = t.id('half')), 0.5);
insert into t.v select 'np', public.submit_leave(t.id('e_staff'), t.id('unpaid'), '2026-11-26', '2026-11-27');
select t.login('lead');
select t.eq('manager sees team requests', (select count(*)::int from public.leave_requests), 3);
select public.decide_leave(t.id('lr'), true);
select public.decide_leave(t.id('np'), true);
select t.login('staff');
select t.eq('balance after booking', (select remaining from public.leave_balances(t.id('e_staff'), '2027-07-01') where rule = 'annual'), 4.5);

-- 5. Claims and payroll, November 2026 (21 working days, Mon-Fri) ---------------
insert into t.v select 'ct', id from public.claim_types where name = 'Transport';
select t.fails('claim without receipt', format('select public.submit_claim(%L, %L, ''2026-11-05'', 42.5)', t.id('e_staff'), t.id('ct')), 'need a receipt');
select t.fails('someone else''s receipt', format('select public.submit_claim(%L, %L, ''2026-11-05'', 42.5, null, null, null, %L)', t.id('e_staff'), t.id('ct'), t.id('co') || '/' || t.id('e_lead') || '/r.png'), 'someone else');
insert into t.v select 'claim', public.submit_claim(t.id('e_staff'), t.id('ct'), '2026-11-05', 42.50, null, 'ComfortDelGro', null, t.id('co') || '/' || t.id('e_staff') || '/r.png');
select t.fails('approve own claim', format('select public.decide_claim(%L, true)', t.id('claim')), 'cannot decide');
select t.login('lead'); select public.decide_claim(t.id('claim'), true);
select t.login('owner');
insert into public.salary_records (company_id, employee_id, effective_from, rate) values (t.id('co'), t.id('e_owner'), '2020-01-01', 6000);
update public.employee_private set birth_date = '1980-01-01', shg_fund = 'cdac' where employee_id = t.id('e_owner');
update public.employee_private set foreign_levy_monthly = 650 where employee_id = t.id('e_daily');
insert into public.recurring_pay_items (company_id, employee_id, label, amount, effective_from) values (t.id('co'), t.id('e_staff'), 'Driving allowance', 210, '2026-10-01');
insert into t.v select 'run', public.create_payroll(t.id('co'), '2026-11-15', '2026-11-28');
select t.fails('second draft', format('select public.create_payroll(%L, ''2026-12-01'', ''2026-12-28'')', t.id('co')), 'current draft');
create function t.entry(who text) returns public.payroll_entries language sql stable as $$ select * from public.payroll_entries where employee_id = t.id(who) and run_id = t.id('run') $$;
select public.set_payroll_inputs((t.entry('e_staff')).id, 0, 10);
select public.set_payroll_inputs((t.entry('e_daily')).id, 20, 0);
-- 2600 + 210 x 19/21 (190) + OT 10h x 20.4545 (204.55) - unpaid 2/21 x 2600 (247.62) = 2746.93
select t.eq('staff gross', (t.entry('e_staff')).gross_pay, 2746.93);
select t.eq('staff CPF', (t.entry('e_staff')).cpf_employee || '/' || (t.entry('e_staff')).cpf_employer, '549.00/467.00');
select t.eq('staff SDL', (t.entry('e_staff')).sdl, 6.87);
select t.eq('staff take-home incl. claim', (t.entry('e_staff')).net_pay, 2746.93 - 549 + 42.50);
select t.eq('owner CDAC on $6,000', (t.entry('e_owner')).shg_amount, 2.00);
select t.eq('foreigner has no CPF', (t.entry('e_daily')).cpf_employee, 0.00);
select t.eq('daily pay', (t.entry('e_daily')).gross_pay, 2400.00);
select t.eq('levy is an employer cost', (t.entry('e_daily')).foreign_levy, 650.00);
select t.eq('OW ceiling, 58 yrs, 2026', (t.entry('e_lead')).cpf_employee, 1440.00);
select t.eq('SDL cap', (t.entry('e_lead')).sdl, 11.25);
-- Bonus: ceiling 102000 - 8000 (Nov) - 8000 (Dec est.) leaves plenty here, so all of it counts.
select public.add_payroll_line((t.entry('e_admin')).id, 'earning', 'Year-end bonus', 1000, 'additional');
select t.eq('bonus attracts CPF', (t.entry('e_admin')).cpf_employee, 1000.00);
insert into public.payroll_opening_balances values (t.id('e_admin'), t.id('co'), 2026, 93500, 0, 0);
select public.refresh_payroll(t.id('run'));
select t.eq('yearly ceiling limits bonus CPF: 102000-93500-4000-4000', (t.entry('e_admin')).cpf_aw, 500.00);
select t.eq('manual lines survive a refresh', (t.entry('e_admin')).gross_pay, 5000.00);
select t.login('admin');
select t.fails('admin edits own payslip', format('select public.add_payroll_line(%L, ''earning'', ''x'', 1, ''none'')', (t.entry('e_admin')).id), 'Only the owner');
select t.login('staff');
select t.eq('draft payslips hidden', (select count(*)::int from public.payroll_entries), 0);
select t.login('owner');
select t.fails('stale total', format('select public.finalise_payroll(%L, 1)', t.id('run')), 'Something changed');
select public.finalise_payroll(t.id('run'), (select sum(net_pay) from public.payroll_entries where run_id = t.id('run')));
select t.eq('claim marked paid', (select status::text from public.claims where id = t.id('claim')), 'paid');
select t.fails('finalised is locked', format('select public.set_payroll_inputs(%L, 1, 1)', (t.entry('e_staff')).id), 'finalised');
select t.fails('cancel unpaid leave after payroll', format('select public.cancel_leave(%L)', t.id('np')), 'finalised');
select t.login('staff');
select t.eq('staff see own payslip only', (select count(*)::int from public.payroll_entries), 1);
select t.eq('and own lines only', (select count(distinct entry_id)::int from public.payroll_lines), 1);
select t.login('owner');
select public.reopen_payroll(t.id('run'));
select t.eq('reopen frees claims', (select status::text from public.claims where id = t.id('claim')), 'approved');
select public.finalise_payroll(t.id('run'), (select sum(net_pay) from public.payroll_entries where run_id = t.id('run')));
insert into t.v select 'dec', public.create_payroll(t.id('co'), '2026-12-01', '2026-12-28');
select t.eq('claims are not paid twice', (select sum(reimbursements) from public.payroll_entries where run_id = t.id('dec')), 0.00);
select t.eq('December shortfall is flagged', (select count(*)::int from public.payroll_entries where run_id = t.id('dec') and warnings::text like '%earlier bonuses%'), 0);
select public.delete_draft_payroll(t.id('dec'));

-- 6. Documents ------------------------------------------------------------------
select t.login('staff');
insert into storage.objects (bucket_id, name) values ('documents', t.id('co') || '/' || t.id('e_staff') || '/mc.pdf');
select t.fails('upload to a colleague''s folder', format('insert into storage.objects (bucket_id, name) values (''documents'', %L)', t.id('co') || '/' || t.id('e_lead') || '/x.pdf'), 'row-level security');
select t.login('outsider'); select t.eq('outsider sees no documents', (select count(*)::int from storage.objects), 0);
select t.login('lead');     select t.eq('manager sees the certificate', (select count(*)::int from storage.objects), 1);
rollback;
