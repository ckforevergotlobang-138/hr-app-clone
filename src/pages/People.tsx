import { useState } from 'react';
import { db, get, rpc } from '../supabase';
import { useSession } from '../session';
import { Link, go } from '../router';
import { LABELS, date, money, month, nextMonth, plural, today } from '../format';
import type { Balance, Employee, PayItem, PrivateInfo, Role, Salary } from '../types';
import { ActionButton, Check, Dialog, Empty, Form, Input, Loading, Page, Section, Select, WorkDays, blank, useLoad, workDays, type Values } from '../ui';

const pick = (...keys: string[]): [string, string][] => keys.map(k => [k, LABELS[k]]);
const TYPES = pick('full_time', 'part_time', 'contract', 'intern');
const RESIDENCY = pick('citizen', 'pr', 'foreigner');
const FUNDS = pick('none', 'cdac', 'ecf', 'mbmf', 'sinda');
const BASIS: [string, string][] = [['monthly', 'Per month'], ['daily', 'Per day worked'], ['hourly', 'Per hour worked']];
const useDepartments = (cid: string) => useLoad(() => get<{ id: string; name: string }[]>(db.from('departments').select('*').eq('company_id', cid).order('name')), [cid]);
const PrDate = ({ residency, value }: { residency: string; value?: string | null }) =>
  residency === 'pr' ? <Input label="PR since" name="pr_start_date" type="date" defaultValue={value ?? ''} hint="From the entry permit. Sets first and second year CPF rates." required /> : null;

export function People() {
  const { company, people, person, isAdmin, reload } = useSession();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const [showLeft, setShowLeft] = useState(false);
  const departments = useDepartments(company.id);
  const dept = (id: string | null) => departments.data?.find(d => d.id === id)?.name ?? '';
  const left = (p: Employee) => Boolean(p.last_day && p.last_day < today());
  const q = search.toLowerCase();
  const shown = people.filter(p => left(p) === showLeft && [p.full_name, p.job_title, dept(p.department_id), p.employee_no].join(' ').toLowerCase().includes(q));
  return (
    <Page title="People" ply="mint" intro={plural(people.filter(p => !left(p)).length, 'person').replace('persons', 'people')}
      actions={isAdmin && <button className="primary" onClick={() => setAdding(true)}>Add employee</button>}>
      <div className="filters">
        <input type="search" aria-label="Search people" placeholder="Search name, role or department" value={search} onChange={(e: any) => setSearch(e.target.value)} />
        <label className="check"><input type="checkbox" checked={showLeft} onChange={(e: any) => setShowLeft(e.target.checked)} />Show people who have left</label>
      </div>
      {shown.length ? <div className="scroll"><table>
        <thead><tr><th>Name</th><th>Role</th><th>Department</th><th>Manager</th><th>{showLeft ? 'Last day' : 'Joined'}</th>{isAdmin && <th>App access</th>}</tr></thead>
        <tbody>{shown.map(p => <tr key={p.id}>
          <th scope="row"><Link to={`/people/${p.id}`}>{p.full_name}</Link><small>{p.employee_no}</small></th>
          <td>{p.job_title}</td><td>{dept(p.department_id)}</td><td>{person(p.manager_id)?.full_name}</td><td>{date(showLeft ? p.last_day : p.join_date)}</td>
          {isAdmin && <td>{p.user_id ? 'Signed up' : 'Not signed up'}</td>}
        </tr>)}</tbody>
      </table></div> : <Empty>{search ? 'Nobody matches that search.' : 'Nobody here.'}</Empty>}
      {adding && <AddEmployee departments={departments.data ?? []} onClose={() => setAdding(false)} added={async id => { await reload(); go(`/people/${id}`); }} />}
    </Page>
  );
}

