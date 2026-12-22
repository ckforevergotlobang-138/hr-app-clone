-- Sign-up, leave and claims.

-- Company set-up -------------------------------------------------------------

create or replace function public.create_company(company_name text, my_name text, my_join_date date default current_date, company_uen text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); mail text; cid uuid; eid uuid;
begin
  select u.email into mail from auth.users u where u.id = uid;
  if uid is null or mail is null then raise exception 'Sign in first'; end if;
  if (select count(*) from public.companies c where c.created_by = uid) >= 5 then
    raise exception 'You have reached the limit of 5 companies';
  end if;

  insert into public.companies (name, uen, created_by) values (trim(company_name), nullif(trim(company_uen), ''), uid)
  returning id into cid;
  insert into public.memberships (company_id, user_id, role) values (cid, uid, 'owner');
  insert into public.employees (company_id, user_id, employee_no, full_name, email, join_date)
  values (cid, uid, 'E001', trim(my_name), mail, my_join_date) returning id into eid;
  insert into public.employee_private (employee_id, company_id) values (eid, cid);

  -- Statutory minimums; change them in Settings to match your own policy.
  insert into public.leave_types (company_id, name, rule, paid, day_count, days_per_year, yearly_increment, max_days, min_service_months, requires_document, sort_order) values
    (cid, 'Annual leave',          'annual',          true,  'working',  7,   1, 14,   3, false, 1),
    (cid, 'Sick leave',            'sick',            true,  'working',  14,  0, null, 3, true,  2),
    (cid, 'Hospitalisation leave', 'hospitalisation', true,  'working',  60,  0, null, 3, true,  3),
    (cid, 'Childcare leave',       'granted',         true,  'working',  6,   0, null, 3, false, 4),
    (cid, 'Maternity leave',       'granted',         true,  'calendar', 112, 0, null, 3, true,  5),
    (cid, 'Paternity leave',       'granted',         true,  'calendar', 28,  0, null, 3, true,  6),
    (cid, 'Shared parental leave', 'granted',         true,  'calendar', 70,  0, null, 3, true,  7),
    (cid, 'Unpaid leave',          'unlimited',       false, 'working',  0,   0, null, 0, false, 8);
  insert into public.claim_types (company_id, name, monthly_limit, requires_receipt) values
    (cid, 'Transport', null, true), (cid, 'Meals', null, true), (cid, 'Medical', null, true),
    (cid, 'Supplies and equipment', null, true), (cid, 'Phone', null, true), (cid, 'Other', null, true);
  return cid;
end $$;

