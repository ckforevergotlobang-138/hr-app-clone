-- Singapore statutory rates and public holidays.
-- CPF: CPF Board contribution rate tables from 1 January 2026 and 1 January 2027.
-- When rates change, insert rows with a new effective_from; never edit old rows.

insert into public.cpf_ceilings values
  ('2026-01-01', 8000, 102000);

insert into public.cpf_rates (effective_from, cpf_class, over_age, base_pct, phase_in, total_pct, employee_pct) values
  ('2026-01-01', 'full',  0, 0.17,  0.6,   0.37,  0.20),
  ('2026-01-01', 'full', 55, 0.16,  0.54,  0.34,  0.18),
  ('2026-01-01', 'full', 60, 0.125, 0.375, 0.25,  0.125),
  ('2026-01-01', 'full', 65, 0.09,  0.225, 0.165, 0.075),
  ('2026-01-01', 'full', 70, 0.075, 0.15,  0.125, 0.05),
  ('2027-01-01', 'full',  0, 0.17,  0.6,   0.37,  0.20),
  ('2027-01-01', 'full', 55, 0.165, 0.57,  0.355, 0.19),
  ('2027-01-01', 'full', 60, 0.13,  0.39,  0.26,  0.13),
  ('2027-01-01', 'full', 65, 0.09,  0.225, 0.165, 0.075),
  ('2027-01-01', 'full', 70, 0.075, 0.15,  0.125, 0.05);

-- Graduated rates for the first two years of PR status, unchanged for 2026 and 2027.
insert into public.cpf_rates (effective_from, cpf_class, over_age, base_pct, phase_in, total_pct, employee_pct)
select d, r.cpf_class, r.over_age, r.base_pct, r.phase_in, r.total_pct, r.employee_pct
from (values ('2026-01-01'::date), ('2027-01-01'::date)) as years (d)
cross join (values
  ('pr1',  0, 0.04,  0.15,  0.09,  0.05),
  ('pr1', 55, 0.04,  0.15,  0.09,  0.05),
  ('pr1', 60, 0.035, 0.15,  0.085, 0.05),
  ('pr1', 65, 0.035, 0.15,  0.085, 0.05),
  ('pr2',  0, 0.09,  0.45,  0.24,  0.15),
  ('pr2', 55, 0.06,  0.375, 0.185, 0.125),
  ('pr2', 60, 0.035, 0.225, 0.11,  0.075),
  ('pr2', 65, 0.035, 0.15,  0.085, 0.05)
) as r (cpf_class, over_age, base_pct, phase_in, total_pct, employee_pct);

-- Self-help group funds, by total monthly wages.
insert into public.shg_rates (effective_from, fund, wages_over, amount) values
  ('2026-01-01', 'cdac', 0, 0.50), ('2026-01-01', 'cdac', 2000, 1.00), ('2026-01-01', 'cdac', 3500, 1.50),
  ('2026-01-01', 'cdac', 5000, 2.00), ('2026-01-01', 'cdac', 7500, 3.00),
  ('2026-01-01', 'ecf', 0, 2), ('2026-01-01', 'ecf', 1000, 4), ('2026-01-01', 'ecf', 1500, 6),
  ('2026-01-01', 'ecf', 2500, 9), ('2026-01-01', 'ecf', 4000, 12), ('2026-01-01', 'ecf', 7000, 16),
  ('2026-01-01', 'ecf', 10000, 20),
  ('2026-01-01', 'mbmf', 0, 3), ('2026-01-01', 'mbmf', 1000, 4.50), ('2026-01-01', 'mbmf', 2000, 6.50),
  ('2026-01-01', 'mbmf', 3000, 15), ('2026-01-01', 'mbmf', 4000, 19.50), ('2026-01-01', 'mbmf', 6000, 22),
  ('2026-01-01', 'mbmf', 8000, 24), ('2026-01-01', 'mbmf', 10000, 26),
  ('2026-01-01', 'sinda', 0, 1), ('2026-01-01', 'sinda', 1000, 3), ('2026-01-01', 'sinda', 1500, 5),
  ('2026-01-01', 'sinda', 2500, 7), ('2026-01-01', 'sinda', 4500, 9), ('2026-01-01', 'sinda', 7500, 12),
  ('2026-01-01', 'sinda', 10000, 18), ('2026-01-01', 'sinda', 15000, 30);

insert into public.public_holidays values
  ('2026-01-01', 'New Year''s Day'),
  ('2026-02-17', 'Chinese New Year'), ('2026-02-18', 'Chinese New Year'),
  ('2026-03-21', 'Hari Raya Puasa'),
  ('2026-04-03', 'Good Friday'),
  ('2026-05-01', 'Labour Day'),
  ('2026-05-27', 'Hari Raya Haji'),
  ('2026-05-31', 'Vesak Day'), ('2026-06-01', 'Vesak Day (in lieu)'),
  ('2026-08-09', 'National Day'), ('2026-08-10', 'National Day (in lieu)'),
  ('2026-11-08', 'Deepavali'), ('2026-11-09', 'Deepavali (in lieu)'),
  ('2026-12-25', 'Christmas Day'),
  ('2027-01-01', 'New Year''s Day'),
  ('2027-02-06', 'Chinese New Year'), ('2027-02-07', 'Chinese New Year'), ('2027-02-08', 'Chinese New Year (in lieu)'),
  ('2027-03-10', 'Hari Raya Puasa'),
  ('2027-03-26', 'Good Friday'),
  ('2027-05-01', 'Labour Day'),
  ('2027-05-17', 'Hari Raya Haji'),
  ('2027-05-20', 'Vesak Day'),
  ('2027-08-09', 'National Day'),
  ('2027-10-28', 'Deepavali'),
  ('2027-12-25', 'Christmas Day');
