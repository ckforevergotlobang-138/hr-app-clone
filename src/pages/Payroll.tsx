import { Fragment, useState } from 'react';
import { db, get, rpc } from '../supabase';
import { useSession } from '../session';
import { Link, go } from '../router';
import { LABELS, date, downloadCsv, money, month, monthEnd, nextMonth, plural, sum, today } from '../format';
import type { Entry, Line, PrivateInfo, Run } from '../types';
import { ActionButton, Empty, Form, Input, Loading, Page, Section, Select, Status, useLoad } from '../ui';

const cost = (e: Entry) => sum([e.gross_pay, e.cpf_employer, e.sdl, e.foreign_levy, e.reimbursements]);

export function Payroll() {
  const { company } = useSession();
  const load = useLoad(async () => {
    const [runs, entries] = await Promise.all([
      get<Run[]>(db.from('payroll_runs').select('*').eq('company_id', company.id).order('period', { ascending: false })),
      get<Entry[]>(db.from('payroll_entries').select('*').eq('company_id', company.id).limit(5000)),
    ]);
    return { runs, entries };
  }, [company.id]);
  if (!load.data) return <Page title="Payroll" ply="pink"><Loading of={load} /></Page>;
  const { runs, entries } = load.data;
  const draft = runs.find(r => r.status === 'draft');
  const next = runs[0] ? nextMonth(runs[0].period) : today().slice(0, 8) + '01';
  const payday = [`${next.slice(0, 8)}${String(company.payday).padStart(2, '0')}`, monthEnd(next)].sort()[0];
  return (
    <Page title="Payroll" ply="pink" actions={draft && <button className="primary" onClick={() => go(`/payroll/${draft.id}`)}>Continue {month(draft.period)}</button>}>
      {!draft && <Section title="Start a payroll">
        <Form button="Create draft" onSave={async v => go(`/payroll/${await rpc<string>('create_payroll', { cid: company.id, month: `${v.month}-01`, pay_on: v.pay_on })}`)}>
          <Input label="Month" name="month" type="month" defaultValue={next.slice(0, 7)} min={runs[0] ? next.slice(0, 7) : '2026-01'} required />
          <Input label="Payment date" name="pay_on" type="date" defaultValue={payday} hint="Salaries are due within 7 days of the end of the month" required />
        </Form>
      </Section>}
      <Section title="All months">
        {runs.length ? <div className="scroll"><table><thead><tr><th>Month</th><th>Status</th><th>Payment date</th><th className="num">People</th><th className="num">Take-home pay</th><th className="num">Total cost</th></tr></thead><tbody>{runs.map(r => {
          const list = entries.filter(e => e.run_id === r.id);
          return <tr key={r.id}><th scope="row"><Link to={`/payroll/${r.id}`}>{month(r.period)}</Link></th><td><Status value={r.status} /></td><td>{date(r.payment_date)}</td><td className="num">{list.length}</td><td className="num">{money(sum(list.map(e => e.net_pay)))}</td><td className="num">{money(sum(list.map(cost)))}</td></tr>;
        })}</tbody></table></div> : <Empty>No payroll yet. Create a draft to see everyone's pay worked out. Nothing is final until you say so.</Empty>}
      </Section>
    </Page>
  );
}

export function PayrollRun({ id }: { id: string }) {
  const { person, isOwner, company } = useSession();
  const [open, setOpen] = useState<string | null>(null);
  const load = useLoad(async () => {
    const run = await get<Run>(db.from('payroll_runs').select('*').eq('id', id).single());
    const entries = await get<Entry[]>(db.from('payroll_entries').select('*').eq('run_id', id));
    const lines = entries.length ? await get<Line[]>(db.from('payroll_lines').select('*').in('entry_id', entries.map(e => e.id)).order('sort_order').limit(5000)) : [];
    return { run, entries, lines };
  }, [id]);
  if (!load.data) return <Page title="Payroll" ply="pink"><Loading of={load} /></Page>;
  const { run, lines } = load.data;
  const name = (e: Entry) => person(e.employee_id)?.full_name ?? '';
  const entries = [...load.data.entries].sort((a, b) => name(a).localeCompare(name(b)));
  const draft = run.status === 'draft';
  const total = (f: (e: Entry) => number) => sum(entries.map(f));
  const net = total(e => e.net_pay);
  const flagged = entries.filter(e => e.warnings.length);
  const call = (fn: string, args = {}) => async () => { await rpc(fn, { rid: id, ...args }); await load.reload(); };
  const file = (what: string) => `${what}-${run.period.slice(0, 7)}.csv`;
  const privates = async () => new Map((await get<PrivateInfo[]>(db.from('employee_private').select('*').eq('company_id', company.id))).map(p => [p.employee_id, p]));

  return (
    <Page title={`${month(run.period)} payroll`} ply="pink" intro={<><Status value={run.status} /> Payment date {date(run.payment_date)}</>} actions={<Link to="/payroll">All months</Link>}>
      <dl className="totals">
        <div><dt>Take-home pay</dt><dd>{money(net)}</dd></div>
        <div><dt>CPF to pay</dt><dd>{money(total(e => sum([e.cpf_employee, e.cpf_employer])))}</dd></div>
        <div><dt>SDL and levy</dt><dd>{money(total(e => sum([e.sdl, e.foreign_levy])))}</dd></div>
        <div><dt>Community funds</dt><dd>{money(total(e => e.shg_amount))}</dd></div>
        <div><dt>Total company cost</dt><dd>{money(total(cost))}</dd></div>
      </dl>
      {flagged.length > 0 && <Section title={`Check ${plural(flagged.length, 'person').replace('persons', 'people')}`}><ul className="todo">{flagged.map(e => <li key={e.id}><Link to={`/people/${e.employee_id}`}>{name(e)}</Link>: {e.warnings.join('. ')}</li>)}</ul></Section>}
      <Section title="Everyone's pay">
        <div className="scroll"><table className="payroll"><thead><tr><th>Name</th><th className="num">Pay before CPF</th><th className="num">Employee CPF</th><th className="num">Other deductions</th><th className="num">Claims</th><th className="num">Take-home pay</th><th className="num">Employer CPF</th></tr></thead>
          <tbody>{entries.map(e => <Fragment key={e.id}>
            <tr className={open === e.id ? 'open' : ''}><th scope="row"><button className="link" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>{name(e)}</button></th>
              <td className="num">{money(e.gross_pay)}</td><td className="num">{money(e.cpf_employee)}</td><td className="num">{money(sum([e.shg_amount, e.other_deductions]))}</td><td className="num">{money(e.reimbursements)}</td><td className="num"><b>{money(e.net_pay)}</b></td><td className="num">{money(e.cpf_employer)}</td></tr>
            {open === e.id && <tr className="detail"><td colSpan={7}><EntryDetail entry={e} lines={lines.filter(l => l.entry_id === e.id)} draft={draft} changed={load.reload} /></td></tr>}
          </Fragment>)}</tbody>
          <tfoot><tr><th>Total</th>{([e => e.gross_pay, e => e.cpf_employee, e => sum([e.shg_amount, e.other_deductions]), e => e.reimbursements, e => e.net_pay, e => e.cpf_employer] as ((e: Entry) => number)[]).map((f, i) => <td key={i} className="num">{money(total(f))}</td>)}</tr></tfoot>
        </table></div>
      </Section>
      <div className="actions run-actions">
        {draft && <>
          <ActionButton className="primary" act={call('finalise_payroll', { expected_net: net })} confirm={`Finalise ${month(run.period)}? Take-home pay is ${money(net)} for ${entries.length} people. Payslips become visible to staff.`}>Finalise payroll</ActionButton>
          <ActionButton act={call('refresh_payroll')}>Recalculate</ActionButton>
          <ActionButton className="danger" confirm="Delete this draft and everything you typed in it?" act={async () => { await rpc('delete_draft_payroll', { rid: id }); go('/payroll'); }}>Delete draft</ActionButton>
        </>}
        {!draft && <>
          {run.status === 'finalised' && <ActionButton className="primary" act={call('mark_payroll_paid')} confirm="Mark this payroll as paid? It cannot be reopened after that.">Mark as paid</ActionButton>}
          <ActionButton act={async () => { const p = await privates(); downloadCsv(file('bank-payments'), [['Name', 'Bank', 'Account number', 'Amount', 'Reference'], ...entries.map(e => [name(e), p.get(e.employee_id)?.bank_name ?? '', p.get(e.employee_id)?.bank_account ?? '', Number(e.net_pay).toFixed(2), `Salary ${run.period.slice(0, 7)}`])]); }}>Download bank list</ActionButton>
          <ActionButton act={async () => { const p = await privates(); downloadCsv(file('cpf'), [['NRIC', 'Name', 'Ordinary wages', 'Additional wages', 'Employee CPF', 'Employer CPF', 'Total CPF', 'SDL', 'Community fund', 'Fund amount'], ...entries.map(e => [p.get(e.employee_id)?.nric_fin ?? '', name(e), e.ordinary_wages, e.additional_wages, e.cpf_employee, e.cpf_employer, sum([e.cpf_employee, e.cpf_employer]), e.sdl, LABELS[e.shg_fund], e.shg_amount])]); }}>Download CPF summary</ActionButton>
          {run.status === 'finalised' && isOwner && <ActionButton confirm="Reopen this payroll? Staff will not see these payslips until you finalise again." act={call('reopen_payroll')}>Reopen</ActionButton>}
        </>}
      </div>
    </Page>
  );
}

function EntryDetail({ entry: e, lines, draft, changed }: { entry: Entry; lines: Line[]; draft: boolean; changed: () => Promise<void> }) {
  const { me, isOwner } = useSession();
  const canEdit = draft && (e.employee_id !== me?.id || isOwner);
  const units = e.basis === 'daily' ? 'Days worked' : e.basis === 'hourly' ? 'Hours worked' : null;
  return (
    <div className="split">
      <div>
        <table className="lines"><tbody>
          {lines.map(l => <tr key={l.id}><td>{l.label}{l.is_manual && canEdit && <ActionButton className="link" act={async () => { await rpc('remove_payroll_line', { line: l.id }); await changed(); }}>Remove</ActionButton>}</td><td className="num">{l.kind === 'deduction' ? `(${money(l.amount)})` : money(l.amount)}</td></tr>)}
          {e.cpf_employee > 0 && <tr><td>Employee CPF</td><td className="num">({money(e.cpf_employee)})</td></tr>}
          {e.shg_amount > 0 && <tr><td>{LABELS[e.shg_fund]}</td><td className="num">({money(e.shg_amount)})</td></tr>}
          <tr className="total"><td>Take-home pay</td><td className="num">{money(e.net_pay)}</td></tr>
        </tbody></table>
        <p className="key">Company also pays: CPF {money(e.cpf_employer)}, SDL {money(e.sdl)}{e.foreign_levy > 0 && `, worker levy ${money(e.foreign_levy)}`}. <Link to={`/payslips/${e.id}`}>View payslip</Link></p>
      </div>
      {canEdit && <div>
        <Form key={`${e.units_worked}/${e.ot_hours}`} button="Update hours" onSave={async v => { await rpc('set_payroll_inputs', { entry: e.id, units: Number(v.units || 0), overtime: Number(v.ot || 0) }); await changed(); }}>
          {units && <Input label={units} name="units" type="number" min="0" step="0.25" defaultValue={e.units_worked} />}
          <Input label="Overtime hours" name="ot" type="number" min="0" step="0.25" defaultValue={e.ot_hours} hint={e.ot_rate ? `Paid at ${money(e.ot_rate)} an hour` : undefined} />
        </Form>
        <details><summary>Add a one-off item</summary>
          <Form button="Add item" onSave={async (v, form) => {
            const [line_kind, cls] = v.type.split('/');
            await rpc('add_payroll_line', { entry: e.id, line_kind, line_label: v.label, line_amount: Number(v.amount), class: cls });
            form.reset(); await changed();
          }}>
            <Select label="Type" name="type" options={[['earning/additional', 'Bonus or commission'], ['earning/ordinary', 'Pay for this month'], ['earning/none', 'Payment without CPF'], ['deduction/none', 'Deduction from take-home pay'], ['deduction/ordinary', 'Pay reduction, such as absence'], ['reimbursement/none', 'Reimbursement']]} />
            <Input label="Name on payslip" name="label" required /><Input label="Amount" name="amount" type="number" min="0.01" step="0.01" required />
          </Form></details>
      </div>}
    </div>
  );
}