-- Links the signed-in person to employee records that carry their confirmed email.
create or replace function public.link_my_employee() returns integer
language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); mail text; n integer;
begin
  select lower(u.email) into mail from auth.users u where u.id = uid and u.email_confirmed_at is not null;
  if mail is null then return 0; end if;
  with linked as (
    update public.employees e set user_id = uid
    where e.user_id is null and lower(e.email) = mail
      and not exists (select 1 from public.employees x where x.company_id = e.company_id and x.user_id = uid)
    returning e.company_id
  )
  insert into public.memberships (company_id, user_id, role)
  select l.company_id, uid, 'employee' from linked l on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function public.add_employee(cid uuid, details jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare eid uuid; next_no integer; days smallint[];
begin
  if not app_private.is_admin(cid) then raise exception 'Only admins can add employees'; end if;
  perform 1 from public.companies c where c.id = cid for update;
  select coalesce(max(substring(e.employee_no from '^E(\d{1,6})$')::integer), 0) + 1 into next_no
  from public.employees e where e.company_id = cid;
  select c.default_work_days into days from public.companies c where c.id = cid;
  if jsonb_typeof(details -> 'work_days') = 'array' then
    select array_agg(v::smallint) into days from jsonb_array_elements_text(details -> 'work_days') v;
  end if;

  insert into public.employees (company_id, employee_no, full_name, email, phone, job_title, department_id,
                                manager_id, employment_type, join_date, work_days)
  values (cid, 'E' || lpad(next_no::text, 3, '0'), trim(details ->> 'full_name'), lower(trim(details ->> 'email')),
          nullif(details ->> 'phone', ''), nullif(details ->> 'job_title', ''),
          nullif(details ->> 'department_id', '')::uuid, nullif(details ->> 'manager_id', '')::uuid,
          coalesce(nullif(details ->> 'employment_type', ''), 'full_time')::public.employment_type,
          (details ->> 'join_date')::date, days)
  returning id into eid;

  insert into public.employee_private (employee_id, company_id, birth_date, residency, pr_start_date)
  values (eid, cid, nullif(details ->> 'birth_date', '')::date,
          coalesce(nullif(details ->> 'residency', ''), 'citizen')::public.residency_status,
          nullif(details ->> 'pr_start_date', '')::date);

  if nullif(details ->> 'rate', '') is not null then
    insert into public.salary_records (company_id, employee_id, effective_from, basis, rate)
    values (cid, eid, (details ->> 'join_date')::date,
            coalesce(nullif(details ->> 'basis', ''), 'monthly')::public.pay_basis, (details ->> 'rate')::numeric);
  end if;
  return eid;
end $$;

create or replace function public.set_employee_admin(eid uuid, make_admin boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.employees;
begin
  select * into e from public.employees where id = eid;
  if e.id is null or not app_private.is_owner(e.company_id) then raise exception 'Only the owner can change admin access'; end if;
  if e.user_id is null then raise exception 'They need to sign up before you can change their access'; end if;
  update public.memberships m set role = case when make_admin then 'admin' else 'employee' end::public.member_role
  where m.company_id = e.company_id and m.user_id = e.user_id and m.role <> 'owner';
  if not found then raise exception 'The owner''s access cannot be changed'; end if;
end $$;

-- Leave ----------------------------------------------------------------------

create or replace function app_private.whole_months(from_date date, to_date date) returns integer
language sql immutable set search_path = '' as $$
  select case when to_date <= from_date then 0
    else (extract(year from age(to_date, from_date)) * 12 + extract(month from age(to_date, from_date)))::integer end;
$$;

create or replace function app_private.count_leave_days(eid uuid, from_date date, to_date date, half public.half_day, counting public.day_count)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when counting = 'calendar' then (to_date - from_date + 1)::numeric
    else (select count(*) from generate_series(from_date, to_date, interval '1 day') d
          join public.employees e on e.id = eid
          where extract(isodow from d)::smallint = any (e.work_days)
            and not exists (select 1 from public.public_holidays h where h.holiday_date = d::date))
         * case when half = 'none' then 1 else 0.5 end
    end;
$$;

-- Days a person may take in the year of as_of. Null means no limit.
create or replace function app_private.leave_entitlement(eid uuid, tid uuid, as_of date) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare
  e public.employees; t public.leave_types; o public.leave_entitlements;
  y integer := extract(year from as_of); served integer; months integer; years integer; days numeric;
begin
  select * into e from public.employees where id = eid;
  select * into t from public.leave_types where id = tid and company_id = e.company_id;
  select * into o from public.leave_entitlements where employee_id = eid and leave_type_id = tid and year = y;
  if t.rule = 'unlimited' then return null; end if;
  if o.days is not null then return o.days + o.carried_over; end if;

  served := app_private.whole_months(e.join_date, as_of);
  case t.rule
    when 'annual' then
      -- Year of service reached by 31 December, pro-rated in the years someone joins or leaves.
      years := app_private.whole_months(e.join_date, make_date(y, 12, 31)) / 12;
      days := least(t.days_per_year + years * t.yearly_increment, greatest(coalesce(t.max_days, 365), t.days_per_year));
      months := app_private.whole_months(greatest(e.join_date, make_date(y, 1, 1)),
                                         least(coalesce(e.last_day, make_date(y, 12, 31)), make_date(y, 12, 31)) + 1);
      days := round(days * months / 12.0);
    when 'sick' then
      days := case when served < 3 then 0 when served = 3 then 5 when served = 4 then 8 when served = 5 then 11 else t.days_per_year end;
    when 'hospitalisation' then
      days := case when served < 3 then 0 when served = 3 then 15 when served = 4 then 30 when served = 5 then 45 else t.days_per_year end;
    when 'fixed' then
      days := case when served >= t.min_service_months then t.days_per_year else 0 end;
    else days := 0;   -- 'granted': only when an admin has granted it
  end case;
  return days + coalesce(o.carried_over, 0);
end $$;

create or replace function app_private.leave_used(eid uuid, tid uuid, y integer, wanted public.request_status[]) returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(r.days), 0) from public.leave_requests r
  where r.employee_id = eid and r.leave_type_id = tid and extract(year from r.start_date) = y and r.status = any (wanted);
$$;

-- Hospitalisation leave includes outpatient sick leave, so the two share a cap.
create or replace function app_private.leave_remaining(eid uuid, tid uuid, as_of date) returns numeric
language plpgsql stable security definer set search_path = '' as $$
declare
  counted public.request_status[] := '{pending,approved}'; y integer := extract(year from as_of);
  t public.leave_types; other uuid; other_used numeric := 0; own numeric; total numeric;
begin
  total := app_private.leave_entitlement(eid, tid, as_of);
  if total is null then return null; end if;
  select * into t from public.leave_types where id = tid;
  own := app_private.leave_used(eid, tid, y, counted);
  if t.rule = 'hospitalisation' then
    select coalesce(sum(app_private.leave_used(eid, s.id, y, counted)), 0) into other_used
    from public.leave_types s where s.company_id = t.company_id and s.rule = 'sick';
  elsif t.rule = 'sick' then
    select h.id into other from public.leave_types h where h.company_id = t.company_id and h.rule = 'hospitalisation' limit 1;
    if other is not null then
      return least(total - own, app_private.leave_entitlement(eid, other, as_of) - own - app_private.leave_used(eid, other, y, counted));
    end if;
  end if;
  return total - own - other_used;
end $$;

create or replace function public.leave_balances(eid uuid, as_of date default current_date)
returns table (leave_type_id uuid, name text, rule public.leave_rule, paid boolean, requires_document boolean,
               entitled numeric, taken numeric, pending numeric, remaining numeric)
language plpgsql stable security definer set search_path = '' as $$
declare cid uuid;
begin
  select e.company_id into cid from public.employees e where e.id = eid;
  if cid is null or not (app_private.is_admin(cid) or app_private.is_self(eid) or app_private.manages(eid)) then
    raise exception 'You cannot see this person''s leave';
  end if;
  return query
  select t.id, t.name, t.rule, t.paid, t.requires_document,
         app_private.leave_entitlement(eid, t.id, as_of),
         app_private.leave_used(eid, t.id, extract(year from as_of)::integer, '{approved}'),
         app_private.leave_used(eid, t.id, extract(year from as_of)::integer, '{pending}'),
         app_private.leave_remaining(eid, t.id, as_of)
  from public.leave_types t where t.company_id = cid and t.active order by t.sort_order, t.name;
end $$;

create or replace function public.preview_leave_days(eid uuid, tid uuid, from_date date, to_date date, half public.half_day default 'none')
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare cid uuid; counting public.day_count;
begin
  select e.company_id into cid from public.employees e where e.id = eid;
  if cid is null or not (app_private.is_admin(cid) or app_private.is_self(eid)) then raise exception 'Not allowed'; end if;
  if to_date < from_date or to_date - from_date > 366 then return 0; end if;
  select t.day_count into counting from public.leave_types t where t.id = tid and t.company_id = cid;
  return app_private.count_leave_days(eid, from_date, to_date, half, counting);
end $$;

create or replace function app_private.payroll_is_closed(cid uuid, from_date date, to_date date) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.payroll_runs r where r.company_id = cid and r.status <> 'draft'
    and daterange(r.period, (r.period + interval '1 month')::date) && daterange(from_date, to_date, '[]'));