function AddEmployee({ departments, onClose, added }: { departments: { id: string; name: string }[]; onClose: () => void; added: (id: string) => Promise<void> }) {
  const { company, people } = useSession();
  const [residency, setResidency] = useState('citizen');
  return (
    <Dialog title="Add employee" onClose={onClose}>
      <Form button="Add employee" onSave={async (v, form) => added(await rpc<string>('add_employee', { cid: company.id, details: { ...v, work_days: workDays(form) } }))}>
        <Input label="Full name" name="full_name" required />
        <Input label="Work email" name="email" type="email" required hint={`They sign up at ${location.host} with this email.`} />
        <Input label="Job title" name="job_title" />
        <Select label="Employment type" name="employment_type" options={TYPES} />
        <Select label="Department" name="department_id" options={[['', 'None'], ...departments.map(d => [d.id, d.name] as [string, string])]} />
        <Select label="Manager" name="manager_id" hint="Approves their leave and claims" options={[['', 'None'], ...people.map(p => [p.id, p.full_name] as [string, string])]} />
        <Input label="Start date" name="join_date" type="date" defaultValue={today()} required />
        <Input label="Birth date" name="birth_date" type="date" hint="CPF rates depend on age" required={residency !== 'foreigner'} />
        <Select label="Residency" name="residency" options={RESIDENCY} value={residency} onChange={(e: any) => setResidency(e.target.value)} />
        <PrDate residency={residency} />
        <Select label="Paid" name="basis" options={BASIS} />
        <Input label="Pay rate" name="rate" type="number" min="0" step="0.01" inputMode="decimal" required />
        <WorkDays value={company.default_work_days} />
      </Form>
    </Dialog>
  );
}

export function Person({ id }: { id: string }) {
  const { person, isAdmin, isOwner, me } = useSession();
  const p = person(id);
  const [tab, setTab] = useState('Details');
  if (!p) return <Page title="Not found" ply="mint"><Empty>This person is not in your company.</Empty></Page>;
  const full = isAdmin || me?.id === id;
  const tabs = full ? ['Details', 'Pay', 'Leave'] : ['Details'];
  return (
    <Page title={p.full_name} ply="mint" intro={[p.job_title, p.employee_no].filter(Boolean).join(', ')} actions={<Link to="/people">All people</Link>}>
      {tabs.length > 1 && <div className="tabs" role="tablist">{tabs.map(t => <button key={t} role="tab" aria-selected={t === tab} onClick={() => setTab(t)}>{t}</button>)}</div>}
      {tab === 'Details' && <Details p={p} full={full} />}
      {tab === 'Pay' && <Pay p={p} canEdit={isAdmin && (me?.id !== id || isOwner)} />}
      {tab === 'Leave' && <LeaveDays p={p} canEdit={isAdmin && (me?.id !== id || isOwner)} />}
    </Page>
  );
}

function Details({ p, full }: { p: Employee; full: boolean }) {
  const { company, people, person, isAdmin, isOwner, reload } = useSession();
  const departments = useDepartments(company.id);
  const priv = useLoad(async () => full ? get<PrivateInfo>(db.from('employee_private').select('*').eq('employee_id', p.id).single()) : null, [p.id, full]);
  if (!departments.data || priv.data === undefined) return <Loading of={departments.data ? priv : departments} />;
  const facts = (rows: [string, unknown][]) => <dl className="facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{(v as string) || 'Not set'}</dd></div>)}</dl>;

  if (!isAdmin) return <>
    <Section title="Work">{facts([['Email', p.email], ['Phone', p.phone], ['Department', departments.data.find(d => d.id === p.department_id)?.name], ['Manager', person(p.manager_id)?.full_name], ['Joined', date(p.join_date)]])}</Section>
    {priv.data && <Section title="Personal">{facts([['Birth date', date(priv.data.birth_date)], ['Residency', LABELS[priv.data.residency]], ['Bank', priv.data.bank_name], ['Bank account', priv.data.bank_account]])}<p className="key">Something wrong? Ask an admin to update it.</p></Section>}
  </>;

  return <>
    <Section title="Work">
      <Form button="Save work details" onSave={async (v, form) => {
        await get(db.from('employees').update({
          full_name: v.full_name, email: v.email.toLowerCase(), phone: blank(v.phone), job_title: blank(v.job_title), employee_no: v.employee_no, employment_type: v.employment_type,
          department_id: blank(v.department_id), manager_id: blank(v.manager_id), join_date: v.join_date, last_day: blank(v.last_day), work_days: workDays(form),
        }).eq('id', p.id));
        await reload();
      }}>
        <Input label="Full name" name="full_name" defaultValue={p.full_name} required />
        <Input label="Employee number" name="employee_no" defaultValue={p.employee_no} required />
        <Input label="Work email" name="email" type="email" defaultValue={p.email} required />
        <Input label="Phone" name="phone" type="tel" defaultValue={p.phone ?? ''} />
        <Input label="Job title" name="job_title" defaultValue={p.job_title ?? ''} />
        <Select label="Employment type" name="employment_type" options={TYPES} defaultValue={p.employment_type} />
        <Select label="Department" name="department_id" defaultValue={p.department_id ?? ''} options={[['', 'None'], ...departments.data.map(d => [d.id, d.name] as [string, string])]} />
        <Select label="Manager" name="manager_id" defaultValue={p.manager_id ?? ''} options={[['', 'None'], ...people.filter(x => x.id !== p.id).map(x => [x.id, x.full_name] as [string, string])]} />
        <Input label="Start date" name="join_date" type="date" defaultValue={p.join_date} required />
        <Input label="Last day" name="last_day" type="date" defaultValue={p.last_day ?? ''} hint="Set this when someone leaves. Final pay is pro-rated." />
        <WorkDays value={p.work_days} />
      </Form>
    </Section>
    {priv.data && <PrivateForm p={p} info={priv.data} saved={priv.reload} />}
    {isOwner && p.user_id && <Access p={p} />}
  </>;
}

