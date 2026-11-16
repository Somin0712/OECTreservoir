// ④ 새 레시피 계획의 그림들: 순서 그림, τ 지도(빈 구간 고르기), 공정 조건–τ 그래프(짐작).
// 글을 읽지 않아도 "어디가 비었고, 어떤 조건으로 채우려는지"가 보이게 한다. 모두 인라인 SVG.
import { niceLogTicks } from '../charts/charts';

const L = Math.log10;
const ms = (s: number) => { const v = s * 1e3; return `${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toPrecision(2)} ms`; };
const tickMs = (v: number) => String(+v.toPrecision(3));

// ── 1. 순서 그림 ──
export function StepStrip({ active = 1 }: { active?: number }) {
  const steps = [['빈 τ 구간 고르기', '소자가 없는 곳'], ['공정 조건 정하기', '이미 잰 레시피의 경향으로 짐작'], ['만들어서 τ 재기', '② τ 측정 · 새 기판만']];
  return (
    <ol className="flex flex-wrap items-stretch gap-1.5 text-sm" data-testid="batch-steps" aria-label="새 레시피 순서">
      {steps.map(([t, d], i) => (
        <li key={i} className="flex items-center gap-1.5">
          <div className={`rounded-lg border px-3 py-1.5 ${i + 1 === active ? 'border-lab-500 bg-lab-50' : 'border-ink-200 bg-white'}`}>
            <div className="flex items-center gap-1.5 font-semibold"><span className="grid h-5 w-5 place-items-center rounded-full bg-lab-700 text-[11px] text-white">{i + 1}</span>{t}</div>
            <div className="pl-[26px] text-[11px] text-ink-500">{d}</div>
          </div>
          {i < steps.length - 1 && <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 text-ink-400" aria-hidden><path d="M3 8h9M9 4l4 4-4 4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
        </li>))}
    </ol>);
}

// ── 2. τ 지도 ──
export interface MapDot { id: string; tauS: number; color: string; recipeId: string }
export interface MapOpt { loS: number; hiS: number; ext?: 'lo' | 'hi'; ratio: number; targetS: number; minor?: boolean }
export function TauMap({ dots, recipes, opts, sel, onPick, newTauS, newLabel }:
  { dots: MapDot[]; recipes: { id: string; label: string; color: string }[]; opts: MapOpt[]; sel: number; onPick: (i: number) => void; newTauS: number | null; newLabel: string }) {
  if (dots.length < 2) return null;
  const W = 1000, H = 168, x0 = 18, x1 = W - 18, yAxis = 128;
  const all = [...dots.map(d => d.tauS), ...opts.map(o => o.targetS), ...(newTauS ? [newTauS] : [])];
  const lo = Math.min(...all) / 1.35, hi = Math.max(...all) * 1.35;
  const X = (t: number) => x0 + (x1 - x0) * (L(t) - L(lo)) / (L(hi) - L(lo));
  const ticks = niceLogTicks(lo * 1e3, hi * 1e3);
  const jit = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return ((h >>> 0) % 1000) / 1000 - 0.5; };
  const med = (rid: string) => { const t = dots.filter(d => d.recipeId === rid).map(d => d.tauS).sort((a, b) => a - b); return t.length ? t[t.length >> 1] : null; };
  const shown = opts.map((o, i) => ({ o, i })).filter(({ o, i }) => !o.minor || i === sel);
  return (
    <figure className="rounded-lg border border-ink-200 bg-white p-2" data-testid="tau-map">
      <figcaption className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-ink-600">
        <b className="text-ink-800">지금 소자들의 τ</b>
        {recipes.map(r => <span key={r.id} className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-full" style={{ background: r.color }} />{r.label}</span>)}
        <span className="flex items-center gap-1"><span className="h-2.5 w-4 rounded-sm border border-dashed border-orange-500 bg-orange-100" />빈 구간 (누르면 선택)</span>
        <span className="flex items-center gap-1"><svg viewBox="0 0 12 12" className="h-3 w-3"><path d="M6 1l5 5-5 5-5-5z" fill="#fff" stroke="#16a34a" strokeWidth="1.8" /></svg>새 레시피 (짐작)</span>
      </figcaption>
      <div className="overflow-x-auto"><svg viewBox={`0 0 ${W} ${H}`} className="mt-1 h-auto w-full min-w-[640px]" role="img" aria-label="소자 τ 분포와 빈 구간">
        {ticks.map(v => <g key={v}><line x1={X(v / 1e3)} x2={X(v / 1e3)} y1={22} y2={yAxis} stroke="#eef1f1" /><text x={X(v / 1e3)} y={yAxis + 16} fontSize="11" textAnchor="middle" fill="#5d686b">{tickMs(v)}</text></g>)}
        <text x={x1} y={H - 4} fontSize="11" textAnchor="end" fill="#5d686b">τ (ms, 로그 축)</text>
        {shown.map(({ o, i }) => {
          const on = i === sel, a = o.ext === 'lo' ? x0 : X(o.loS), b = o.ext === 'hi' ? x1 : X(o.hiS);
          const blue = !!o.ext, stroke = blue ? '#2563eb' : '#ea580c', fill = blue ? (on ? 'rgba(37,99,235,0.18)' : 'rgba(37,99,235,0.06)') : (on ? 'rgba(234,88,12,0.22)' : 'rgba(234,88,12,0.08)');
          const label = o.ext === 'lo' ? '더 빠른 쪽' : o.ext === 'hi' ? '더 느린 쪽' : `빈 곳 ${o.ratio.toFixed(2)}배`;
          return <g key={i} className="cursor-pointer" onClick={() => onPick(i)} data-testid={`map-opt-${i}`}>
            <rect x={a} y={30} width={Math.max(4, b - a)} height={yAxis - 34} rx={4} fill={fill} stroke={stroke} strokeWidth={on ? 2 : 1} strokeDasharray={on ? undefined : '4 3'} />
            <text x={(a + b) / 2} y={45} fontSize="12" fontWeight={on ? 700 : 500} textAnchor="middle" fill={stroke}>{on ? `${label} · 선택` : label}</text>
          </g>;
        })}
        <line x1={x0} x2={x1} y1={yAxis} y2={yAxis} stroke="#b7bfc1" />
        {dots.map(d => <circle key={d.id} cx={X(d.tauS)} cy={92 + jit(d.id) * 22} r={4.2} fill={d.color} stroke="#fff" strokeWidth={0.8}><title>{d.id} · τ {ms(d.tauS)}</title></circle>)}
        {recipes.map(r => { const m = med(r.id); return m ? <text key={r.id} x={X(m)} y={yAxis - 4} fontSize="10" textAnchor="middle" fill={r.color} fontWeight={600}>{r.id}</text> : null; })}
        {newTauS && <g data-testid="map-new">
          <path d={`M${X(newTauS)} ${80} l9 9 -9 9 -9 -9z`} fill="#fff" stroke="#16a34a" strokeWidth={2.2} />
          <text x={Math.min(x1 - 4, Math.max(x0 + 4, X(newTauS)))} y={70} fontSize="12" fontWeight={700} textAnchor={X(newTauS) > x1 - 120 ? 'end' : X(newTauS) < x0 + 120 ? 'start' : 'middle'} fill="#15803d">{newLabel}</text>
        </g>}
      </svg></div>
    </figure>);
}

// ── 3. 공정 조건 – τ 그래프 ──
export interface TrendPt { recipeId: string; value: number; tauS: number; color: string }
export function TrendChart({ pts, axisLabel, unit, value, guessS, extrap, band }:
  { pts: TrendPt[]; axisLabel: string; unit: string; value: number | null; guessS: number | null; extrap: boolean; band: { loS: number; hiS: number } | null }) {
  if (pts.length < 2) return null;
  const W = 380, H = 220, ml = 48, mr = 14, mt = 14, mb = 40;
  const vs = [...pts.map(p => p.value), ...(value != null ? [value] : [])];
  const ts = [...pts.map(p => p.tauS), ...(guessS ? [guessS] : []), ...(band ? [band.loS, band.hiS] : [])];
  const vpad = (Math.max(...vs) - Math.min(...vs)) * 0.12 || 1;
  const vlo = Math.min(...vs) - vpad, vhi = Math.max(...vs) + vpad, tlo = Math.min(...ts) / 1.25, thi = Math.max(...ts) * 1.25;
  const X = (v: number) => ml + (W - ml - mr) * (v - vlo) / (vhi - vlo), Y = (t: number) => H - mb - (H - mt - mb) * (L(t) - L(tlo)) / (L(thi) - L(tlo));
  const yt = niceLogTicks(tlo * 1e3, thi * 1e3).slice(0, 6);
  const sorted = [...pts].sort((a, b) => a.value - b.value);
  const ext = value != null && guessS ? (value < sorted[0].value ? sorted[0] : value > sorted[sorted.length - 1].value ? sorted[sorted.length - 1] : null) : null;
  const vt = (() => { const span = vhi - vlo, step = span > 200 ? 50 : span > 80 ? 20 : span > 30 ? 10 : span > 8 ? 2 : span > 3 ? 1 : 0.5; const out: number[] = []; for (let v = Math.ceil(vlo / step) * step; v <= vhi; v += step) out.push(+v.toFixed(3)); return out; })();
  return (
    <figure className="rounded-lg border border-ink-200 bg-white p-2" data-testid="trend-chart">
      <figcaption className="px-1 text-xs text-ink-600"><b className="text-ink-800">{axisLabel}에 따른 τ</b> · 점 = 이미 잰 레시피(τ 중앙값), 선 = 이은 경향, <span className="font-semibold text-green-700">◇ = 이 조건의 짐작 τ</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-1 h-auto w-full" role="img" aria-label="공정 변수와 τ의 관계">
        {band && <g><rect x={ml} y={Y(band.hiS)} width={W - ml - mr} height={Math.max(2, Y(band.loS) - Y(band.hiS))} fill="rgba(234,88,12,0.10)" />
          <text x={W - mr - 4} y={Y(band.hiS) + 12} fontSize="10" textAnchor="end" fill="#c2410c">채울 τ 구간</text></g>}
        {yt.map(v => <g key={v}><line x1={ml} x2={W - mr} y1={Y(v / 1e3)} y2={Y(v / 1e3)} stroke="#eef1f1" /><text x={ml - 6} y={Y(v / 1e3) + 3.5} fontSize="10" textAnchor="end" fill="#5d686b">{tickMs(v)}</text></g>)}
        {vt.map(v => <text key={v} x={X(v)} y={H - mb + 15} fontSize="10" textAnchor="middle" fill="#5d686b">{v}</text>)}
        <line x1={ml} x2={W - mr} y1={H - mb} y2={H - mb} stroke="#b7bfc1" /><line x1={ml} x2={ml} y1={mt} y2={H - mb} stroke="#b7bfc1" />
        <text x={(ml + W - mr) / 2} y={H - 6} fontSize="11" textAnchor="middle" fill="#3f484a">{axisLabel}{unit ? ` (${unit})` : ''}</text>
        <text x={12} y={(mt + H - mb) / 2} fontSize="11" textAnchor="middle" fill="#3f484a" transform={`rotate(-90 12 ${(mt + H - mb) / 2})`}>τ (ms)</text>
        <polyline points={sorted.map(p => `${X(p.value)},${Y(p.tauS)}`).join(' ')} fill="none" stroke="#5d686b" strokeWidth={1.6} />
        {ext && guessS && value != null && <line x1={X(ext.value)} y1={Y(ext.tauS)} x2={X(value)} y2={Y(guessS)} stroke="#5d686b" strokeWidth={1.4} strokeDasharray="4 3" />}
        {sorted.map(p => <g key={p.recipeId}><circle cx={X(p.value)} cy={Y(p.tauS)} r={5} fill={p.color} stroke="#fff" /><text x={X(p.value)} y={Y(p.tauS) - 9} fontSize="10" textAnchor="middle" fill={p.color} fontWeight={600}>{p.recipeId}</text></g>)}
        {value != null && guessS && <g data-testid="trend-guess">
          <line x1={X(value)} x2={X(value)} y1={Y(guessS)} y2={H - mb} stroke="#16a34a" strokeDasharray="3 3" />
          <line x1={ml} x2={X(value)} y1={Y(guessS)} y2={Y(guessS)} stroke="#16a34a" strokeDasharray="3 3" />
          <path d={`M${X(value)} ${Y(guessS) - 8} l8 8 -8 8 -8 -8z`} fill="#fff" stroke="#16a34a" strokeWidth={2.2} />
          <text x={X(value) + (X(value) > W * 0.65 ? -12 : 12)} y={Y(guessS) - 10} fontSize="11" fontWeight={700} textAnchor={X(value) > W * 0.65 ? 'end' : 'start'} fill="#15803d">{value}{unit} → τ ≈ {ms(guessS)}{extrap ? ' (범위 밖)' : ''}</text>
        </g>}
      </svg>
    </figure>);
}
