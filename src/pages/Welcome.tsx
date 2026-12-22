import { useState } from 'react';
import { APP_NAME } from '../brand';
import { db, get, rpc } from '../supabase';
import { today } from '../format';
import { Form, Input, blank } from '../ui';

const Pad = () => (
  <div className="pad" aria-hidden="true">
    <i className="sky" /><i className="canary" />
    <div className="slip"><b>Payslip</b><p><span>Basic pay</span><span>2,600.00</span></p><p><span>Driving allowance</span><span>210.00</span></p><p><span>CPF</span><span>(562.00)</span></p><p className="total"><span>Take-home pay</span><span>2,248.00</span></p></div>
  </div>
);

export function SignIn() {
  const [mode, setMode] = useState<'in' | 'up' | 'reset'>('in');
  const [sent, setSent] = useState('');
  const submit = async ({ email, password }: Record<string, string>) => {
    if (mode === 'in') await get(db.auth.signInWithPassword({ email, password }));
    else if (mode === 'up') {
      const { session } = await get(db.auth.signUp({ email, password, options: { emailRedirectTo: location.origin } }));
      if (!session) setSent(`Open the link we sent to ${email} to finish signing up.`);
    } else {
      await get(db.auth.resetPasswordForEmail(email, { redirectTo: location.origin }));
      setSent(`If ${email} has an account, a reset link is on its way.`);
    }
  };
  const title = { in: 'Sign in', up: 'Create your account', reset: 'Reset your password' }[mode];
  return (
    <div className="welcome">
      <div className="welcome-form">
        <div className="brand"><img src="/icon.svg" alt="" width="32" height="32" /><strong>{APP_NAME}</strong></div>
        <h1>{title}</h1>
        {mode === 'up' && <p>Joining a company that already uses {APP_NAME}? Sign up with the work email your admin added for you.</p>}
        {sent ? <p role="status">{sent}</p> : (
          <Form key={mode} grid={false} button={{ in: 'Sign in', up: 'Create account', reset: 'Send reset link' }[mode]} onSave={submit}>
            <Input label="Work email" name="email" type="email" autoComplete="email" required />
            {mode !== 'reset' && <Input label="Password" name="password" type="password" minLength={mode === 'up' ? 10 : undefined}
              hint={mode === 'up' ? 'At least 10 characters' : undefined} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required />}
          </Form>
        )}
        <p className="switch">
          {mode !== 'in' && <button className="link" onClick={() => { setMode('in'); setSent(''); }}>Sign in instead</button>}
          {mode === 'in' && <><button className="link" onClick={() => setMode('up')}>Create an account</button><button className="link" onClick={() => setMode('reset')}>Forgot password</button></>}
        </p>
      </div>
      <Pad />
    </div>
  );
}

export function NewPassword({ done }: { done: () => void }) {
  return (
    <main className="narrow"><h1>Choose a new password</h1>
      <Form grid={false} button="Save password" onSave={async v => { await get(db.auth.updateUser({ password: v.password })); done(); }}>
        <Input label="New password" name="password" type="password" minLength={10} autoComplete="new-password" hint="At least 10 characters" required />
      </Form>
    </main>
  );
}

export function SetUpCompany({ done }: { done: () => void }) {
  return (
    <main className="narrow"><h1>Set up your company</h1>
      <p>Expecting to join an existing company? Ask your admin to add this email address to your employee record, then sign in again.</p>
      <Form grid={false} button="Create company" onSave={async v => {
        await rpc('create_company', { company_name: v.company, my_name: v.name, my_join_date: v.joined, company_uen: blank(v.uen) });
        done();
      }}>
        <Input label="Company name" name="company" required maxLength={200} />
        <Input label="UEN" name="uen" hint="Optional. Shown on payslips." />
        <Input label="Your full name" name="name" autoComplete="name" required />
        <Input label="Your start date at the company" name="joined" type="date" defaultValue={today()} required />
      </Form>
      <button className="link" onClick={() => db.auth.signOut()}>Sign out</button>
    </main>
  );
}