function PrivateForm({ p, info, saved }: { p: Employee; info: PrivateInfo; saved: () => Promise<void> }) {
  const [residency, setResidency] = useState<string>(info.residency);
  return (
    <Section title="Personal and statutory">
      <Form button="Save personal details" onSave={async v => {
        await get(db.from('employee_private').update({
          birth_date: blank(v.birth_date), residency: v.residency, pr_start_date: v.residency === 'pr' ? blank(v.pr_start_date) : null, nric_fin: blank(v.nric_fin?.toUpperCase()),
          work_pass_type: blank(v.work_pass_type), pass_expiry: blank(v.pass_expiry), bank_name: blank(v.bank_name), bank_account: blank(v.bank_account?.replace(/[\s-]/g, '')),
          shg_fund: v.shg_fund, foreign_levy_monthly: residency === 'foreigner' ? Number(v.foreign_levy_monthly || 0) : 0,
        }).eq('employee_id', p.id));
        await saved();
      }}>
        <Input label="Birth date" name="birth_date" type="date" defaultValue={info.birth_date ?? ''} hint="CPF rates depend on age" />
        <Input label="NRIC or FIN" name="nric_fin" defaultValue={info.nric_fin ?? ''} autoComplete="off" />
        <Select label="Residency" name="residency" options={RESIDENCY} value={residency} onChange={(e: any) => setResidency(e.target.value)} />
        <PrDate residency={residency} value={info.pr_start_date} />
        {residency === 'foreigner' && <>
          <Input label="Work pass" name="work_pass_type" defaultValue={info.work_pass_type ?? ''} hint="Work Permit, S Pass or Employment Pass" />
          <Input label="Pass expiry" name="pass_expiry" type="date" defaultValue={info.pass_expiry ?? ''} />
          <Input label="Foreign worker levy per month" name="foreign_levy_monthly" type="number" min="0" step="0.01" defaultValue={info.foreign_levy_monthly} hint="Counted as a company cost, never deducted from pay" />
        </>}
        <Select label="Community fund" name="shg_fund" options={FUNDS} defaultValue={info.shg_fund} hint="Deducted each month by wage band" />
        <Input label="Bank" name="bank_name" defaultValue={info.bank_name ?? ''} />
        <Input label="Bank account" name="bank_account" inputMode="numeric" defaultValue={info.bank_account ?? ''} autoComplete="off" />
      </Form>
    </Section>
  );
}

function Access({ p }: { p: Employee }) {
  const { company } = useSession();
  const role = useLoad(async () => (await get<{ role: Role }[]>(db.from('memberships').select('role').eq('company_id', company.id).eq('user_id', p.user_id!)))[0]?.role, [p.id]);
  if (!role.data || role.data === 'owner') return null;
  const admin = role.data === 'admin';
  return (
    <Section title="App access">
      <p>{admin ? 'Admin: can see everyone\'s pay and run payroll.' : 'Employee: sees their own pay, leave and claims, and approves for anyone they manage.'}</p>
      <ActionButton act={async () => { await rpc('set_employee_admin', { eid: p.id, make_admin: !admin }); await role.reload(); }}
        confirm={admin ? `Remove admin access from ${p.full_name}?` : `Let ${p.full_name} see everyone's pay and run payroll?`}>{admin ? 'Remove admin access' : 'Make admin'}</ActionButton>
    </Section>
  );
}