$$;

create or replace function public.submit_leave(eid uuid, tid uuid, from_date date, to_date date,
  half public.half_day default 'none', note text default null, document text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.employees; t public.leave_types; n numeric; left_over numeric; rid uuid;
begin
  -- Locking the person stops two requests racing past the same balance.
  select * into e from public.employees where id = eid for update;
  if e.id is null or not (app_private.is_self(eid) or app_private.is_admin(e.company_id)) then
    raise exception 'You can only request leave for yourself';
  end if;
  select * into t from public.leave_types where id = tid and company_id = e.company_id and active;
  if t.id is null then raise exception 'Choose a leave type'; end if;
  if to_date < from_date then raise exception 'The last day must be on or after the first day'; end if;
  if to_date - from_date > 366 then raise exception 'A request can cover one year at most'; end if;
  if from_date < e.join_date or (e.last_day is not null and to_date > e.last_day) then
    raise exception 'Those dates are outside the employment period';
  end if;
  if half <> 'none' and (from_date <> to_date or t.day_count = 'calendar') then
    raise exception 'A half day must be a single working day';
  end if;
  if t.day_count = 'working' and extract(year from from_date) <> extract(year from to_date) then
    raise exception 'Send one request for each calendar year';
  end if;
  if app_private.whole_months(e.join_date, from_date) < t.min_service_months then
    raise exception '% starts after % months of service', t.name, t.min_service_months;
  end if;
  if document is not null and app_private.document_employee(document) is distinct from eid then
    raise exception 'That document belongs to someone else';
  end if;

  n := app_private.count_leave_days(eid, from_date, to_date, half, t.day_count);
  if n = 0 then raise exception 'Those dates are all rest days or public holidays'; end if;
  left_over := app_private.leave_remaining(eid, tid, from_date);
  if left_over is not null and n > left_over then
    raise exception 'This needs % days but only % are left', trim_scale(n), trim_scale(greatest(left_over, 0));
  end if;

  insert into public.leave_requests (company_id, employee_id, leave_type_id, start_date, end_date, half_day, days, reason, document_path)
  values (e.company_id, eid, tid, from_date, to_date, half, n, nullif(trim(note), ''), document) returning id into rid;
  return rid;
exception when exclusion_violation then
  raise exception 'These dates overlap another leave request';
end $$;

create or replace function public.attach_leave_document(rid uuid, document text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.leave_requests r set document_path = document
  where r.id = rid and r.status in ('pending', 'approved') and app_private.document_employee(document) = r.employee_id
    and (app_private.is_self(r.employee_id) or app_private.is_admin(r.company_id));
  if not found then raise exception 'The document could not be attached'; end if;
end $$;

create or replace function public.decide_leave(rid uuid, approve boolean, note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; is_paid boolean;
begin
  select * into r from public.leave_requests where id = rid for update;
  if r.id is null or not app_private.can_decide(r.employee_id) then raise exception 'You cannot decide this request'; end if;
  if r.status <> 'pending' then raise exception 'This request was already %', r.status; end if;
  select t.paid into is_paid from public.leave_types t where t.id = r.leave_type_id;
  if approve and not is_paid and app_private.payroll_is_closed(r.company_id, r.start_date, r.end_date) then
    raise exception 'Payroll for that month is finalised. Reopen it before approving unpaid leave';
  end if;
  update public.leave_requests set status = case when approve then 'approved' else 'rejected' end::public.request_status,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(note), '') where id = rid;
end $$;

create or replace function public.cancel_leave(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.leave_requests; is_paid boolean; admin boolean;
begin
  select * into r from public.leave_requests where id = rid for update;
  if r.id is null then raise exception 'Request not found'; end if;
  admin := app_private.is_admin(r.company_id);
  if not (admin or app_private.is_self(r.employee_id)) then raise exception 'You cannot cancel this request'; end if;
  if r.status not in ('pending', 'approved') then raise exception 'This request was already %', r.status; end if;
  if r.status = 'approved' and r.start_date <= current_date and not admin then
    raise exception 'This leave has started. Ask an admin to cancel it';
  end if;
  select t.paid into is_paid from public.leave_types t where t.id = r.leave_type_id;
  if r.status = 'approved' and not is_paid and app_private.payroll_is_closed(r.company_id, r.start_date, r.end_date) then
    raise exception 'Payroll for that month is finalised. Reopen it before cancelling unpaid leave';
  end if;
  update public.leave_requests set status = 'cancelled' where id = rid;
end $$;

-- Colleagues see who is away and when. The type of leave stays private.
create or replace function public.whos_away(cid uuid, from_date date, to_date date)
returns table (employee_id uuid, full_name text, start_date date, end_date date, half_day public.half_day)
language sql stable security definer set search_path = '' as $$
  select e.id, e.full_name, r.start_date, r.end_date, r.half_day
  from public.leave_requests r join public.employees e on e.id = r.employee_id
  where r.company_id = cid and app_private.is_member(cid) and r.status = 'approved'
    and r.start_date <= to_date and r.end_date >= from_date
  order by r.start_date, e.full_name;
$$;

-- Claims ---------------------------------------------------------------------

create or replace function public.submit_claim(eid uuid, tid uuid, spent_on date, claim_amount numeric,
  gst numeric default null, shop text default null, note text default null, receipt text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.employees; t public.claim_types; used numeric; rid uuid;
begin
  select * into e from public.employees where id = eid for update;
  if e.id is null or not (app_private.is_self(eid) or app_private.is_admin(e.company_id)) then
    raise exception 'You can only claim for yourself';
  end if;
  select * into t from public.claim_types where id = tid and company_id = e.company_id and active;
  if t.id is null then raise exception 'Choose a claim type'; end if;
  if spent_on > current_date + 1 then raise exception 'The expense date is in the future'; end if;
  if claim_amount is null or claim_amount <= 0 then raise exception 'Enter an amount above zero'; end if;
  if t.requires_receipt and receipt is null then raise exception '% claims need a receipt', t.name; end if;
  if receipt is not null and app_private.document_employee(receipt) is distinct from eid then
    raise exception 'That receipt belongs to someone else';
  end if;
  if t.monthly_limit is not null then
    select coalesce(sum(c.amount), 0) into used from public.claims c
    where c.employee_id = eid and c.claim_type_id = tid and c.status in ('pending', 'approved', 'paid')
      and date_trunc('month', c.expense_date) = date_trunc('month', spent_on);
    if used + claim_amount > t.monthly_limit then
      raise exception 'This goes over the $% monthly limit. $% is left', t.monthly_limit, greatest(t.monthly_limit - used, 0);
    end if;
  end if;
  insert into public.claims (company_id, employee_id, claim_type_id, expense_date, amount, gst_amount, merchant, description, receipt_path)
  values (e.company_id, eid, tid, spent_on, round(claim_amount, 2), gst, nullif(trim(shop), ''), nullif(trim(note), ''), receipt)
  returning id into rid;
  return rid;
end $$;

create or replace function public.decide_claim(claim uuid, approve boolean, note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.claims;
begin
  select * into c from public.claims where id = claim for update;
  if c.id is null or not app_private.can_decide(c.employee_id) then raise exception 'You cannot decide this claim'; end if;
  if c.status <> 'pending' then raise exception 'This claim was already %', c.status; end if;
  update public.claims set status = case when approve then 'approved' else 'rejected' end::public.claim_status,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(note), '') where id = claim;
end $$;

create or replace function public.cancel_claim(claim uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.claims;
begin
  select * into c from public.claims where id = claim for update;
  if c.id is null or not (app_private.is_self(c.employee_id) or app_private.is_admin(c.company_id)) then
    raise exception 'You cannot cancel this claim';
  end if;
  if c.status not in ('pending', 'approved') then raise exception 'This claim was already %', c.status; end if;
  update public.claims set status = 'cancelled' where id = claim;
end $$;
