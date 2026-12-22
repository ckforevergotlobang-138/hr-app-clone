import { db, get } from '../supabase';
import { useSession } from '../session';
import { money } from '../format';
import type { ClaimType, LeaveType } from '../types';
import { ActionButton, Check, Empty, Form, Input, Loading, Page, Section, WorkDays, blank, useLoad, workDays } from '../ui';

const ENTITY: Record<string, string> = {
  memberships: 'app access', employees: 'work details', employee_private: 'personal details', salary_records: 'pay rate', recurring_pay_items: 'fixed pay item',
  payroll_opening_balances: 'earlier CPF wages', leave_entitlements: 'leave days', leave_requests: 'leave request', claims: 'claim', payroll_runs: 'payroll',
};
const VERB: Record<string, string> = { insert: 'added', update: 'changed', delete: 'removed' };

export function Settings() {
  const { company, reload, people } = useSession();
  const load = useLoad(async () => {
    const by = (t: string) => db.from(t).select('*').eq('company_id', company.id);
    const [departments, leaveTypes, claimTypes, log] = await Promise.all([
      get<{ id: string; name: string }[]>(by('departments').order('name')), get<LeaveType[]>(by('leave_types').order('sort_order')), get<ClaimType[]>(by('claim_types').order('name')),
      get<any[]>(by('activity_log').order('id', { ascending: false }).limit(40)),
    ]);
    return { departments, leaveTypes, claimTypes, log };
  }, [company.id]);
  const d = load.data;
  const save = (table: string, id: string, change: object) => async () => { await get(db.from(table).update(change).eq('id', id)); await load.reload(); };
  return (
    <Page title="Settings">
      <Section title="Company">
        <Form button="Save company" onSave={async (v, form) => {
          await get(db.from('companies').update({ name: v.name, uen: blank(v.uen), address: blank(v.address), cpf_submission_no: blank(v.csn), payday: Number(v.payday), hours_per_day: Number(v.hours), default_work_days: workDays(form) }).eq('id', company.id));
          await reload();
        }}>
          <Input label="Company name" name="name" defaultValue={company.name} required /><Input label="UEN" name="uen" defaultValue={company.uen ?? ''} />
          <Input label="Address" name="address" defaultValue={company.address ?? ''} wide /><Input label="CPF submission number" name="csn" defaultValue={company.cpf_submission_no ?? ''} />
          <Input label="Usual payday" name="payday" type="number" min="1" max="31" defaultValue={company.payday} required hint="Day of the month" />
          <Input label="Hours in a working day" name="hours" type="number" min="1" max="24" step="0.25" defaultValue={company.hours_per_day} required hint="Sets overtime rates for daily-paid staff" />
          <WorkDays value={company.default_work_days} />
        </Form>
      </Section>
      <Loading of={load} />
      {d && <>
        <Section title="Departments">
          {d.departments.length > 0 && <ul className="chips">{d.departments.map(x => <li key={x.id}>{x.name}<ActionButton className="quiet" confirm={`Remove ${x.name}? People in it will have no department.`} act={async () => { await get(db.from('departments').delete().eq('id', x.id)); await load.reload(); }}>Remove</ActionButton></li>)}</ul>}
          <Form button="Add department" onSave={async (v, form) => { await get(db.from('departments').insert({ company_id: company.id, name: v.name })); form.reset(); await load.reload(); }}><Input label="New department" name="name" required /></Form>
        </Section>
        <Section title="Leave types">
          <p>These start at the statutory minimum. You can give more, but check MOM's rules before you give less.</p>
          <div className="scroll"><table><thead><tr><th>Name</th><th>Paid</th><th className="num">Days</th><th>After</th><th /></tr></thead><tbody>{d.leaveTypes.map(t => <tr key={t.id} className={t.active ? '' : 'off'}>
            <td>{t.name}</td><td>{t.paid ? 'Yes' : 'No'}</td><td className="num">{t.rule === 'unlimited' ? 'No limit' : t.rule === 'annual' ? `${Number(t.days_per_year)}, rising to ${Number(t.max_days)}` : `${Number(t.days_per_year)}${t.rule === 'granted' ? ' when granted' : ''}`}</td><td>{t.min_service_months ? `${t.min_service_months} months` : 'Day one'}</td>
            <td className="num"><ActionButton className="quiet" act={save('leave_types', t.id, { active: !t.active })}>{t.active ? 'Turn off' : 'Turn on'}</ActionButton></td></tr>)}</tbody></table></div>
          {d.leaveTypes.filter(t => t.rule === 'annual').map(t => <details key={t.id}><summary>Change {t.name.toLowerCase()} days</summary>
            <Form button="Save days" onSave={async v => save('leave_types', t.id, { days_per_year: Number(v.days), yearly_increment: Number(v.step), max_days: Number(v.max) })()}>
              <Input label="First year" name="days" type="number" min="7" step="0.5" defaultValue={t.days_per_year} required /><Input label="Extra for each year" name="step" type="number" min="0" step="0.5" defaultValue={t.yearly_increment} required /><Input label="Most days" name="max" type="number" min="14" step="0.5" defaultValue={t.max_days} required />
            </Form></details>)}
          <details><summary>Add a leave type</summary>
            <Form button="Add leave type" onSave={async (v, form) => { await get(db.from('leave_types').insert({ company_id: company.id, name: v.name, rule: 'fixed', days_per_year: Number(v.days), min_service_months: Number(v.months), paid: v.paid === 'on', requires_document: v.doc === 'on', sort_order: 9 })); form.reset(); await load.reload(); }}>
              <Input label="Name" name="name" required /><Input label="Days a year" name="days" type="number" min="0.5" step="0.5" required /><Input label="Months of service first" name="months" type="number" min="0" defaultValue="0" required />
              <Check label="Paid" name="paid" defaultChecked /><Check label="Ask for a document" name="doc" />
            </Form></details>
        </Section>
        <Section title="Claim types">
          <div className="scroll"><table><thead><tr><th>Name</th><th className="num">Monthly limit</th><th>Receipt</th><th /></tr></thead><tbody>{d.claimTypes.map(t => <tr key={t.id} className={t.active ? '' : 'off'}><td>{t.name}</td><td className="num">{t.monthly_limit ? money(t.monthly_limit) : 'None'}</td><td>{t.requires_receipt ? 'Required' : 'Optional'}</td>
            <td className="num"><ActionButton className="quiet" act={save('claim_types', t.id, { active: !t.active })}>{t.active ? 'Turn off' : 'Turn on'}</ActionButton></td></tr>)}</tbody></table></div>
          <details><summary>Add or change a claim type</summary>
            <Form button="Save claim type" onSave={async (v, form) => { await get(db.from('claim_types').upsert({ company_id: company.id, name: v.name, monthly_limit: v.limit ? Number(v.limit) : null, requires_receipt: v.receipt === 'on' }, { onConflict: 'company_id,name' })); form.reset(); await load.reload(); }}>
              <Input label="Name" name="name" required hint="Use an existing name to change it" /><Input label="Monthly limit per person" name="limit" type="number" min="1" step="0.01" hint="Leave empty for no limit" /><Check label="Receipt required" name="receipt" defaultChecked />
            </Form></details>
        </Section>
        <Section title="Recent changes">
          {d.log.length ? <ul className="log">{d.log.map(l => <li key={l.id}><time>{new Date(l.created_at).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', dateStyle: 'medium', timeStyle: 'short' })}</time><span>{people.find(p => p.user_id === l.actor_id)?.full_name ?? 'Someone'} {VERB[l.action]} {ENTITY[l.entity] ?? l.entity}</span></li>)}</ul> : <Empty>Nothing yet.</Empty>}
        </Section>
      </>}
    </Page>
  );
}