function Pay({ p, canEdit }: { p: Employee; canEdit: boolean }) {
  const { company } = useSession();
  const year = +today().slice(0, 4);
  const pay = useLoad(async () => {
    const by = (t: string) => db.from(t).select('*').eq('employee_id', p.id);
    const [salaries, items, opening] = await Promise.all([
      get<Salary[]>(by('salary_records').order('effective_from', { ascending: false })), get<PayItem[]>(by('recurring_pay_items').order('label')),
      get<any[]>(by('payroll_opening_balances').eq('year', year)),
    ]);
    return { salaries, items, opening: opening[0] };
  }, [p.id]);
  if (!pay.data) return <Loading of={pay} />;
  const { salaries, items, opening } = pay.data;
  const own = { company_id: company.id, employee_id: p.id };
  const remove = (table: string, id: string) => async () => { await get(db.from(table).delete().eq('id', id)); await pay.reload(); };
  const start = nextMonth(today());
  return <>
    <Section title="Pay rate">
      {salaries.length ? <table><thead><tr><th>From</th><th className="num">Rate</th><th>Note</th>{canEdit && <th />}</tr></thead><tbody>{salaries.map(s => <tr key={s.id}>
        <td>{date(s.effective_from)}</td><td className="num">{money(s.rate)} a {LABELS[s.basis]}</td><td>{s.note}</td>
        {canEdit && <td className="num"><ActionButton className="quiet" confirm="Remove this pay rate? Draft payroll will use the one before it." act={remove('salary_records', s.id)}>Remove</ActionButton></td>}
      </tr>)}</tbody></table> : <Empty>No pay rate yet.</Empty>}
      {canEdit && <details><summary>Change pay rate</summary>
        <Form button="Save new rate" onSave={async (v, form) => { await get(db.from('salary_records').insert({ ...own, effective_from: v.effective_from, basis: v.basis, rate: Number(v.rate), note: blank(v.note) })); form.reset(); await pay.reload(); }}>
          <Input label="From" name="effective_from" type="date" defaultValue={salaries.length ? start : p.join_date} required />
          <Select label="Paid" name="basis" options={BASIS} defaultValue={salaries[0]?.basis ?? 'monthly'} />
          <Input label="Rate" name="rate" type="number" min="0" step="0.01" required /><Input label="Note" name="note" />
        </Form></details>}
    </Section>
    <Section title="Fixed monthly items">
      {items.length ? <table><thead><tr><th>Item</th><th>Dates</th><th>CPF</th><th className="num">Per month</th>{canEdit && <th />}</tr></thead><tbody>{items.map(i => <tr key={i.id}>
        <td>{i.label}</td><td>{i.effective_to ? `${date(i.effective_from)} to ${date(i.effective_to)}` : `From ${date(i.effective_from)}`}</td><td>{i.kind === 'earning' ? (i.cpf_payable ? 'Yes' : 'No') : ''}</td>
        <td className="num">{i.kind === 'deduction' ? `(${money(i.amount)})` : money(i.amount)}</td>
        {canEdit && <td className="num"><ActionButton className="quiet" confirm={`Remove ${i.label}?`} act={remove('recurring_pay_items', i.id)}>Remove</ActionButton></td>}
      </tr>)}</tbody></table> : <Empty>No allowances or deductions.</Empty>}
      {canEdit && <details><summary>Add an allowance or deduction</summary>
        <Form button="Add item" onSave={async (v, form) => {
          await get(db.from('recurring_pay_items').insert({ ...own, kind: v.kind, label: v.label, amount: Number(v.amount), effective_from: v.effective_from, effective_to: blank(v.effective_to), cpf_payable: v.cpf === 'on', prorate: v.prorate === 'on' }));
          form.reset(); await pay.reload();
        }}>
          <Select label="Type" name="kind" options={[['earning', 'Allowance'], ['deduction', 'Deduction']]} /><Input label="Name" name="label" required />
          <Input label="Amount per month" name="amount" type="number" min="0.01" step="0.01" required /><Input label="From" name="effective_from" type="date" defaultValue={today().slice(0, 8) + '01'} required />
          <Input label="Until" name="effective_to" type="date" hint="Leave empty if it has no end date" />
          <Check label="CPF is payable on this allowance" name="cpf" defaultChecked /><Check label="Reduce the allowance for part months and unpaid leave" name="prorate" defaultChecked />
        </Form></details>}
    </Section>
    {canEdit && <Section title={`Paid elsewhere in ${year}`}>
      <p>Fill this in once if you ran payroll in another system earlier this year. It keeps the yearly CPF ceiling on bonuses correct.</p>
      <Form button="Save amounts" onSave={async v => {
        await get(db.from('payroll_opening_balances').upsert({ ...own, year, ow_subject: Number(v.ow || 0), aw_paid: Number(v.aw || 0), aw_subject: Number(v.awc || 0) }));
        await pay.reload();
      }}>
        <Input label="Monthly wages that had CPF" name="ow" type="number" min="0" step="0.01" defaultValue={opening?.ow_subject ?? 0} hint="Count at most $8,000 for each month" />
        <Input label="Bonuses paid" name="aw" type="number" min="0" step="0.01" defaultValue={opening?.aw_paid ?? 0} />
        <Input label="Bonuses that had CPF" name="awc" type="number" min="0" step="0.01" defaultValue={opening?.aw_subject ?? 0} />
      </Form>
    </Section>}
  </>;
}

