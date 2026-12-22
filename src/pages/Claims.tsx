import { useState } from 'react';
import { db, get, openDocument, rpc, uploadDocument } from '../supabase';
import { useSession } from '../session';
import { date, money, sum, today } from '../format';
import type { Claim, ClaimType } from '../types';
import { ActionButton, Decide, Dialog, Empty, Field, Form, Input, Loading, Page, Section, Select, Status, blank, useLoad } from '../ui';

export function Claims() {
  const { company, me, isAdmin, isManager, isOwner, person } = useSession();
  const [adding, setAdding] = useState(false);
  const load = useLoad(async () => {
    const [claims, types] = await Promise.all([
      get<Claim[]>(db.from('claims').select('*').eq('company_id', company.id).order('expense_date', { ascending: false }).limit(500)),
      get<ClaimType[]>(db.from('claim_types').select('*').eq('company_id', company.id).order('name')),
    ]);
    return { claims, types };
  }, [company.id]);
  const d = load.data;
  const type = (c: Claim) => d?.types.find(t => t.id === c.claim_type_id)?.name;
  const mine = d?.claims.filter(c => c.employee_id === me?.id) ?? [];
  const team = d?.claims.filter(c => c.employee_id !== me?.id) ?? [];
  const waiting = [...team, ...(isOwner ? mine : [])].filter(c => c.status === 'pending');
  const receipt = (c: Claim) => c.receipt_path && <ActionButton className="link" act={() => openDocument(c.receipt_path!)}>View receipt</ActionButton>;
  const owed = sum(mine.filter(c => c.status === 'approved').map(c => c.amount));

  return (
    <Page title="Claims" ply="canary" intro={owed > 0 ? `${money(owed)} approved for your next pay` : undefined} actions={me && <button className="primary" onClick={() => setAdding(true)}>New claim</button>}>
      <Loading of={load} />
      {d && <>
        {(isAdmin || isManager) && <Section title="Waiting for a decision">
          {waiting.length ? <ul className="requests">{waiting.map(c => <li key={c.id}>
            <div><b>{person(c.employee_id)?.full_name}</b><span>{money(c.amount)} for {type(c)?.toLowerCase()}{c.merchant && ` at ${c.merchant}`}</span><span>{date(c.expense_date)}</span>{c.description && <q>{c.description}</q>}{receipt(c) || <em>No receipt</em>}</div>
            <Decide decide={async (approve, note) => { await rpc('decide_claim', { claim: c.id, approve, note }); await load.reload(); }} />
          </li>)}</ul> : <Empty>No claims are waiting.</Empty>}
        </Section>}
        {me && <Section title="Your claims">
          {mine.length ? <div className="scroll"><table><thead><tr><th>Date</th><th>Type</th><th>Where</th><th className="num">Amount</th><th>Status</th><th /></tr></thead><tbody>{mine.map(c => <tr key={c.id}>
            <td>{date(c.expense_date)}</td><td>{type(c)}</td><td>{c.merchant}{c.description && <small>{c.description}</small>}</td><td className="num">{money(c.amount)}</td><td><Status value={c.status} />{c.decision_note && <small>{c.decision_note}</small>}</td>
            <td className="num">{receipt(c)}{(c.status === 'pending' || c.status === 'approved') && <ActionButton className="quiet" confirm={`Cancel this ${money(c.amount)} claim?`} act={async () => { await rpc('cancel_claim', { claim: c.id }); await load.reload(); }}>Cancel</ActionButton>}</td>
          </tr>)}</tbody></table></div> : <Empty>Add a claim and it is paid with your salary once approved.</Empty>}
        </Section>}
        {(isAdmin || isManager) && team.some(c => c.status !== 'pending') && <Section title="Past decisions"><div className="scroll"><table><thead><tr><th>Name</th><th>Date</th><th>Type</th><th>Where</th><th className="num">Amount</th><th>Status</th><th /></tr></thead><tbody>
          {team.filter(c => c.status !== 'pending').slice(0, 50).map(c => <tr key={c.id}><td>{person(c.employee_id)?.full_name}</td><td>{date(c.expense_date)}</td><td>{type(c)}</td><td>{c.merchant}</td><td className="num">{money(c.amount)}</td><td><Status value={c.status} /></td><td className="num">{receipt(c)}</td></tr>)}
        </tbody></table></div></Section>}
        {adding && me && <NewClaim types={d.types.filter(t => t.active)} onClose={() => setAdding(false)} done={async () => { setAdding(false); await load.reload(); }} />}
      </>}
    </Page>
  );
}

function NewClaim({ types, onClose, done }: { types: ClaimType[]; onClose: () => void; done: () => Promise<void> }) {
  const { company, me } = useSession();
  const [typeId, setTypeId] = useState(types[0]?.id ?? '');
  const type = types.find(t => t.id === typeId);
  return (
    <Dialog title="New claim" onClose={onClose}>
      <Form button="Send claim" onSave={async (v, form) => {
        const file = (form.elements.namedItem('receipt') as HTMLInputElement).files?.[0];
        const receipt = file ? await uploadDocument(company.id, me!.id, file) : null;
        await rpc('submit_claim', { eid: me!.id, tid: typeId, spent_on: v.spent_on, claim_amount: Number(v.amount), gst: v.gst ? Number(v.gst) : null, shop: blank(v.shop), note: blank(v.note), receipt });
        await done();
      }}>
        <Select label="Type" name="type" value={typeId} onChange={(e: any) => setTypeId(e.target.value)} options={types.map(t => [t.id, t.name])} hint={type?.monthly_limit ? `Up to ${money(type.monthly_limit)} a month` : undefined} />
        <Input label="Date spent" name="spent_on" type="date" max={today()} defaultValue={today()} required />
        <Input label="Amount" name="amount" type="number" min="0.01" step="0.01" inputMode="decimal" hint="Including GST" required />
        <Input label="GST in that amount" name="gst" type="number" min="0" step="0.01" inputMode="decimal" hint="Optional" />
        <Input label="Where" name="shop" wide /><Input label="What for" name="note" wide />
        <Field label="Receipt" wide hint="Photo or PDF, up to 10 MB">{id => <input id={id} name="receipt" type="file" accept="image/*,application/pdf" required={type?.requires_receipt} />}</Field>
      </Form>
    </Dialog>
  );
}
