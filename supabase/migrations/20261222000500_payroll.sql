-- Payroll engine. Every figure on a payslip is worked out here, not in the browser.

create or replace function app_private.cpf_class(status public.residency_status, pr_since date, period date) returns text
language sql immutable set search_path = '' as $$
  -- PR rates step up from the month after each anniversary.
  select case
    when status = 'citizen' then 'full'
    when status = 'pr' and pr_since < (period + interval '1 month')::date then
      case when m <= 12 then 'pr1' when m <= 24 then 'pr2' else 'full' end
    else 'none' end
  from (select (extract(year from period) - extract(year from pr_since)) * 12
             + extract(month from period) - extract(month from pr_since) as m) x;
$$;

-- CPF for one month. ow and aw are the wages already capped to their ceilings;
-- total_wages is uncapped and only decides which wage band applies.
create or replace function app_private.cpf(class text, born date, period date, ow numeric, aw numeric, total_wages numeric,
  out employee numeric, out employer numeric)
language plpgsql stable security definer set search_path = '' as $$
declare r public.cpf_rates; months integer; total numeric;
begin
  employee := 0; employer := 0;
  if class = 'none' or born is null or total_wages <= 50 then return; end if;
  -- A new age band starts the month after the birthday month.
  months := (extract(year from period) - extract(year from born)) * 12 + extract(month from period) - extract(month from born);
  select * into r from public.cpf_rates c
  where c.cpf_class = class and c.effective_from <= period and (c.over_age = 0 or months > c.over_age * 12)
  order by c.effective_from desc, c.over_age desc limit 1;
  if r.cpf_class is null then raise exception 'No CPF rates are loaded for %', to_char(period, 'Mon YYYY'); end if;

  if total_wages <= 500 then
    total := r.base_pct * total_wages;
  elsif total_wages <= 750 then
    employee := r.phase_in * (total_wages - 500);
    total := r.base_pct * total_wages + employee;
  else
    employee := r.employee_pct * (ow + aw);
    total := r.total_pct * (ow + aw);
  end if;
  employee := floor(employee);
  employer := round(total) - employee;
end $$;

