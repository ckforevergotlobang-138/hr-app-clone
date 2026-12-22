import { APP_NAME } from '../brand';
import { db, get } from '../supabase';
import { useSession } from '../session';
import { Link } from '../router';
import { LABELS, date, money, month, monthEnd, sum } from '../format';
import type { Entry, Line, Run } from '../types';
import { Empty, Loading, Page, useLoad } from '../ui';

export function Payslips() {
  const { company, me } = useSession();
  const load = useLoad(async () => {
    if (!me) return [];
    const [runs, entries] = await Promise.all([
      get<Run[]>(db.from('payroll_runs').select('*').eq('company_id', company.id).neq('status', 'draft').order('period', { ascending: false })),
      get<Entry[]>(db.from('payroll_entries').select('*').eq('employee_id', me.id)),
    ]);
    return runs.flatMap(run => entries.filter(e => e.run_id === run.id).map(entry => ({ run, entry })));
  }, [me?.id]);
  return (
    <Page title="My payslips" ply="pink">
      <Loading of={load} />
      {load.data && (load.data.length ? <div className="stubs">{load.data.map(({ run, entry }) => <Link key={entry.id} to={`/payslips/${entry.id}`} className="stub"><span>{month(run.period)}<small>Paid {date(run.payment_date)}</small></span><b>{money(entry.net_pay)}</b></Link>)}</div>
        : <Empty>Your payslips appear here once payroll is finalised.</Empty>)}
    </Page>
  );
}

export function Payslip({ id }: { id: string }) {
  const { company, person, isAdmin, me } = useSession();
  const load = useLoad(async () => {
    const entry = await get<Entry>(db.from('payroll_entries').select('*').eq('id', id).single());
    const [run, lines] = await Promise.all([
      get<Run>(db.from('payroll_runs').select('*').eq('id', entry.run_id).single()), get<Line[]>(db.from('payroll_lines').select('*').eq('entry_id', id).order('sort_order')),
    ]);
    return { entry, run, lines };
  }, [id]);
  if (!load.data) return <Page title="Payslip" ply="pink"><Loading of={load} /></Page>;
  const { entry: e, run, lines } = load.data;
  const p = person(e.employee_id);
  const row = (label: string, amount: number, key?: string) => <tr key={key ?? label}><td>{label}</td><td className="num">{money(amount)}</td></tr>;
  const earnings = lines.filter(l => l.kind === 'earning');
  const absence = lines.filter(l => l.kind === 'deduction' && l.wage_class !== 'none');
  const other = lines.filter(l => l.kind === 'deduction' && l.wage_class === 'none');
  const claims = lines.filter(l => l.kind === 'reimbursement');
  const deducted = sum([...absence, ...other].map(l => l.amount).concat(e.cpf_employee, e.shg_amount));
  const dates = `${date(run.period < p!.join_date ? p!.join_date : run.period)} to ${date(p?.last_day && p.last_day < monthEnd(run.period) ? p.last_day : monthEnd(run.period))}`;
  return (
    <Page title={month(run.period)} ply="pink" actions={<><Link to={isAdmin && e.employee_id !== me?.id ? `/payroll/${run.id}` : '/payslips'}>Back</Link><button className="primary" onClick={() => print()}>Print or save PDF</button></>}>
      <article className="payslip">
        <header><div><h2>{company.name}</h2><p>{company.uen && `UEN ${company.uen}`}</p><p>{company.address}</p></div><strong>{run.status === 'draft' ? 'Draft payslip' : 'Payslip'}</strong></header>
        <dl className="facts"><div><dt>Name</dt><dd>{p?.full_name} ({p?.employee_no})</dd></div><div><dt>Salary period</dt><dd>{dates}</dd></div><div><dt>Payment date</dt><dd>{date(run.payment_date)}</dd></div>
          {e.basis && <div><dt>Basic rate</dt><dd>{money(e.rate)} a {LABELS[e.basis]}</dd></div>}{e.ot_hours > 0 && <div><dt>Overtime</dt><dd>{Number(e.ot_hours)} hours, {dates}</dd></div>}</dl>
        <div className="columns">
          <table><caption>Earnings</caption><tbody>{earnings.map(l => row(l.label, l.amount, l.id))}</tbody><tfoot>{row('Total earnings', sum(earnings.map(l => l.amount)))}</tfoot></table>
          <table><caption>Deductions</caption><tbody>{[...absence, ...other].map(l => row(l.label, l.amount, l.id))}{e.cpf_employee > 0 && row('Employee CPF', e.cpf_employee)}{e.shg_amount > 0 && row(LABELS[e.shg_fund], e.shg_amount)}</tbody><tfoot>{row('Total deductions', deducted)}</tfoot></table>
        </div>
        {claims.length > 0 && <table><caption>Reimbursements</caption><tbody>{claims.map(l => row(l.label, l.amount, l.id))}</tbody></table>}
        <div className="net"><span>Take-home pay</span><b>{money(e.net_pay)}</b></div>
        <footer>Your employer also paid {money(e.cpf_employer)} into your CPF this month. Made with {APP_NAME}.</footer>
      </article>
    </Page>
  );
}