function LeaveDays({ p, canEdit }: { p: Employee; canEdit: boolean }) {
  const { company } = useSession();
  const now = +today().slice(0, 4);
  const [year, setYear] = useState(now);
  const asOf = year === now ? today() : year > now ? `${year}-01-01` : `${year}-12-31`;
  const load = useLoad(async () => {
    const [balances, grants] = await Promise.all([rpc<Balance[]>('leave_balances', { eid: p.id, as_of: asOf }),
      get<{ leave_type_id: string; days: number | null; carried_over: number }[]>(db.from('leave_entitlements').select('*').eq('employee_id', p.id).eq('year', year))]);
    return { balances, grants };
  }, [p.id, year]);
  const dash = (n: number | null) => (n === null ? 'No limit' : Number(n));
  return (
    <Section title={`Leave in ${year}`} actions={<div className="actions"><button onClick={() => setYear(year - 1)}>{year - 1}</button><button onClick={() => setYear(year + 1)}>{year + 1}</button></div>}>
      <Loading of={load} />
      {load.data && <div className="scroll"><table><thead><tr><th>Type</th><th className="num">Entitled</th><th className="num">Taken or booked</th><th className="num">Pending</th><th className="num">Left</th></tr></thead>
        <tbody>{load.data.balances.map(b => <tr key={b.leave_type_id}><td>{b.name}</td><td className="num">{dash(b.entitled)}</td><td className="num">{Number(b.taken)}</td><td className="num">{Number(b.pending)}</td><td className="num"><b>{dash(b.remaining)}</b></td></tr>)}</tbody></table></div>}
      {canEdit && load.data && <details><summary>Grant days or carry over</summary>
        <p>Grant childcare, maternity and paternity leave here once you have checked eligibility. A figure in "Days" replaces the calculated entitlement for {year}.</p>
        <Form button="Save leave days" onSave={async (v: Values) => {
          await get(db.from('leave_entitlements').upsert({ company_id: company.id, employee_id: p.id, leave_type_id: v.type, year, days: v.days === '' ? null : Number(v.days), carried_over: Number(v.carried || 0) }));
          await load.reload();
        }}>
          <Select label="Leave type" name="type" options={load.data.balances.filter(b => b.rule !== 'unlimited').map(b => [b.leave_type_id, b.name])} />
          <Input label={`Days for ${year}`} name="days" type="number" min="0" step="0.5" hint="Leave empty to use the calculated days" />
          <Input label={`Carried over from ${year - 1}`} name="carried" type="number" min="0" step="0.5" />
        </Form>
        {load.data.grants.length > 0 && <p className="key">Set for {year}: {load.data.grants.map(g => `${load.data!.balances.find(b => b.leave_type_id === g.leave_type_id)?.name ?? 'Inactive type'}, ${g.days === null ? 'calculated days' : plural(g.days, 'day')}${Number(g.carried_over) ? ` plus ${Number(g.carried_over)} carried over` : ''}`).join('; ')}</p>}
      </details>}
      {year === now && <p className="key">Counted for {month(today())}.</p>}
    </Section>
  );
}
