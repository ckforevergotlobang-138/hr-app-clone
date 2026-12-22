import { db, get, rpc } from '../supabase';
import { useSession } from '../session';
import { Link } from '../router';
import { addDays, date, dayName, money, month, plural, today } from '../format';
import type { Away, Balance, Entry, PrivateInfo, Run } from '../types';
import { Empty, Loading, Page, Section, useLoad } from '../ui';

export function Home() {
  const { company, me, isAdmin, isManager, people, person } = useSession();
  const start = today();
  const days = Array.from({ length: 14 }, (_, i) => addDays(start, i));
  const page = useLoad(async () => {
    const pending = (table: string) => get<{ employee_id: string }[]>(db.from(table).select('employee_id').eq('company_id', company.id).eq('status', 'pending'));
    const [leave, claims, away, holidays, balances, privates, runs] = await Promise.all([
      pending('leave_requests'), pending('claims'),
      rpc<Away[]>('whos_away', { cid: company.id, from_date: start, to_date: days[13] }),
      get<{ holiday_date: string; name: string }[]>(db.from('public_holidays').select('*').gte('holiday_date', start).lte('holiday_date', days[13])),
      me ? rpc<Balance[]>('leave_balances', { eid: me.id, as_of: start }) : Promise.resolve([]),
      isAdmin ? get<PrivateInfo[]>(db.from('employee_private').select('*').eq('company_id', company.id)) : Promise.resolve([]),
      get<Run[]>(db.from('payroll_runs').select('*').eq('company_id', company.id).order('period', { ascending: false })),
    ]);
    const issued = runs.filter(r => r.status !== 'draft');
    const slip = me && issued[0] ? (await get<Entry[]>(db.from('payroll_entries').select('*').eq('employee_id', me.id).eq('run_id', issued[0].id)))[0] : undefined;
    return { leave, claims, away, holidays, balances, privates, runs, slip, slipRun: issued[0] };
  }, [company.id, me?.id]);
  const d = page.data;
  if (!d) return <Page title="Home"><Loading of={page} /></Page>;

  const others = (list: { employee_id: string }[]) => list.filter(r => r.employee_id !== me?.id).length;
  const current = (id: string) => { const p = person(id); return p && (!p.last_day || p.last_day >= start); };
  const expiring = d.privates.filter(p => p.pass_expiry && p.pass_expiry <= addDays(start, 60) && current(p.employee_id));
  const noBirthDate = d.privates.filter(p => !p.birth_date && p.residency !== 'foreigner' && current(p.employee_id));
  const draft = d.runs.find(r => r.status === 'draft');
  const todo = [
    (isAdmin || isManager) && others(d.leave) > 0 && <Link to="/leave">Decide {plural(others(d.leave), 'leave request')}</Link>,
    (isAdmin || isManager) && others(d.claims) > 0 && <Link to="/claims">Decide {plural(others(d.claims), 'claim')}</Link>,
    isAdmin && draft && <Link to={`/payroll/${draft.id}`}>Finish {month(draft.period)} payroll</Link>,
    isAdmin && people.length < 2 && <Link to="/people">Add your first employee</Link>,
    ...noBirthDate.map(p => <Link to={`/people/${p.employee_id}`}>Add {person(p.employee_id)?.full_name}'s birth date, needed for CPF</Link>),
    ...expiring.map(p => <Link to={`/people/${p.employee_id}`}>{person(p.employee_id)?.full_name}'s work pass {p.pass_expiry! < start ? 'expired' : 'expires'} on {date(p.pass_expiry)}</Link>),
  ].filter(Boolean);
  const names = [...new Set(d.away.map(a => a.employee_id))];

  return (
    <Page title="Home">
      {(isAdmin || isManager) && <Section title="To do">{todo.length ? <ul className="todo">{todo.map((t, i) => <li key={i}>{t}</li>)}</ul> : <Empty>Nothing is waiting for you.</Empty>}</Section>}
      <Section title="Who's away, next two weeks">
        <div className="scroll"><table className="calendar">
          <thead><tr><th scope="col">Name</th>{days.map(x => {
            const h = d.holidays.find(y => y.holiday_date === x);
            const rest = !company.default_work_days.includes(new Date(x + 'T00:00:00Z').getUTCDay() || 7);
            return <th scope="col" key={x} className={h ? 'holiday' : rest ? 'rest' : ''} title={h?.name}>{dayName(x)}<b>{+x.slice(8)}</b></th>;
          })}</tr></thead>
          <tbody>
            {names.map(id => <tr key={id}><th scope="row">{person(id)?.full_name}</th>{days.map(x => {
              const a = d.away.find(y => y.employee_id === id && y.start_date <= x && y.end_date >= x);
              return <td key={x} className={a ? `away ${a.half_day}` : ''}>{a && <span className="sr">{a.half_day === 'none' ? 'Away' : `Away ${a.half_day}`}</span>}</td>;
            })}</tr>)}
            {!names.length && <tr><td colSpan={15} className="empty">Everyone is in.</td></tr>}
          </tbody>
        </table></div>
        {d.holidays.length > 0 && <p className="key">Public holidays: {d.holidays.map(h => `${h.name}, ${date(h.holiday_date)}`).join('; ')}</p>}
      </Section>
      {me && <div className="split">
        <Section title="Your leave" actions={<Link to="/leave">Request leave</Link>}>
          <dl className="facts">{d.balances.filter(b => b.entitled).map(b => <div key={b.leave_type_id}><dt>{b.name}</dt><dd>{plural(b.remaining!, 'day')} left</dd></div>)}</dl>
          {!d.balances.some(b => b.entitled) && <Empty>Paid leave starts after three months of service.</Empty>}
        </Section>
        <Section title="Your latest payslip" actions={<Link to="/payslips">All payslips</Link>}>
          {d.slip ? <Link to={`/payslips/${d.slip.id}`} className="stub"><span>{month(d.slipRun!.period)}</span><b>{money(d.slip.net_pay)}</b></Link> : <Empty>Your payslips appear here once payroll is finalised.</Empty>}
        </Section>
      </div>}
    </Page>
  );
}
