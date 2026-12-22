import { useEffect, useState } from 'react';
import { db, get, openDocument, rpc, uploadDocument } from '../supabase';
import { useSession } from '../session';
import { plural, range, today } from '../format';
import type { Balance, LeaveRequest, LeaveType } from '../types';
import { ActionButton, Decide, Dialog, Empty, Field, Form, Input, Loading, Page, Section, Select, Status, blank, useAction, useLoad, ErrorNote } from '../ui';

const span = (r: LeaveRequest) => range(r.start_date, r.end_date) + (r.half_day === 'none' ? '' : r.half_day === 'am' ? ', morning' : ', afternoon');

export function Leave() {
  const { company, me, isAdmin, isManager, isOwner, person } = useSession();
  const [asking, setAsking] = useState(false);
  const load = useLoad(async () => {
    const [requests, types, balances] = await Promise.all([
      get<LeaveRequest[]>(db.from('leave_requests').select('*').eq('company_id', company.id).order('start_date', { ascending: false }).limit(500)),
      get<LeaveType[]>(db.from('leave_types').select('*').eq('company_id', company.id).order('sort_order')),
      me ? rpc<Balance[]>('leave_balances', { eid: me.id, as_of: today() }) : Promise.resolve([]),
    ]);
    return { requests, types, balances };
  }, [company.id, me?.id]);
  const d = load.data;
  const type = (id: string) => d?.types.find(t => t.id === id);
  const mine = d?.requests.filter(r => r.employee_id === me?.id) ?? [];
  const team = d?.requests.filter(r => r.employee_id !== me?.id) ?? [];
  const waiting = [...team, ...(isOwner ? mine : [])].filter(r => r.status === 'pending');
  const decided = team.filter(r => r.status !== 'pending').slice(0, 50);
  const cancel = (r: LeaveRequest) => <ActionButton className="quiet" confirm={`Cancel leave for ${span(r)}?`} act={async () => { await rpc('cancel_leave', { rid: r.id }); await load.reload(); }}>Cancel</ActionButton>;

  return (
    <Page title="Leave" ply="sky" actions={me && <button className="primary" onClick={() => setAsking(true)}>Request leave</button>}>
      <Loading of={load} />
      {d && <>
        {(isAdmin || isManager) && <Section title="Waiting for a decision">
          {waiting.length ? <ul className="requests">{waiting.map(r => <li key={r.id}>
            <div><b>{person(r.employee_id)?.full_name}</b><span>{type(r.leave_type_id)?.name}, {plural(r.days, 'day')}</span><span>{span(r)}</span>{r.reason && <q>{r.reason}</q>}
              {r.document_path ? <ActionButton className="link" act={() => openDocument(r.document_path!)}>View certificate</ActionButton> : type(r.leave_type_id)?.requires_document && <em>No certificate attached</em>}</div>
            <Decide decide={async (approve, note) => { await rpc('decide_leave', { rid: r.id, approve, note }); await load.reload(); }} />
          </li>)}</ul> : <Empty>No requests are waiting.</Empty>}
        </Section>}
        {me && <Section title="Your balances">
          <div className="scroll"><table><thead><tr><th>Type</th><th className="num">Entitled</th><th className="num">Taken or booked</th><th className="num">Pending</th><th className="num">Left</th></tr></thead>
            <tbody>{d.balances.filter(b => b.entitled || b.rule === 'annual' || b.rule === 'sick').map(b => <tr key={b.leave_type_id}><td>{b.name}</td><td className="num">{Number(b.entitled)}</td><td className="num">{Number(b.taken)}</td><td className="num">{Number(b.pending)}</td><td className="num"><b>{Number(b.remaining)}</b></td></tr>)}</tbody></table></div>
        </Section>}
        {me && <Section title="Your requests">
          {mine.length ? <div className="scroll"><table><thead><tr><th>Dates</th><th>Type</th><th className="num">Days</th><th>Status</th><th /></tr></thead><tbody>{mine.map(r => <tr key={r.id}>
            <td>{span(r)}</td><td>{type(r.leave_type_id)?.name}</td><td className="num">{Number(r.days)}</td><td><Status value={r.status} />{r.decision_note && <small>{r.decision_note}</small>}</td>
            <td className="num">{!r.document_path && type(r.leave_type_id)?.requires_document && ['pending', 'approved'].includes(r.status) && <Attach r={r} done={load.reload} />}{(r.status === 'pending' || (r.status === 'approved' && (isAdmin || r.start_date > today()))) && cancel(r)}</td>
          </tr>)}</tbody></table></div> : <Empty>You have not requested any leave.</Empty>}
        </Section>}
        {(isAdmin || isManager) && decided.length > 0 && <Section title="Past decisions"><div className="scroll"><table><thead><tr><th>Name</th><th>Dates</th><th>Type</th><th className="num">Days</th><th>Status</th><th /></tr></thead><tbody>{decided.map(r => <tr key={r.id}>
          <td>{person(r.employee_id)?.full_name}</td><td>{span(r)}</td><td>{type(r.leave_type_id)?.name}</td><td className="num">{Number(r.days)}</td><td><Status value={r.status} /></td><td className="num">{isAdmin && r.status === 'approved' && cancel(r)}</td>
        </tr>)}</tbody></table></div></Section>}
        {asking && me && <AskForLeave balances={d.balances} onClose={() => setAsking(false)} done={async () => { setAsking(false); await load.reload(); }} />}
      </>}
    </Page>
  );
}

