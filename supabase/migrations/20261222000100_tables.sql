-- Tables, types and constraints.
create extension if not exists btree_gist with schema extensions;

create schema if not exists app_private;

create type public.member_role       as enum ('owner', 'admin', 'employee');
create type public.employment_type   as enum ('full_time', 'part_time', 'contract', 'intern');
create type public.residency_status  as enum ('citizen', 'pr', 'foreigner');
create type public.pay_basis         as enum ('monthly', 'daily', 'hourly');
create type public.request_status    as enum ('pending', 'approved', 'rejected', 'cancelled');
create type public.claim_status      as enum ('pending', 'approved', 'rejected', 'cancelled', 'paid');
create type public.leave_rule        as enum ('annual', 'sick', 'hospitalisation', 'fixed', 'granted', 'unlimited');
create type public.day_count         as enum ('working', 'calendar');
create type public.half_day          as enum ('none', 'am', 'pm');
create type public.payroll_status    as enum ('draft', 'finalised', 'paid');
create type public.pay_line_kind     as enum ('earning', 'deduction', 'reimbursement');
create type public.wage_class        as enum ('ordinary', 'additional', 'none');
create type public.shg_fund          as enum ('none', 'cdac', 'ecf', 'mbmf', 'sinda');

-- Companies and people ------------------------------------------------------

create table public.companies (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(trim(name)) between 1 and 200),
  uen             text,
  address         text,
  cpf_submission_no text,
  payday          smallint not null default 28 check (payday between 1 and 31),
  hours_per_day   numeric(4,2) not null default 8 check (hours_per_day > 0 and hours_per_day <= 24),
  default_work_days smallint[] not null default '{1,2,3,4,5}'
    check (cardinality(default_work_days) between 1 and 7 and default_work_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  created_by      uuid not null references auth.users (id),
  created_at      timestamptz not null default now()
);

