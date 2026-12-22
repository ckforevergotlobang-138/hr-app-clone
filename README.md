# Crewbook

HR for small Singapore companies: payroll, leave and claims. React app on Vercel, everything else in Supabase.

- **Payroll**: CPF, SDL, community funds, overtime, part months, unpaid leave, bonuses, payslips, bank and CPF downloads
- **Leave**: statutory entitlements by length of service, half days, public holidays, manager approval, team calendar
- **Claims**: receipts, monthly limits, approval, paid with salary
- **Access**: owner, admin, manager (anyone with direct reports) and employee

"Crewbook" is a working name. Change it in `src/brand.ts` and `index.html`.

## Set up

**1. Supabase.** Create a project (Singapore region), then load the database:

```sh
npx supabase login
npx supabase link --project-ref YOUR_PROJECT_REF
npx supabase db push
```

Or paste each file in `supabase/migrations` into the SQL editor, in order.

In Authentication, keep **Confirm email** on: staff are matched to their employee record by confirmed email. Add your own SMTP
sender before inviting staff, because Supabase's built-in one is only meant for testing.

**2. Vercel.** Import this repository and add two environment variables from Supabase's API settings:

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Publishable (or anon) key |

Both are safe in a browser. The app never needs the secret or `service_role` key, so do not add it.

**3. Connect the two.** In Supabase, Authentication > URL Configuration, set the Site URL to your Vercel address.

**4. First sign-in.** Create an account, name your company, then add employees. Each person signs up with the email you entered for them.

To run it on a computer: copy `.env.example` to `.env.local`, fill it in, then `npm install` and `npm run dev`.

## Database

| Area | Tables |
| --- | --- |
| Company | `companies`, `memberships`, `departments` |
| People | `employees` (visible to colleagues), `employee_private` (admins and the person only) |
| Pay | `salary_records`, `recurring_pay_items`, `payroll_opening_balances`, `payroll_runs`, `payroll_entries`, `payroll_lines` |
| Leave | `leave_types`, `leave_entitlements`, `leave_requests`, `public_holidays` |
| Claims | `claim_types`, `claims`, private storage bucket `documents` |
| Rates | `cpf_rates`, `cpf_ceilings`, `shg_rates` |
| Audit | `activity_log` |

Row level security is on for every table. Requests, approvals and payroll have no direct write access: they go through database
functions that check who is asking. All pay is calculated in `supabase/migrations/20261222000500_payroll.sql`.

Tests: `supabase/tests/rules_test.sql`, run on every push along with the build.

## Each year

Add a new migration with the new year's rows for `cpf_rates`, `cpf_ceilings`, `shg_rates` (when they change) and
`public_holidays`. Leave old rows alone so past months stay correct. Loaded now: 2026 and 2027.

## What it does not do

- File with CPF, IRAS or a bank. The downloads are for checking and copying, not official upload formats (no GIRO file, no IR8A).
- Set the foreign worker levy. You type the monthly amount for each person.
- Split CPF inside a month when someone becomes a PR or citizen part-way through. It flags new PRs for you to check.
- Top up CPF on earlier bonuses when the yearly ceiling turns out higher in December. It shows the amount still owed.
- Work out rest-day or public-holiday pay. Add it as a one-off item.
- Decide who qualifies for childcare, maternity or paternity leave. An admin grants the days.

Compare your first month against your current payroll before you pay anyone from it.