create or replace function app_private.calculate_entry(target uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  en public.payroll_entries; run public.payroll_runs; e public.employees; p public.employee_private; co public.companies;
  sal public.salary_records; opening public.payroll_opening_balances; ceilings public.cpf_ceilings;
  month_end date; first_day date; final_day date; work_total integer; employed integer; unpaid numeric;
  basic numeric := 0; unpaid_amount numeric := 0; hourly numeric; item record; amount numeric;
  gross numeric; ow numeric; aw numeric; ow_cpf numeric; aw_cpf numeric; manual_out numeric; refunds numeric;
  ytd_ow numeric; ytd_aw numeric; ytd_aw_paid numeric; months_left integer; aw_room numeric; exact_room numeric;
  class text; ee numeric; er numeric; levy numeric; fund_amount numeric := 0; net numeric; notes text[] := '{}';
begin
  select * into en from public.payroll_entries where id = target for update;
  select * into run from public.payroll_runs where id = en.run_id;
  if run.status <> 'draft' then raise exception 'This payroll is finalised'; end if;
  select * into e from public.employees where id = en.employee_id;
  select * into p from public.employee_private where employee_id = e.id;
  select * into co from public.companies where id = en.company_id;

  month_end := (run.period + interval '1 month - 1 day')::date;
  first_day := greatest(run.period, e.join_date);
  final_day := least(month_end, coalesce(e.last_day, month_end));
  delete from public.payroll_lines where entry_id = target and not is_manual;

  select * into sal from public.salary_records s where s.employee_id = e.id and s.effective_from <= final_day
  order by s.effective_from desc limit 1;
  if sal.id is null then notes := notes || 'No salary is set'::text; end if;

  -- Working days include public holidays, as MOM counts them.
  select count(*), count(*) filter (where d::date between first_day and final_day) into work_total, employed
  from generate_series(run.period, month_end, interval '1 day') d
  where extract(isodow from d)::smallint = any (e.work_days);

  select coalesce(sum(case when r.half_day = 'none' then 1 else 0.5 end), 0) into unpaid
  from public.leave_requests r
  join public.leave_types t on t.id = r.leave_type_id and not t.paid
  cross join generate_series(greatest(r.start_date, first_day), least(r.end_date, final_day), interval '1 day') d
  where r.employee_id = e.id and r.status = 'approved'
    and extract(isodow from d)::smallint = any (e.work_days)
    and not exists (select 1 from public.public_holidays h where h.holiday_date = d::date);

  if sal.basis = 'monthly' then
    -- Day by day, so mid-month joins, exits and raises all pro-rate the same way.
    select round(coalesce(sum(rate_on_day), 0) / work_total, 2) into basic
    from (select (select s.rate from public.salary_records s where s.employee_id = e.id and s.basis = 'monthly'
                    and s.effective_from <= d::date order by s.effective_from desc limit 1) as rate_on_day
          from generate_series(first_day, final_day, interval '1 day') d
          where extract(isodow from d)::smallint = any (e.work_days)) days;
    unpaid_amount := least(round(sal.rate * unpaid / work_total, 2), basic);
    hourly := sal.rate * 12 / (52 * 44);
  elsif sal.id is not null then
    basic := round(sal.rate * en.units_worked, 2);
    hourly := case when sal.basis = 'daily' then sal.rate / co.hours_per_day else sal.rate end;
    if en.units_worked = 0 then
      notes := notes || case when sal.basis = 'daily' then 'Enter the days worked' else 'Enter the hours worked' end::text;
    end if;
  end if;

  if basic > 0 then
    insert into public.payroll_lines (company_id, entry_id, kind, wage_class, label, amount, sort_order)
    values (en.company_id, target, 'earning', 'ordinary',
      case when sal.basis = 'monthly' and employed < work_total then format('Basic pay (%s of %s working days)', employed, work_total)
           when sal.basis = 'daily'  then format('Basic pay (%s days at $%s)', trim_scale(en.units_worked), sal.rate)
           when sal.basis = 'hourly' then format('Basic pay (%s hours at $%s)', trim_scale(en.units_worked), sal.rate)
           else 'Basic pay' end, basic, 1);
  end if;

  for item in select i.* from public.recurring_pay_items i where i.employee_id = e.id
              and i.effective_from <= final_day and (i.effective_to is null or i.effective_to >= first_day) order by i.kind, i.label loop
    amount := case when item.prorate and item.kind = 'earning' and work_total > 0
                   then round(item.amount * greatest(employed - case when sal.basis = 'monthly' then unpaid else 0 end, 0) / work_total, 2)
                   else item.amount end;
    if amount > 0 then
      insert into public.payroll_lines (company_id, entry_id, kind, wage_class, label, amount, sort_order)
      values (en.company_id, target, item.kind,
        case when item.kind = 'earning' and item.cpf_payable then 'ordinary' else 'none' end::public.wage_class,
        item.label, amount, case when item.kind = 'earning' then 2 else 6 end);
    end if;
  end loop;

  if en.ot_hours > 0 and hourly is not null then
    insert into public.payroll_lines (company_id, entry_id, kind, wage_class, label, amount, sort_order)
    select en.company_id, target, 'earning', 'ordinary',
           format('Overtime (%s hours at $%s)', trim_scale(en.ot_hours), round(hourly * 1.5, 2)), round(hourly * 1.5 * en.ot_hours, 2), 3
    where round(hourly * 1.5 * en.ot_hours, 2) > 0;
    if en.ot_hours > 72 then notes := notes || 'Overtime is above the 72-hour monthly limit'::text; end if;
  end if;

  if unpaid_amount > 0 then
    insert into public.payroll_lines (company_id, entry_id, kind, wage_class, label, amount, sort_order)
    values (en.company_id, target, 'deduction', 'ordinary', format('Unpaid leave (%s days)', trim_scale(unpaid)), unpaid_amount, 5);
  end if;

  insert into public.payroll_lines (company_id, entry_id, kind, label, amount, sort_order)
  select en.company_id, target, 'reimbursement', t.name || ' claims', sum(c.amount), 8
  from public.claims c join public.claim_types t on t.id = c.claim_type_id
  where c.employee_id = e.id and c.status = 'approved' and c.expense_date <= month_end
  group by t.name;

  -- Totals. A deduction classed as wages (unpaid leave) lowers pay before CPF.
  select coalesce(sum(case when l.kind = 'earning' then l.amount when l.kind = 'deduction' and l.wage_class <> 'none' then -l.amount end), 0),
         coalesce(sum(case when l.wage_class = 'ordinary' then case l.kind when 'earning' then l.amount when 'deduction' then -l.amount end end), 0),
         coalesce(sum(case when l.wage_class = 'additional' then case l.kind when 'earning' then l.amount when 'deduction' then -l.amount end end), 0),
         coalesce(sum(l.amount) filter (where l.kind = 'deduction' and l.wage_class = 'none'), 0),
         coalesce(sum(l.amount) filter (where l.kind = 'reimbursement'), 0)
  into gross, ow, aw, manual_out, refunds
  from public.payroll_lines l where l.entry_id = target;
  ow := greatest(ow, 0); aw := greatest(aw, 0);

  -- CPF
  class := app_private.cpf_class(p.residency, p.pr_start_date, run.period);
  if class <> 'none' and p.birth_date is null then notes := notes || 'Add a birth date to work out CPF'::text; end if;
  if p.residency = 'pr' and p.pr_start_date > run.period and class = 'pr1' then
    notes := notes || 'Became a PR this month: CPF is only due from that date, so check the amount'::text;
  end if;
  select * into ceilings from public.cpf_ceilings c where c.effective_from <= run.period order by c.effective_from desc limit 1;
  if ceilings.ow_ceiling is null then raise exception 'No CPF ceilings are loaded for %', to_char(run.period, 'Mon YYYY'); end if;

  select * into opening from public.payroll_opening_balances b where b.employee_id = e.id and b.year = extract(year from run.period);
  select coalesce(sum(x.cpf_ow), 0) + coalesce(opening.ow_subject, 0), coalesce(sum(x.cpf_aw), 0) + coalesce(opening.aw_subject, 0),
         coalesce(sum(x.additional_wages), 0) + coalesce(opening.aw_paid, 0)
  into ytd_ow, ytd_aw, ytd_aw_paid
  from public.payroll_entries x join public.payroll_runs r on r.id = x.run_id
  where x.employee_id = e.id and r.period < run.period and extract(year from r.period) = extract(year from run.period);

  ow_cpf := case when class = 'none' then 0 else least(ow, ceilings.ow_ceiling) end;
  exact_room := ceilings.annual_ceiling - ytd_ow - ow_cpf;
  -- The yearly ceiling is an estimate until December: assume this month's pay continues.
  months_left := case when e.last_day is not null and e.last_day <= make_date(extract(year from run.period)::integer, 12, 31)
                      then greatest((extract(month from e.last_day) - extract(month from run.period))::integer, 0)
                      else 12 - extract(month from run.period)::integer end;
  aw_room := exact_room - ow_cpf * months_left;
  aw_cpf := case when class = 'none' then 0 else least(aw, greatest(aw_room - ytd_aw, 0)) end;
  if class <> 'none' and months_left = 0 and least(ytd_aw_paid + aw, greatest(exact_room, 0)) > ytd_aw + aw_cpf then
    notes := notes || format('CPF is still owed on $%s of earlier bonuses under the yearly ceiling',
      least(ytd_aw_paid + aw, greatest(exact_room, 0)) - ytd_aw - aw_cpf);
  end if;
  select c.employee, c.employer into ee, er from app_private.cpf(class, p.birth_date, run.period, ow_cpf, aw_cpf, ow + aw) c;

  -- Other statutory amounts
  levy := case when ow + aw <= 0 then 0 else least(greatest(round((ow + aw) * 0.0025, 2), 2), 11.25) end;
  if p.shg_fund <> 'none' and ow + aw > 0 then
    select s.amount into fund_amount from public.shg_rates s
    where s.fund = p.shg_fund and s.effective_from <= run.period and s.wages_over < ow + aw
    order by s.effective_from desc, s.wages_over desc limit 1;
  end if;

  net := gross - ee - coalesce(fund_amount, 0) - manual_out + refunds;
  if net < 0 then notes := notes || 'Take-home pay is below zero'::text; end if;
  if gross > 0 and manual_out > gross * 0.5 then notes := notes || 'Deductions are more than half of pay'::text; end if;
  if p.bank_account is null then notes := notes || 'No bank account'::text; end if;

  update public.payroll_entries set
    basis = sal.basis, rate = sal.rate, ot_rate = round(hourly * 1.5, 4), cpf_class = class,
    gross_pay = gross, ordinary_wages = ow, additional_wages = aw, cpf_ow = ow_cpf, cpf_aw = aw_cpf,
    cpf_employee = ee, cpf_employer = er, sdl = levy,
    foreign_levy = case when p.residency = 'foreigner' then p.foreign_levy_monthly else 0 end,
    shg_fund = p.shg_fund, shg_amount = coalesce(fund_amount, 0), other_deductions = manual_out,
    reimbursements = refunds, net_pay = net, warnings = notes
  where id = target;
end $$;

create or replace function app_private.draft_run(rid uuid) returns public.payroll_runs
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs;
begin
  select * into r from public.payroll_runs where id = rid for update;
  if r.id is null or not app_private.is_admin(r.company_id) then raise exception 'Only admins can change payroll'; end if;
  if r.status <> 'draft' then raise exception 'This payroll is finalised'; end if;
  return r;
end $$;

-- Adds anyone missing, drops anyone who should not be there, recalculates everybody.
create or replace function public.refresh_payroll(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs := app_private.draft_run(rid); x uuid;
begin
  delete from public.payroll_entries en using public.employees e
  where en.run_id = rid and e.id = en.employee_id
    and (e.join_date >= r.period + interval '1 month' or e.last_day < r.period);
  insert into public.payroll_entries (company_id, run_id, employee_id)
  select r.company_id, rid, e.id from public.employees e
  where e.company_id = r.company_id and e.join_date < r.period + interval '1 month' and (e.last_day is null or e.last_day >= r.period)
  on conflict (run_id, employee_id) do nothing;
  for x in select id from public.payroll_entries where run_id = rid loop perform app_private.calculate_entry(x); end loop;
end $$;

create or replace function public.create_payroll(cid uuid, month date, pay_on date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare rid uuid; start date := date_trunc('month', month)::date;
begin
  if not app_private.is_admin(cid) then raise exception 'Only admins can run payroll'; end if;
  if exists (select 1 from public.payroll_runs r where r.company_id = cid and r.status = 'draft') then
    raise exception 'Finalise or delete the current draft first';
  end if;
  if exists (select 1 from public.payroll_runs r where r.company_id = cid and r.period >= start) then
    raise exception 'Payroll for this month or a later one already exists';
  end if;
  insert into public.payroll_runs (company_id, period, payment_date) values (cid, start, pay_on) returning id into rid;
  perform public.refresh_payroll(rid);
  return rid;
end $$;

-- An admin may not change their own payslip; only the owner may.
create or replace function app_private.editable_entry(entry uuid) returns public.payroll_entries
language plpgsql security definer set search_path = '' as $$
declare en public.payroll_entries;
begin
  select * into en from public.payroll_entries where id = entry;
  perform app_private.draft_run(en.run_id);
  if not app_private.can_set_pay(en.company_id, en.employee_id) then raise exception 'Only the owner can change your own pay'; end if;
  return en;
end $$;

create or replace function public.set_payroll_inputs(entry uuid, units numeric, overtime numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.editable_entry(entry);
  update public.payroll_entries set units_worked = coalesce(units, 0), ot_hours = coalesce(overtime, 0) where id = entry;
  perform app_private.calculate_entry(entry);
end $$;

create or replace function public.add_payroll_line(entry uuid, line_kind public.pay_line_kind, line_label text, line_amount numeric, class public.wage_class)
returns void language plpgsql security definer set search_path = '' as $$
declare en public.payroll_entries := app_private.editable_entry(entry);
begin
  if line_kind = 'reimbursement' then class := 'none'; end if;
  insert into public.payroll_lines (company_id, entry_id, kind, wage_class, label, amount, is_manual, sort_order)
  values (en.company_id, entry, line_kind, class, trim(line_label), round(line_amount, 2), true,
          case line_kind when 'earning' then 4 when 'deduction' then 7 else 9 end);
  perform app_private.calculate_entry(entry);
end $$;

create or replace function public.remove_payroll_line(line uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare entry uuid;
begin
  select l.entry_id into entry from public.payroll_lines l where l.id = line and l.is_manual;
  if entry is null then raise exception 'Only lines you added can be removed'; end if;
  perform app_private.editable_entry(entry);
  delete from public.payroll_lines where id = line;
  perform app_private.calculate_entry(entry);
end $$;

-- expected_net is the total on the admin's screen. If anything changed since, stop.
create or replace function public.finalise_payroll(rid uuid, expected_net numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs := app_private.draft_run(rid); total numeric; blockers text;
begin
  -- Hold approved claims still while they are added up and marked paid.
  perform 1 from public.claims c where c.company_id = r.company_id and c.status = 'approved' for update;
  perform public.refresh_payroll(rid);
  select sum(net_pay) into total from public.payroll_entries where run_id = rid;
  if total is null then raise exception 'There is nobody in this payroll'; end if;
  if total <> expected_net then raise exception 'Something changed since you opened this page. Check the new total of $% and finalise again', total; end if;
  select string_agg(distinct e.full_name, ', ') into blockers from public.payroll_entries en join public.employees e on e.id = en.employee_id
  where en.run_id = rid and (en.basis is null or en.net_pay < 0 or (en.cpf_class <> 'none' and exists
    (select 1 from public.employee_private p where p.employee_id = e.id and p.birth_date is null)));
  if blockers is not null then raise exception 'Fix these people first: %', blockers; end if;

  update public.claims c set status = 'paid', payroll_run_id = rid
  where c.company_id = r.company_id and c.status = 'approved' and c.expense_date < r.period + interval '1 month'
    and exists (select 1 from public.payroll_entries en where en.run_id = rid and en.employee_id = c.employee_id);
  update public.payroll_runs set status = 'finalised', finalised_by = auth.uid(), finalised_at = now() where id = rid;
end $$;

create or replace function public.reopen_payroll(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.payroll_runs;
begin
  select * into r from public.payroll_runs where id = rid for update;
  if r.id is null or not app_private.is_owner(r.company_id) then raise exception 'Only the owner can reopen payroll'; end if;
  if r.status <> 'finalised' then raise exception 'Only a finalised, unpaid payroll can be reopened'; end if;
  if exists (select 1 from public.payroll_runs x where x.company_id = r.company_id and x.period > r.period) then
    raise exception 'A later payroll exists, so this one cannot be reopened';
  end if;
  update public.claims set status = 'approved', payroll_run_id = null where payroll_run_id = rid;
  update public.payroll_runs set status = 'draft', finalised_by = null, finalised_at = null where id = rid;
end $$;

create or replace function public.mark_payroll_paid(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.payroll_runs r set status = 'paid', paid_at = now()
  where r.id = rid and r.status = 'finalised' and app_private.is_admin(r.company_id);
  if not found then raise exception 'Finalise this payroll first'; end if;
end $$;

create or replace function public.delete_draft_payroll(rid uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app_private.draft_run(rid);
  delete from public.payroll_runs where id = rid;
end $$;

-- Audit trail ----------------------------------------------------------------

create or replace function app_private.log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare rec jsonb; old_rec jsonb; cols text[];
begin
  rec := to_jsonb(case when tg_op = 'DELETE' then old else new end);
  if tg_op = 'UPDATE' then
    old_rec := to_jsonb(old);
    select array_agg(k order by k) into cols from jsonb_object_keys(rec) k where rec -> k is distinct from old_rec -> k;
    if cols is null then return null; end if;
  end if;
  insert into public.activity_log (company_id, actor_id, action, entity, entity_id, changed)
  select (rec ->> 'company_id')::uuid, auth.uid(), lower(tg_op), tg_table_name,
         coalesce(rec ->> 'id', rec ->> 'employee_id', rec ->> 'user_id')::uuid, cols
  where exists (select 1 from public.companies c where c.id = (rec ->> 'company_id')::uuid);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['memberships', 'employees', 'employee_private', 'salary_records', 'recurring_pay_items',
    'payroll_opening_balances', 'leave_entitlements', 'leave_requests', 'claims', 'payroll_runs'] loop
    execute format('create trigger log_change after insert or update or delete on public.%I
      for each row execute function app_private.log_change()', t);
  end loop;
end $$;

-- Function permissions: nothing is callable unless listed here ----------------

revoke all on schema app_private from public, anon;
grant usage on schema app_private to authenticated, service_role;
revoke execute on all functions in schema app_private from public, anon, authenticated;
grant execute on function app_private.has_role, app_private.is_member, app_private.is_admin, app_private.is_owner,
  app_private.is_self, app_private.manages, app_private.can_decide, app_private.can_set_pay,
  app_private.document_employee, app_private.can_read_document, app_private.can_add_document to authenticated;

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in (
             'create_company', 'link_my_employee', 'add_employee', 'set_employee_admin', 'leave_balances', 'preview_leave_days',
             'submit_leave', 'attach_leave_document', 'decide_leave', 'cancel_leave', 'whos_away', 'submit_claim', 'decide_claim',
             'cancel_claim', 'refresh_payroll', 'create_payroll', 'set_payroll_inputs', 'add_payroll_line', 'remove_payroll_line',
             'finalise_payroll', 'reopen_payroll', 'mark_payroll_paid', 'delete_draft_payroll') loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