create table public.memberships (
  company_id uuid not null references public.companies (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       public.member_role not null default 'employee',
  created_at timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index on public.memberships (user_id);

create table public.departments (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete cascade,
  name       text not null check (length(trim(name)) > 0),
  unique (company_id, name),
  unique (company_id, id)
);

-- What every colleague may see. Anything sensitive lives in employee_private.
create table public.employees (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.companies (id) on delete cascade,
  user_id         uuid references auth.users (id) on delete set null,
  employee_no     text not null,
  full_name       text not null check (length(trim(full_name)) > 0),
  email           text not null check (position('@' in email) > 1),
  phone           text,
  job_title       text,
  department_id   uuid,
  manager_id      uuid,
  employment_type public.employment_type not null default 'full_time',
  join_date       date not null,
  last_day        date,
  work_days       smallint[] not null default '{1,2,3,4,5}'
    check (cardinality(work_days) between 1 and 7 and work_days <@ '{1,2,3,4,5,6,7}'::smallint[]),
  created_at      timestamptz not null default now(),
  unique (company_id, id),
  unique (company_id, employee_no),
  unique (company_id, user_id),
  check (last_day is null or last_day >= join_date),
  check (manager_id is null or manager_id <> id),
  foreign key (company_id, department_id) references public.departments (company_id, id) on delete set null (department_id),
  foreign key (company_id, manager_id)    references public.employees (company_id, id)   on delete set null (manager_id)
);
create unique index employees_company_email_key on public.employees (company_id, lower(email));
create index on public.employees (user_id);
create index on public.employees (manager_id);

create table public.employee_private (
  employee_id    uuid primary key,
  company_id     uuid not null,
  birth_date     date,
  residency      public.residency_status not null default 'citizen',
  pr_start_date  date,
  nric_fin       text,
  work_pass_type text,
  pass_expiry    date,
  bank_name      text,
  bank_account   text,
  shg_fund       public.shg_fund not null default 'none',
  foreign_levy_monthly numeric(10,2) not null default 0 check (foreign_levy_monthly >= 0),
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete cascade,
  check (residency <> 'pr' or pr_start_date is not null)
);

create table public.salary_records (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null,
  employee_id    uuid not null,
  effective_from date not null,
  basis          public.pay_basis not null default 'monthly',
  rate           numeric(12,2) not null check (rate >= 0),
  note           text,
  created_at     timestamptz not null default now(),
  unique (employee_id, effective_from),
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete cascade
);

-- Fixed monthly allowances and deductions.
create table public.recurring_pay_items (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null,
  employee_id    uuid not null,
  kind           public.pay_line_kind not null default 'earning' check (kind in ('earning', 'deduction')),
  label          text not null check (length(trim(label)) > 0),
  amount         numeric(12,2) not null check (amount > 0),
  cpf_payable    boolean not null default true,
  prorate        boolean not null default true,
  effective_from date not null,
  effective_to   date,
  check (effective_to is null or effective_to >= effective_from),
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete cascade
);
create index on public.recurring_pay_items (employee_id);

-- CPF wages already paid this year in another payroll system.
create table public.payroll_opening_balances (
  employee_id uuid not null,
  company_id  uuid not null,
  year        smallint not null check (year between 2020 and 2100),
  ow_subject  numeric(12,2) not null default 0 check (ow_subject >= 0),
  aw_paid     numeric(12,2) not null default 0 check (aw_paid >= 0),
  aw_subject  numeric(12,2) not null default 0 check (aw_subject >= 0),
  primary key (employee_id, year),
  foreign key (company_id, employee_id) references public.employees (company_id, id) on delete cascade
);

-- Leave ---------------------------------------------------------------------

create table public.public_holidays (
  holiday_date date primary key,
  name         text not null
);

create table public.leave_types (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies (id) on delete cascade,
  name               text not null check (length(trim(name)) > 0),
  rule               public.leave_rule not null,
  paid               boolean not null default true,
  day_count          public.day_count not null default 'working',
  days_per_year      numeric(5,1) not null default 0 check (days_per_year >= 0),
  yearly_increment   numeric(4,1) not null default 0 check (yearly_increment >= 0),
  max_days           numeric(5,1),
  min_service_months smallint not null default 0 check (min_service_months >= 0),
  requires_document  boolean not null default false,
  active             boolean not null default true,
  sort_order         smallint not null default 0,
  unique (company_id, name),
  unique (company_id, id)
);

-- Per-person grants, overrides and carry-over.
create table public.leave_entitlements (
  company_id    uuid not null,
  employee_id   uuid not null,
  leave_type_id uuid not null,
  year          smallint not null check (year between 2020 and 2100),
  days          numeric(5,1) check (days >= 0),
  carried_over  numeric(5,1) not null default 0 check (carried_over >= 0),
  primary key (employee_id, leave_type_id, year),
  foreign key (company_id, employee_id)   references public.employees (company_id, id)   on delete cascade,
  foreign key (company_id, leave_type_id) references public.leave_types (company_id, id) on delete cascade
);

create table public.leave_requests (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null,
  employee_id   uuid not null,
  leave_type_id uuid not null,
  start_date    date not null,
  end_date      date not null,
  half_day      public.half_day not null default 'none',
  days          numeric(5,1) not null check (days > 0),
  reason        text,
  document_path text,
  status        public.request_status not null default 'pending',
  decided_by    uuid references auth.users (id),
  decided_at    timestamptz,
  decision_note text,
  created_at    timestamptz not null default now(),
  check (end_date >= start_date),
  check (half_day = 'none' or start_date = end_date),
  foreign key (company_id, employee_id)   references public.employees (company_id, id)   on delete cascade,
  foreign key (company_id, leave_type_id) references public.leave_types (company_id, id),
  constraint leave_no_overlap exclude using gist (
    employee_id extensions.gist_uuid_ops with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (status in ('pending', 'approved'))
);
create index on public.leave_requests (company_id, status);
create index on public.leave_requests (employee_id, start_date);

-- Payroll -------------------------------------------------------------------

create table public.payroll_runs (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  period       date not null check (extract(day from period) = 1),
  payment_date date not null,
  status       public.payroll_status not null default 'draft',
  finalised_by uuid references auth.users (id),
  finalised_at timestamptz,
  paid_at      timestamptz,
  created_at   timestamptz not null default now(),
  unique (company_id, period),
  unique (company_id, id)
);
-- One draft at a time, so an approved claim can never land in two runs.
create unique index payroll_one_draft on public.payroll_runs (company_id) where (status = 'draft');

create table public.payroll_entries (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null,
  run_id         uuid not null,
  employee_id    uuid not null,
  -- typed in for each run
  units_worked   numeric(7,2) not null default 0 check (units_worked >= 0),
  ot_hours       numeric(6,2) not null default 0 check (ot_hours >= 0),
  -- snapshot of what the pay was based on
  basis          public.pay_basis,
  rate           numeric(12,2),
  ot_rate        numeric(12,4),
  cpf_class      text,
  -- results
  gross_pay      numeric(12,2) not null default 0,
  ordinary_wages numeric(12,2) not null default 0,
  additional_wages numeric(12,2) not null default 0,
  cpf_ow         numeric(12,2) not null default 0,
  cpf_aw         numeric(12,2) not null default 0,
  cpf_employee   numeric(12,2) not null default 0,
  cpf_employer   numeric(12,2) not null default 0,
  sdl            numeric(12,2) not null default 0,
  foreign_levy   numeric(12,2) not null default 0,
  shg_fund       public.shg_fund not null default 'none',
  shg_amount     numeric(12,2) not null default 0,
  other_deductions numeric(12,2) not null default 0,
  reimbursements numeric(12,2) not null default 0,
  net_pay        numeric(12,2) not null default 0,
  warnings       text[] not null default '{}',
  unique (run_id, employee_id),
  unique (company_id, id),
  foreign key (company_id, run_id)      references public.payroll_runs (company_id, id) on delete cascade,
  foreign key (company_id, employee_id) references public.employees (company_id, id)
);
create index on public.payroll_entries (employee_id);

create table public.payroll_lines (
  id         uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  entry_id   uuid not null,
  kind       public.pay_line_kind not null,
  wage_class public.wage_class not null default 'none',
  label      text not null check (length(trim(label)) > 0),
  amount     numeric(12,2) not null check (amount > 0),
  is_manual  boolean not null default false,
  sort_order smallint not null default 0,
  foreign key (company_id, entry_id) references public.payroll_entries (company_id, id) on delete cascade
);
create index on public.payroll_lines (entry_id);

-- Claims --------------------------------------------------------------------

create table public.claim_types (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  name             text not null check (length(trim(name)) > 0),
  monthly_limit    numeric(12,2) check (monthly_limit > 0),
  requires_receipt boolean not null default true,
  active           boolean not null default true,
  unique (company_id, name),
  unique (company_id, id)
);

create table public.claims (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null,
  employee_id    uuid not null,
  claim_type_id  uuid not null,
  expense_date   date not null,
  amount         numeric(12,2) not null check (amount > 0),
  gst_amount     numeric(12,2) check (gst_amount >= 0 and gst_amount < amount),
  merchant       text,
  description    text,
  receipt_path   text,
  status         public.claim_status not null default 'pending',
  payroll_run_id uuid,
  decided_by     uuid references auth.users (id),
  decided_at     timestamptz,
  decision_note  text,
  created_at     timestamptz not null default now(),
  foreign key (company_id, employee_id)    references public.employees (company_id, id)    on delete cascade,
  foreign key (company_id, claim_type_id)  references public.claim_types (company_id, id),
  foreign key (company_id, payroll_run_id) references public.payroll_runs (company_id, id)
);
create index on public.claims (company_id, status);
create index on public.claims (employee_id, expense_date);

-- Statutory rates (reference data, dated so past months stay correct) --------

create table public.cpf_ceilings (
  effective_from date primary key,
  ow_ceiling     numeric(12,2) not null,
  annual_ceiling numeric(12,2) not null
);

create table public.cpf_rates (
  effective_from date not null,
  cpf_class      text not null check (cpf_class in ('full', 'pr1', 'pr2')),
  over_age       smallint not null,           -- band applies above this age
  base_pct       numeric(6,4) not null,       -- wages over $50 to $500
  phase_in       numeric(6,4) not null,       -- times (wages - 500), over $500 to $750
  total_pct      numeric(6,4) not null,       -- wages over $750
  employee_pct   numeric(6,4) not null,
  primary key (effective_from, cpf_class, over_age)
);

create table public.shg_rates (
  effective_from date not null,
  fund           public.shg_fund not null,
  wages_over     numeric(12,2) not null,
  amount         numeric(6,2) not null,
  primary key (effective_from, fund, wages_over)
);

-- Audit trail ---------------------------------------------------------------

create table public.activity_log (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies (id) on delete cascade,
  actor_id    uuid,
  action      text not null,
  entity      text not null,
  entity_id   uuid,
  changed     text[],            -- column names only, never values
  created_at  timestamptz not null default now()
);
create index on public.activity_log (company_id, created_at desc);
