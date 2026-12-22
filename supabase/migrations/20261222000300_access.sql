-- Who can read and change what. Row level security is on for every table.
-- Requests, decisions and payroll have no direct write access at all: they go
-- through the functions in the next migration.

create or replace function app_private.has_role(cid uuid, roles public.member_role[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.memberships m
                 where m.company_id = cid and m.user_id = (select auth.uid()) and m.role = any (roles));
$$;
create or replace function app_private.is_member(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(cid, '{owner,admin,employee}');
$$;
create or replace function app_private.is_admin(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(cid, '{owner,admin}');
$$;
create or replace function app_private.is_owner(cid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.has_role(cid, '{owner}');
$$;
create or replace function app_private.is_self(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e where e.id = eid and e.user_id = (select auth.uid()));
$$;
create or replace function app_private.manages(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
                 join public.employees m on m.id = e.manager_id
                 where e.id = eid and m.user_id = (select auth.uid())
                   and (m.last_day is null or m.last_day >= current_date));
$$;
-- Admins, or the person's manager. Only the owner may decide their own requests.
create or replace function app_private.can_decide(eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e where e.id = eid
    and (app_private.is_admin(e.company_id) or app_private.manages(eid))
    and (not app_private.is_self(eid) or app_private.is_owner(e.company_id)));
$$;
-- Admins may set pay for others; only the owner may set their own.
create or replace function app_private.can_set_pay(cid uuid, eid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app_private.is_admin(cid) and (not app_private.is_self(eid) or app_private.is_owner(cid));
$$;

do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;

-- Companies
create policy read on public.companies for select to authenticated using (app_private.is_member(id));
create policy change on public.companies for update to authenticated
  using (app_private.is_admin(id)) with check (app_private.is_admin(id));
grant update (name, uen, address, cpf_submission_no, payday, hours_per_day, default_work_days)
  on public.companies to authenticated;

create policy read on public.memberships for select to authenticated
  using (user_id = (select auth.uid()) or app_private.is_admin(company_id));

-- People
create policy read on public.employees for select to authenticated using (app_private.is_member(company_id));
create policy change on public.employees for update to authenticated
  using (app_private.is_admin(company_id)) with check (app_private.is_admin(company_id));
grant update (employee_no, full_name, email, phone, job_title, department_id, manager_id,
              employment_type, join_date, last_day, work_days) on public.employees to authenticated;

create policy read on public.employee_private for select to authenticated
  using (app_private.is_admin(company_id) or app_private.is_self(employee_id));
create policy change on public.employee_private for update to authenticated
  using (app_private.is_admin(company_id)) with check (app_private.is_admin(company_id));
grant update (birth_date, residency, pr_start_date, nric_fin, work_pass_type, pass_expiry, bank_name,
              bank_account, shg_fund, foreign_levy_monthly) on public.employee_private to authenticated;

do $$
declare t text;
begin
  foreach t in array array['salary_records', 'recurring_pay_items', 'payroll_opening_balances'] loop
    execute format('create policy read on public.%I for select to authenticated
      using (app_private.is_admin(company_id) or app_private.is_self(employee_id))', t);
    execute format('create policy add on public.%I for insert to authenticated
      with check (app_private.can_set_pay(company_id, employee_id))', t);
    execute format('create policy change on public.%I for update to authenticated
      using (app_private.can_set_pay(company_id, employee_id))
      with check (app_private.can_set_pay(company_id, employee_id))', t);
    execute format('create policy remove on public.%I for delete to authenticated
      using (app_private.can_set_pay(company_id, employee_id))', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;

  foreach t in array array['departments', 'leave_types', 'claim_types'] loop
    execute format('create policy read on public.%I for select to authenticated
      using (app_private.is_member(company_id))', t);
    execute format('create policy add on public.%I for insert to authenticated
      with check (app_private.is_admin(company_id))', t);
    execute format('create policy change on public.%I for update to authenticated
      using (app_private.is_admin(company_id)) with check (app_private.is_admin(company_id))', t);
    execute format('create policy remove on public.%I for delete to authenticated
      using (app_private.is_admin(company_id))', t);
    execute format('grant insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Leave and claims: read here, write through functions
create policy read on public.leave_entitlements for select to authenticated
  using (app_private.is_admin(company_id) or app_private.is_self(employee_id) or app_private.manages(employee_id));
create policy add on public.leave_entitlements for insert to authenticated
  with check (app_private.can_set_pay(company_id, employee_id));
create policy change on public.leave_entitlements for update to authenticated
  using (app_private.can_set_pay(company_id, employee_id)) with check (app_private.can_set_pay(company_id, employee_id));
create policy remove on public.leave_entitlements for delete to authenticated
  using (app_private.can_set_pay(company_id, employee_id));
grant insert, update, delete on public.leave_entitlements to authenticated;

create policy read on public.leave_requests for select to authenticated
  using (app_private.is_admin(company_id) or app_private.is_self(employee_id) or app_private.manages(employee_id));
create policy read on public.claims for select to authenticated
  using (app_private.is_admin(company_id) or app_private.is_self(employee_id) or app_private.manages(employee_id));

-- Payroll: staff see their own payslips once the run is finalised
create policy read on public.payroll_runs for select to authenticated
  using (app_private.is_admin(company_id) or (status <> 'draft' and app_private.is_member(company_id)));
create policy read on public.payroll_entries for select to authenticated
  using (app_private.is_admin(company_id) or (app_private.is_self(employee_id)
         and exists (select 1 from public.payroll_runs r where r.id = run_id and r.status <> 'draft')));
create policy read on public.payroll_lines for select to authenticated
  using (exists (select 1 from public.payroll_entries e where e.id = entry_id));

-- Reference data
create policy read on public.public_holidays for select to authenticated using (true);
create policy read on public.cpf_ceilings    for select to authenticated using (true);
create policy read on public.cpf_rates       for select to authenticated using (true);
create policy read on public.shg_rates       for select to authenticated using (true);
create policy read on public.activity_log    for select to authenticated using (app_private.is_admin(company_id));

-- Receipts and medical certificates: private bucket, files under company/employee/
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf'])
on conflict (id) do nothing;

create or replace function app_private.document_employee(path text) returns uuid
language sql immutable set search_path = '' as $$
  select case when path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]+$' then split_part(path, '/', 2)::uuid end;
$$;
create or replace function app_private.can_read_document(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
    where e.id = app_private.document_employee(path) and e.company_id::text = split_part(path, '/', 1)
      and (app_private.is_admin(e.company_id) or app_private.is_self(e.id) or app_private.manages(e.id)));
$$;
create or replace function app_private.can_add_document(path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.employees e
    where e.id = app_private.document_employee(path) and e.company_id::text = split_part(path, '/', 1)
      and (app_private.is_admin(e.company_id) or app_private.is_self(e.id)));
$$;
create policy "documents read" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and app_private.can_read_document(name));
create policy "documents add" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and app_private.can_add_document(name));