function Attach({ r, done }: { r: LeaveRequest; done: () => Promise<void> }) {
  const { company } = useSession();
  const { busy, error, run } = useAction();
  return <span className="action"><label className="file quiet">{busy ? 'Uploading' : 'Add certificate'}<input type="file" accept="image/*,application/pdf" disabled={busy} onChange={(e: any) => {
    const file = e.target.files[0];
    if (file) run(async () => { await rpc('attach_leave_document', { rid: r.id, document: await uploadDocument(company.id, r.employee_id, file) }); await done(); });
  }} /></label><ErrorNote text={error} /></span>;
}

function AskForLeave({ balances, onClose, done }: { balances: Balance[]; onClose: () => void; done: () => Promise<void> }) {
  const { company, me } = useSession();
  const [f, set] = useState({ type: balances[0]?.leave_type_id ?? '', from: '', to: '', half: 'none' });
  const [days, setDays] = useState<number | null>(null);
  const b = balances.find(x => x.leave_type_id === f.type);
  const to = f.to && f.to >= f.from ? f.to : f.from;
  const half = f.from === to ? f.half : 'none';
  const change = (k: string) => (e: any) => set({ ...f, [k]: e.target.value });
  useEffect(() => {
    let live = true;
    setDays(null);
    if (f.type && f.from) rpc<number>('preview_leave_days', { eid: me!.id, tid: f.type, from_date: f.from, to_date: to, half }).then(n => live && setDays(Number(n))).catch(() => {});
    return () => { live = false; };
  }, [f.type, f.from, to, half]);
  return (
    <Dialog title="Request leave" onClose={onClose}>
      <Form button="Send request" onSave={async (v, form) => {
        const file = (form.elements.namedItem('document') as HTMLInputElement).files?.[0];
        const document = file ? await uploadDocument(company.id, me!.id, file) : null;
        await rpc('submit_leave', { eid: me!.id, tid: f.type, from_date: f.from, to_date: to, half, note: blank(v.reason), document });
        await done();
      }}>
        <Select label="Type" name="type" wide value={f.type} onChange={change('type')} options={balances.filter(x => x.entitled !== 0 || x.rule === 'annual' || x.rule === 'sick').map(x => [x.leave_type_id, x.name])}
          hint={b && (b.remaining === null ? 'Unpaid. It will be taken off your pay.' : `${plural(b.remaining, 'day')} left today`)} />
        <Input label="First day" name="from" type="date" value={f.from} onChange={change('from')} required />
        <Input label="Last day" name="to" type="date" min={f.from} value={to} onChange={change('to')} required />
        {f.from && f.from === to && <Select label="Part of the day" name="half" value={f.half} onChange={change('half')} options={[['none', 'Full day'], ['am', 'Morning'], ['pm', 'Afternoon']]} />}
        <Input label="Reason" name="reason" wide hint="Optional" />
        <Field label={b?.requires_document ? 'Medical certificate or letter' : 'Document'} hint={b?.requires_document ? 'You can add it later' : 'Optional'} wide>{id => <input id={id} name="document" type="file" accept="image/*,application/pdf" />}</Field>
        {days !== null && <p className="result wide" role="status">{days === 0 ? 'Those dates are all rest days or public holidays.' : `This uses ${plural(days, 'day')}.`}</p>}
      </Form>
    </Dialog>
  );
}
