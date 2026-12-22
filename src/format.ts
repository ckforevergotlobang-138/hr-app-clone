const sgd = new Intl.NumberFormat('en-SG', { style: 'currency', currency: 'SGD', currencyDisplay: 'narrowSymbol' });
export const money = (n: number | null | undefined) => sgd.format(Number(n ?? 0));
export const sum = (list: (number | null | undefined)[]) => Math.round(list.reduce<number>((a, b) => a + Number(b ?? 0), 0) * 100) / 100;

/** Dates travel as YYYY-MM-DD and are read as UTC, so no time zone can shift them. */
const at = (d: string) => new Date(d.slice(0, 10) + 'T00:00:00Z');
const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-SG', { timeZone: 'UTC', ...o });
const full = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const short = fmt({ day: 'numeric', month: 'short' });
const monthYear = fmt({ month: 'long', year: 'numeric' });
const weekday = fmt({ weekday: 'short' });
export const date = (d: string | null | undefined) => (d ? full.format(at(d)) : 'Not set');
export const month = (d: string) => monthYear.format(at(d));
export const dayName = (d: string) => weekday.format(at(d));
export const range = (a: string, b: string) => (a === b ? date(a) : `${a.slice(0, 4) === b.slice(0, 4) ? short.format(at(a)) : date(a)} to ${date(b)}`);
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Singapore' }).format(new Date());
export const addDays = (d: string, n: number) => new Date(at(d).getTime() + n * 864e5).toISOString().slice(0, 10);
export const monthEnd = (d: string) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).toISOString().slice(0, 10);
export const nextMonth = (d: string) => addDays(monthEnd(d), 1);
export const plural = (n: number, word: string) => `${Number(n)} ${word}${Number(n) === 1 ? '' : 's'}`;

export const LABELS: Record<string, string> = {
  full_time: 'Full-time', part_time: 'Part-time', contract: 'Contract', intern: 'Intern',
  citizen: 'Singapore citizen', pr: 'Permanent resident', foreigner: 'Foreigner',
  monthly: 'month', daily: 'day', hourly: 'hour',
  none: 'None', cdac: 'CDAC', ecf: 'ECF', mbmf: 'MBMF', sinda: 'SINDA',
  owner: 'Owner', admin: 'Admin', employee: 'Employee',
};

export function downloadCsv(name: string, rows: (string | number | null)[][]) {
  const cell = (v: string | number | null) => {
    let s = String(v ?? '');
    // Stops a name like "=cmd()" from running as a formula in Excel.
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const blob = new Blob(['\ufeff' + rows.map(r => r.map(cell).join(',')).join('\r\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
