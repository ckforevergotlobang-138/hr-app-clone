import { useCallback, useEffect, useMemo, useState } from 'react';
import { APP_NAME } from './brand';
import { configured, db, get, rpc } from './supabase';
import { Link, usePath } from './router';
import { SessionContext, useSession, type Session } from './session';
import type { Company, Employee, Role } from './types';
import { ErrorNote } from './ui';
import { today } from './format';
import { SignIn, NewPassword, SetUpCompany } from './pages/Welcome';
import { Home } from './pages/Home';
import { People, Person } from './pages/People';
import { Leave } from './pages/Leave';
import { Claims } from './pages/Claims';
import { Payroll, PayrollRun } from './pages/Payroll';
import { Payslips, Payslip } from './pages/Payslips';
import { Settings } from './pages/Settings';

type Loaded = { memberships: { company_id: string; role: Role }[]; companies: Company[]; people: Employee[]; companyId: string };
const REMEMBER = 'company';
const remembered = () => { try { return localStorage.getItem(REMEMBER); } catch { return null; } };

export function App() {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    if (!configured) return;
    const { data } = db.auth.onAuthStateChange((event: string, session: any) => {
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setUserId(session?.user?.id ?? null);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  if (!configured) {
    return <main className="narrow"><h1>Connect Supabase</h1><p>Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> in Vercel or in a <code>.env.local</code> file, then deploy or restart.</p></main>;
  }
  if (userId === undefined) return null;
  if (!userId) return <SignIn />;
  if (recovering) return <NewPassword done={() => setRecovering(false)} />;
  return <Workspace key={userId} userId={userId} />;
}

function Workspace({ userId }: { userId: string }) {
  const [state, setState] = useState<Loaded>();
  const [error, setError] = useState('');

  const load = useCallback(async (wanted?: string) => {
    try {
      const memberships = await get(db.from('memberships').select('company_id, role').eq('user_id', userId));
      const companies = await get<Company[]>(db.from('companies').select('*').order('name'));
      const pick = wanted ?? remembered();
      const companyId = companies.find(c => c.id === pick)?.id ?? companies[0]?.id ?? '';
      const people = companyId ? await get(db.from('employees').select('*').eq('company_id', companyId).order('full_name')) : [];
      setState({ memberships, companies, people, companyId });
    } catch (e) { setError((e as Error).message); }
  }, [userId]);

  useEffect(() => { rpc('link_my_employee').catch(() => {}).then(() => load()); }, [load]);

  const session = useMemo<Session | null>(() => {
    const company = state?.companies.find(c => c.id === state.companyId);
    if (!state || !company) return null;
    const role = state.memberships.find(m => m.company_id === company.id)?.role ?? 'employee';
    const me = state.people.find(p => p.user_id === userId) ?? null;
    return {
      company, companies: state.companies, role, isAdmin: role !== 'employee', isOwner: role === 'owner', me, people: state.people,
      isManager: Boolean(me && state.people.some(p => p.manager_id === me.id && (!p.last_day || p.last_day >= today()))),
      person: id => state.people.find(p => p.id === id),
      reload: () => load(company.id),
      switchCompany: id => { try { localStorage.setItem(REMEMBER, id); } catch { /* private mode */ } load(id); },
    };
  }, [state, userId, load]);

  if (error) return <main className="narrow"><h1>The app could not load</h1><ErrorNote text={error} /><button onClick={() => location.reload()}>Try again</button></main>;
  if (!state) return null;
  if (!session) return <SetUpCompany done={() => load()} />;
  return <SessionContext.Provider value={session}><Shell /></SessionContext.Provider>;
}

function Shell() {
  const { company, companies, switchCompany, isAdmin, me } = useSession();
  const path = usePath();
  const [, page = '', id] = path.split('/');
  const nav: [string, string, string, boolean][] = [
    ['', 'Home', '', true], ['people', 'People', 'mint', true], ['leave', 'Leave', 'sky', true], ['claims', 'Claims', 'canary', true],
    ['payroll', 'Payroll', 'pink', isAdmin], ['payslips', 'My payslips', 'pink', Boolean(me)], ['settings', 'Settings', '', isAdmin],
  ];
  useEffect(() => { document.title = `${nav.find(n => n[0] === page)?.[1] ?? 'Home'} | ${APP_NAME}`; }, [page]);
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <img src="/icon.svg" alt="" width="28" height="28" /><strong>{APP_NAME}</strong>
        </div>
        {companies.length > 1
          ? <select aria-label="Company" value={company.id} onChange={(e: any) => switchCompany(e.target.value)}>{companies.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          : <p className="company">{company.name}</p>}
        <nav aria-label="Main">
          {nav.filter(n => n[3]).map(([to, label, ply]) => <Link key={to} to={`/${to}`} className={ply} current={page === to}>{label}</Link>)}
        </nav>
        <div className="me">{me && <span>{me.full_name}</span>}<button className="quiet" onClick={() => db.auth.signOut()}>Sign out</button></div>
      </aside>
      <main key={path}>
        {page === 'people' ? (id ? <Person id={id} /> : <People />)
          : page === 'leave' ? <Leave />
          : page === 'claims' ? <Claims />
          : page === 'payroll' && isAdmin ? (id ? <PayrollRun id={id} /> : <Payroll />)
          : page === 'payslips' ? (id ? <Payslip id={id} /> : <Payslips />)
          : page === 'settings' && isAdmin ? <Settings />
          : <Home />}
      </main>
    </div>
  );
}
