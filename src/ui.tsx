import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, set] = useState<{ data?: T; error?: string }>({});
  const latest = useRef(0);
  const reload = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const data = await load();
      if (turn === latest.current) set({ data });
    } catch (e) {
      if (turn === latest.current) set(s => ({ ...s, error: (e as Error).message }));
    }
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { ...state, reload };
}

/** Runs an action once at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true); setError('');
    try { await work(); return true; } catch (e) { setError((e as Error).message); return false; } finally { setBusy(false); }
  };
  return { busy, error, run, setError };
}

export const ErrorNote = ({ text }: { text?: string }) => (text ? <p className="error" role="alert">{text}</p> : null);
export const Status = ({ value }: { value: string }) => <span className={`status ${value}`}>{value[0].toUpperCase() + value.slice(1)}</span>;

export function Page({ title, ply, intro, actions, children }: { title: ReactNode; ply?: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className={`page-head ${ply ?? ''}`}>
        <div><h1>{title}</h1>{intro && <p>{intro}</p>}</div>
        {actions && <div className="actions">{actions}</div>}
      </header>
      <div className="page-body">{children}</div>
    </>
  );
}

export function Section({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return <section><div className="section-head"><h2>{title}</h2>{actions}</div>{children}</section>;
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;

export function Loading({ of }: { of: { data?: unknown; error?: string } }) {
  if (of.error) return <ErrorNote text={of.error} />;
  return of.data === undefined ? <p className="empty" aria-busy="true">Loading</p> : null;
}

export function Field({ label, hint, children, wide }: { label: string; hint?: ReactNode; children: (id: string) => ReactNode; wide?: boolean }) {
  const id = useId();
  return <div className={wide ? 'field wide' : 'field'}><label htmlFor={id}>{label}</label>{children(id)}{hint && <small>{hint}</small>}</div>;
}

type InputProps = { label: string; name: string; hint?: ReactNode; wide?: boolean; [attr: string]: any };
export const Input = ({ label, hint, wide, ...rest }: InputProps) =>
  <Field label={label} hint={hint} wide={wide}>{id => <input id={id} {...rest} />}</Field>;
export const Select = ({ label, hint, wide, options, ...rest }: InputProps & { options: [string, string][] }) =>
  <Field label={label} hint={hint} wide={wide}>{id => <select id={id} {...rest}>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>}</Field>;
export const Check = ({ label, ...rest }: InputProps) => <label className="check"><input type="checkbox" {...rest} />{label}</label>;

export const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun']];
export function WorkDays({ value }: { value: number[] }) {
  return (
    <fieldset className="field wide days"><legend>Working days</legend>
      {DAYS.map(([n, d]) => <label key={n}><input type="checkbox" name="work_days" value={n} defaultChecked={value.includes(n)} /><span>{d}</span></label>)}
    </fieldset>
  );
}

export type Values = Record<string, string>;
export const values = (form: HTMLFormElement): Values =>
  Object.fromEntries([...new FormData(form)].filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, (v as string).trim()]));
export const blank = (v?: string) => (v ? v : null);
export const workDays = (form: HTMLFormElement) => new FormData(form).getAll('work_days').map(Number);

export function Form({ onSave, button, children, after, grid = true }: {
  onSave: (v: Values, form: HTMLFormElement) => Promise<unknown>; button: string; children: ReactNode; after?: ReactNode; grid?: boolean;
}) {
  const { busy, error, run } = useAction();
  const [saved, setSaved] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setSaved(false);
    if (await run(() => onSave(values(form), form))) setSaved(true);
  };
  return (
    <form onSubmit={submit} onChange={() => setSaved(false)}>
      <div className={grid ? 'grid' : 'stack'}>{children}</div>
      <ErrorNote text={error} />
      <div className="actions"><button className="primary" disabled={busy}>{busy ? 'Working' : button}</button>{after}{saved && <span className="saved" role="status">Saved</span>}</div>
    </form>
  );
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <div className="section-head"><h2>{title}</h2><button type="button" className="quiet" onClick={() => ref.current!.close()}>Close</button></div>
      {children}
    </dialog>
  );
}

export function ActionButton({ act, children, className, confirm }: { act: () => Promise<unknown>; children: ReactNode; className?: string; confirm?: string }) {
  const { busy, error, run } = useAction();
  return (
    <span className="action">
      <button type="button" className={className} disabled={busy} onClick={() => { if (!confirm || window.confirm(confirm)) run(act); }}>{children}</button>
      <ErrorNote text={error} />
    </span>
  );
}

/** Approve, or reject with an optional reason. */
export function Decide({ decide }: { decide: (approve: boolean, note: string | null) => Promise<unknown> }) {
  const { busy, error, run } = useAction();
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  return (
    <div className="decide">
      {rejecting ? <>
        <input aria-label="Reason for rejecting" placeholder="Reason (they will see this)" value={note} onChange={(e: any) => setNote(e.target.value)} autoFocus />
        <button type="button" className="danger" disabled={busy} onClick={() => run(() => decide(false, note || null))}>Reject</button>
        <button type="button" className="quiet" onClick={() => setRejecting(false)}>Back</button>
      </> : <>
        <button type="button" className="primary" disabled={busy} onClick={() => run(() => decide(true, null))}>Approve</button>
        <button type="button" disabled={busy} onClick={() => setRejecting(true)}>Reject</button>
      </>}
      <ErrorNote text={error} />
    </div>
  );
}
