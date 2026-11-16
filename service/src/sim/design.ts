// 계산용 시뮬레이터의 설계안. 측정 없이 "이런 소자 집단이면 성능이 어떨까"를 계산한다.
// 여기서 τ는 가정값(설계값)이다. 측정 장비 쪽에서는 τ를 입력하지 않고 측정으로만 얻는다.
import type { Experiment, Run } from '../domain/types';
import type { Design } from '../rc/rc';
import { buildArray, uid } from '../domain/model';
import { summarize } from '../core/analysis';
import type { MeasurementJob } from '../domain/types';
import type { SimChange } from '../assistant/rules';

export interface SimRow { id: string; label: string; tauS: number; n: number }
export interface MeasuredSource { expId: string; expName: string; runIndex: number; arrayId: string; arrayName: string; tauS: number[] }
export interface SimDesign {
  id: string; name: string;
  rows: SimRow[];          // 레시피(기판)마다 τ 가정값과 소자 수
  cv: number;              // 소자 간 편차 (레시피 안 CV)
  source: MeasuredSource | null;   // 측정 결과에서 불러왔으면 그 출처 (편집하면 edited = true)
  edited: boolean;
  updatedAt: number;
}

const ms = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;
let rowSeq = 0;
export const rowId = () => `r${Date.now().toString(36)}${(rowSeq++).toString(36)}`;

export function logRows(G: number, loS: number, hiS: number, N: number): SimRow[] {
  const t = G === 1 ? [Math.sqrt(loS * hiS)] : Array.from({ length: G }, (_, k) => Math.exp(Math.log(loS) + (Math.log(hiS) - Math.log(loS)) * k / (G - 1)));
  return t.map((tauS, g) => ({ id: rowId(), label: `레시피 ${g + 1}`, tauS: +tauS.toPrecision(4), n: Math.floor(N / G) + (g < N % G ? 1 : 0) }));
}

export function defaultDesign(): SimDesign {
  return { id: uid('sim'), name: '새 설계안', rows: logRows(3, 0.00765, 0.0765, 30), cv: 0.1, source: null, edited: false, updatedAt: Date.now() };
}

export function validateDesign(d: SimDesign): string[] {
  const out: string[] = [];
  if (!d.rows.length) out.push('레시피를 하나 이상 넣는다.');
  for (const r of d.rows) {
    if (!(r.tauS > 0) || !isFinite(r.tauS)) out.push(`${r.label}: τ는 0보다 커야 한다.`);
    if (!Number.isInteger(r.n) || r.n < 1) out.push(`${r.label}: 소자 수는 1 이상의 정수여야 한다.`);
  }
  const N = d.rows.reduce((s, r) => s + (r.n || 0), 0);
  if (N < 2) out.push('소자가 2개 이상이어야 계산할 수 있다.');
  if (N > 200) out.push('소자 수는 200개 이하로 한다 (계산 시간).');
  if (!(d.cv >= 0) || d.cv > 1) out.push('소자 간 편차는 0–100%로 한다.');
  return out;
}

// 계산 엔진 입력 (레시피를 τ 순으로)
export function toEngine(d: SimDesign): Design {
  const rows = [...d.rows].sort((a, b) => a.tauS - b.tauS);
  return { N: rows.reduce((s, r) => s + r.n, 0), G: rows.length, cv: d.cv, loS: rows[0].tauS, hiS: rows[rows.length - 1].tauS, counts: rows.map(r => r.n), centersS: rows.map(r => r.tauS) };
}

// 측정 결과 → 설계안: 레시피별 유효 소자 수와 측정 평균 τ, 측정한 소자 간 편차
export function fromMeasured(exp: Experiment, run: Run, jobs: MeasurementJob[], arrayId: string): SimDesign {
  const s = summarize(run, jobs, arrayId);
  const arr = run.snapshot.arrays.find(a => a.id === arrayId)!;
  const rows = s.recipes.filter(r => r.n > 0 && r.meanS != null).sort((a, b) => a.meanS! - b.meanS!)
    .map(r => ({ id: rowId(), label: `${r.recipeId} ${run.snapshot.recipes.find(x => x.id === r.recipeId)?.name ?? ''}`.trim(), tauS: +r.meanS!.toPrecision(4), n: r.n }));
  return { id: uid('sim'), name: `${exp.name} · ${arr.name} (측정 #${run.index})`, rows, cv: +(s.betweenDeviceCv ?? 0.1).toFixed(3),
    source: { expId: exp.id, expName: exp.name, runIndex: run.index, arrayId, arrayName: arr.name, tauS: s.devices.filter(d => d.state === 'valid').map(d => d.tauS!) },
    edited: false, updatedAt: Date.now() };
}

