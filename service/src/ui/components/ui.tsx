import type { ReactNode } from 'react';

export function Panel({ title, right, children, className = '', bodyClass = 'p-4', id }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; id?: string }) {
  return (
    <section id={id} className={`flex min-w-0 flex-col overflow-hidden rounded-lg border border-ink-200 bg-white shadow-sm ${className}`}>
      <header className="flex items-center justify-between gap-2 bg-lab-700 px-4 py-2 text-white">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {right && <div className="flex items-center gap-2 text-xs">{right}</div>}
      </header>
      <div className={`min-w-0 flex-1 ${bodyClass}`}>{children}</div>
    </section>
  );
}

export function Btn({ children, onClick, kind = 'secondary', disabled, title, className = '', type = 'button', testId }:
  { children: ReactNode; onClick?: () => void; kind?: 'primary' | 'secondary' | 'danger' | 'ghost'; disabled?: boolean; title?: string; className?: string; type?: 'button' | 'submit'; testId?: string }) {
  const k = {
    primary: 'bg-lab-700 text-white hover:bg-lab-800 border-lab-700',
    secondary: 'bg-white text-ink-800 hover:bg-ink-50 border-ink-300',
    danger: 'bg-white text-red-700 hover:bg-red-50 border-red-300',
    ghost: 'bg-transparent text-lab-700 hover:bg-lab-50 border-transparent',
  }[kind];
  return <button type={type} data-testid={testId} title={title} disabled={disabled} onClick={onClick}
    className={`inline-flex items-center justify-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-lab-500 disabled:cursor-not-allowed disabled:opacity-40 ${k} ${className}`}>{children}</button>;
}

export function Field({ label, hint, children, className = '' }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={`grid grid-cols-[7.5rem_1fr] items-center gap-x-3 gap-y-0.5 text-sm ${className}`}>
      <span className="text-ink-600">{label}</span>
      <span className="min-w-0">{children}</span>
      {hint && <span className="col-start-2 text-xs text-ink-500">{hint}</span>}
    </label>
  );
}

export const inputCls = 'w-full rounded-md border border-ink-300 bg-white px-2.5 py-1.5 text-sm tabular-nums text-ink-900 focus:border-lab-500 focus:outline-none focus:ring-1 focus:ring-lab-500 disabled:bg-ink-100 disabled:text-ink-500';

export function NumInput({ value, onChange, step, min, max, disabled, id, suffix, testId }: { value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; disabled?: boolean; id?: string; suffix?: string; testId?: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <input id={id} data-testid={testId} type="number" className={inputCls} value={Number.isFinite(value) ? value : ''} step={step} min={min} max={max} disabled={disabled}
        onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
      {suffix && <span className="shrink-0 text-xs text-ink-500">{suffix}</span>}
    </span>
  );
}

export function Tag({ children, tone = 'gray', testId }: { children: ReactNode; tone?: 'gray' | 'green' | 'blue' | 'orange' | 'red' | 'amber'; testId?: string }) {
  const t = { gray: 'bg-ink-100 text-ink-700 border-ink-200', green: 'bg-lab-50 text-lab-800 border-lab-200', blue: 'bg-blue-50 text-blue-800 border-blue-200',
    orange: 'bg-orange-50 text-orange-800 border-orange-200', red: 'bg-red-50 text-red-800 border-red-200', amber: 'bg-amber-50 text-amber-800 border-amber-200' }[tone];
  return <span data-testid={testId} className={`inline-flex items-center whitespace-nowrap rounded border px-1.5 py-0.5 text-[11px] font-semibold ${t}`}>{children}</span>;
}

export const Synthetic = ({ text = '합성 데이터' }: { text?: string }) => <Tag tone="orange">{text}</Tag>;

export function Issues({ errors = [], warnings = [] }: { errors?: string[]; warnings?: string[] }) {
  if (!errors.length && !warnings.length) return null;
  return (
    <div className="space-y-1 text-xs" role="status">
      {errors.map((m, i) => <p key={'e' + i} className="rounded border border-red-200 bg-red-50 px-2 py-1 text-red-800">오류 · {m}</p>)}
      {warnings.map((m, i) => <p key={'w' + i} className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-amber-900">주의 · {m}</p>)}
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: 'warn' | 'bad' }) {
  return (
    <div className={`min-w-0 rounded-md border px-3 py-2 ${tone === 'bad' ? 'border-red-200 bg-red-50' : tone === 'warn' ? 'border-amber-200 bg-amber-50' : 'border-ink-200 bg-ink-50'}`}>
      <div className="text-xs text-ink-500">{label}</div>
      <div className="text-lg font-semibold tabular-nums text-ink-900">{value}</div>
      {sub && <div className="text-xs text-ink-500">{sub}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-md border border-dashed border-ink-300 bg-ink-50 px-4 py-6 text-center text-sm text-ink-500">{children}</div>;
}