// 추천·AI 제안을 설계안에 적용 (소자 수 합계는 유지)
export function applyChange(d: SimDesign, c: SimChange): SimDesign {
  const N = d.rows.reduce((s, r) => s + r.n, 0);
  const rows = [...d.rows].sort((a, b) => a.tauS - b.tauS);
  let next: SimRow[] = rows, cv = d.cv;
  if (c.kind === 'cv') cv = c.cv;
  else if (c.kind === 'setG') next = logRows(c.G, rows[0].tauS, rows[rows.length - 1].tauS, N);
  else {
    const k = Math.max(1, Math.round(N / (rows.length + 1))), left = N - k;
    const raw = rows.map(r => r.n * left / N), base = raw.map(Math.floor);
    let rest = left - base.reduce((s, v) => s + v, 0);
    raw.map((v, i) => [v - base[i], i] as const).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { base[i]++; rest--; } });
    next = [...rows.map((r, i) => ({ ...r, n: base[i] })).filter(r => r.n > 0), { id: rowId(), label: `추가 (τ ≈ ${ms(c.tauS)})`, tauS: +c.tauS.toPrecision(4), n: k }].sort((a, b) => a.tauS - b.tauS);
  }
  return { ...d, rows: next, cv, edited: true, updatedAt: Date.now() };
}

export function describeSimChange(c: SimChange): string {
  return c.kind === 'cv' ? `소자 간 편차 ${(c.cv * 100).toFixed(0)}%` : c.kind === 'setG' ? `레시피 ${c.G}종 (같은 τ 범위 로그 등간격)` : `τ ≈ ${ms(c.tauS)} 레시피 추가`;
}
export function validateSimChange(c: unknown): c is SimChange {
  const x = c as SimChange; if (!x || typeof x !== 'object') return false;
  if (x.kind === 'cv') return typeof x.cv === 'number' && x.cv >= 0 && x.cv <= 1;
  if (x.kind === 'setG') return Number.isInteger(x.G) && x.G >= 1 && x.G <= 200;
  if (x.kind === 'addRecipe') return typeof x.tauS === 'number' && x.tauS > 0 && x.tauS < 10;
  return false;
}

// 설계안 → 측정 장비의 새 실험 (레시피마다 기판 하나). 레시피의 τ는 "이 τ가 나오는 공정 조건을 찾아야 한다"는 뜻으로만 적는다.
export function designToExperiment(d: SimDesign): Experiment {
  const rows = [...d.rows].sort((a, b) => a.tauS - b.tauS), now = Date.now();
  const recipes = rows.map((r, i) => ({ id: `R${i + 1}`, name: `레시피 ${i + 1} (τ ≈ ${ms(r.tauS)})`,
    processNote: `시뮬레이터 설계안 "${d.name}"의 ${r.label}. 측정에서 τ ≈ ${ms(r.tauS)}가 나오는 공정 조건을 적는다. (데모에서는 모의 장비가 이 값으로 소자를 흉내 낸다)`, demoTauS: r.tauS, demoCv: d.cv }));
  return { id: uid('exp'), name: `측정: ${d.name}`.slice(0, 80), createdAt: now, updatedAt: now, seed: 42,
    description: `계산용 시뮬레이터의 설계안 "${d.name}"으로 만든 측정 실험이다 (레시피 ${rows.length}종, 소자 ${rows.reduce((s, r) => s + r.n, 0)}개, 소자 간 편차 가정 ${(d.cv * 100).toFixed(0)}%). 기판별 소자 수는 실제 제작 계획에 맞게 고친다.`,
    recipes, arrays: [{ id: 'A', name: '어레이 A', batch: '', fabDate: '', memo: `설계안 "${d.name}"`, ...buildArray('A', rows.map((r, i) => ({ recipeId: `R${i + 1}`, n: r.n }))) }] };
}
