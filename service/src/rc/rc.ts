// Reservoir Computing 성능 시뮬레이션 (oect-sim 공핍형 엔진 사용).
// 측정한 τ(또는 가상 설계 τ)로 OECT 반응을 시뮬레이션하고 MC와 NARMA10 NRMSE를 계산한다.
// 실측 성능이 아니라 "τ 분포를 넣은 시뮬레이션 성능"이다. 출력 노이즈는 시뮬레이션 판독 노이즈로, τ 측정 노이즈와 별개다.
import { runOect, addNoise, scoreMc, scoreNarma, matchedIdeal, gapStats, REF_SD_BIN, REF_SD_NARMA, cvToSigma, TAU0 } from './engine/engine.js';
import { BIN, NARMA_U, T975 } from './engine/constants.js';
import { Generator } from './engine/rng.js';

export const RC_VERSION = 'oect-sim depletion engine (Landry 2024 식, Vp=+0.6 V) · ridge 판독 · MC 지연 1–20 · NARMA10';

export interface Stat { mean: number; ci: number | null; values: number[] }
export interface RcPoint {
  n: number;
  spanRatio: number; maxGap: number;
  mc: Stat; mcIdeal: Stat; ratio: Stat;             // ratio = 실제 집단 MC / 같은 범위·같은 N 로그 등간격 집단 MC
  narma: Stat; narmaIdeal: Stat;                    // NARMA10 NRMSE (낮을수록 좋음)
}

export const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
export function ci95(a: number[]): number | null {
  if (a.length < 2) return null;
  const m = mean(a), sd = Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1));
  return T975[Math.min(a.length - 2, T975.length - 1)] * sd / Math.sqrt(a.length);
}
const stat = (a: number[]): Stat => ({ mean: mean(a), ci: ci95(a), values: a });

// 한 τ 집단을 노이즈 실현 하나로 평가한다 (실제 집단 + 같은 범위 이상 집단, 같은 노이즈 키).
function evalOnce(tau: Float64Array, noisePct: number, key: number[], withNarma: boolean) {
  const n = tau.length, lvl = noisePct / 100;
  const ideal = matchedIdeal(tau);
  const out: Record<string, number> = {};
  for (const [k, t] of [['real', tau], ['ideal', ideal]] as const) {
    const xb = addNoise(runOect(BIN, t, null, null, 0.2), lvl, REF_SD_BIN, [...key, 1]);
    out[k + 'Mc'] = scoreMc(xb, n).sum;
    if (withNarma) {
      const xn = addNoise(runOect(NARMA_U, t, null, null, 0.4), lvl, REF_SD_NARMA, [...key, 2]);
      out[k + 'Narma'] = scoreNarma(xn, n).nrmse;
    }
  }
  return out;
}

function collect(rows: Record<string, number>[], tauForGap: ArrayLike<number>[]): RcPoint {
  const g = tauForGap.map(t => gapStats(t));
  const pick = (k: string) => rows.map(r => r[k]).filter(v => v !== undefined);
  return {
    n: tauForGap[0].length,
    spanRatio: mean(g.map(x => x.real_span)), maxGap: mean(g.map(x => x.max_gap_ratio)),
    mc: stat(pick('realMc')), mcIdeal: stat(pick('idealMc')), ratio: stat(rows.map(r => r.realMc / r.idealMc)),
    narma: stat(pick('realNarma')), narmaIdeal: stat(pick('idealNarma')),
  };
}

// ── 측정한 어레이 평가: τ는 고정, 판독 노이즈 실현만 시드마다 다르다 ──
export function evaluateMeasured(tauS: number[], noisePct: number, seeds: number, salt: number, onTick?: () => void): RcPoint {
  if (tauS.length < 2) throw new Error('유효 소자가 2개 이상이어야 한다');
  const tau = Float64Array.from(tauS);
  const rows = Array.from({ length: seeds }, (_, s) => { const r = evalOnce(tau, noisePct, [9001, salt, s, tauS.length, Math.round(noisePct * 100)], true); onTick?.(); return r; });
  return collect(rows, [tau]);
}

// ── 가상 설계 ──
// counts·centersS가 있으면 그 구성을 그대로 쓴다 (실제 어레이: 레시피별 소자 수와 측정한 레시피 평균 τ).
// 없으면 레시피 G개를 [loS, hiS]에 로그 등간격으로 두고 소자 N개를 고르게 나눈 가상 구성이다.
export interface Design { N: number; G: number; cv: number; loS: number; hiS: number; counts?: number[]; centersS?: number[] }
export function centers(G: number, loS: number, hiS: number): number[] {
  if (G <= 1) return [Math.sqrt(loS * hiS)];
  return Array.from({ length: G }, (_, k) => Math.exp(Math.log(loS) + (Math.log(hiS) - Math.log(loS)) * k / (G - 1)));
}
export function designTaus(d: Design, seed: number): Float64Array {
  const actual = !!(d.counts && d.centersS && d.counts.length === d.centersS.length);
  const c = actual ? d.centersS! : centers(d.G, d.loS, d.hiS);
  const k = actual ? d.counts! : c.map((_, g) => Math.floor(d.N / d.G) + (g < d.N % d.G ? 1 : 0));
  const out = new Float64Array(k.reduce((s, v) => s + v, 0));
  let p = 0; for (let g = 0; g < c.length; g++) for (let i = 0; i < k[g]; i++) out[p++] = c[g];
  if (d.cv > 0) {
    const s = cvToSigma(d.cv), m = new Generator([7300, seed, out.length, d.G, Math.round(d.cv * 1e4)]).lognormal(-0.5 * s * s, s, out.length);
    for (let i = 0; i < out.length; i++) out[i] *= m[i];
  }
  return out;
}
export function evaluateDesign(d: Design, noisePct: number, seeds: number, withNarma = true, onTick?: () => void): RcPoint {
  const taus: Float64Array[] = [], rows: Record<string, number>[] = [];
  for (let s = 0; s < seeds; s++) {
    const t = designTaus(d, s); taus.push(t);
    rows.push(evalOnce(t, noisePct, [9002, s, d.N, d.G, Math.round(d.cv * 1e4), Math.round(noisePct * 100)], withNarma)); onTick?.();
  }
  return collect(rows, taus);
}

// ── 설계 탐색: 지금 설계에서 소자 간 편차(CV)와 레시피 수(G)를 한 축씩 바꾼다 ──
export interface SweepRequest { base: Design; cvs: number[]; Gs: number[]; noisePct: number; seeds: number; sourceArrayId?: string; sourceRunIndex?: number }
export interface SweepRow { axis: 'cv' | 'G'; value: number; design: Design; point: RcPoint }
export interface SweepResult {
  request: SweepRequest; base: RcPoint; rows: SweepRow[];
  ref: RcPoint;                 // 기준: N개 모두 다른 τ (G = N, CV = 0) 로그 등간격
  g95: number | null;           // G 축에서 MC가 기준 MC의 95%에 처음 도달한 G
  version: string; createdAt: number;
}
export function sweep(req: SweepRequest, onProgress?: (f: number) => void): SweepResult {
  const { base, noisePct, seeds } = req;
  const plan: { axis: SweepRow['axis'] | 'base' | 'ref'; value: number; design: Design }[] = [
    { axis: 'base', value: 0, design: base },
    { axis: 'ref', value: base.N, design: { N: base.N, G: base.N, cv: 0, loS: base.loS, hiS: base.hiS } },
    ...req.cvs.filter(v => v !== base.cv).map(v => ({ axis: 'cv' as const, value: v, design: { ...base, cv: v } })),
    ...req.Gs.filter(v => v !== base.G && v >= 1 && v <= base.N).map(v => ({ axis: 'G' as const, value: v, design: { N: base.N, G: v, cv: base.cv, loS: base.loS, hiS: base.hiS } })),
  ];
  const total = plan.length * seeds; let done = 0;
  const tick = () => onProgress?.(++done / total);
  const res = plan.map(p => ({ ...p, point: evaluateDesign(p.design, noisePct, seeds, true, tick) }));
  const basePt = res.find(r => r.axis === 'base')!.point, ref = res.find(r => r.axis === 'ref')!.point;
  const rows: SweepRow[] = [];
  for (const r of res) {
    if (r.axis === 'cv' || r.axis === 'G') rows.push({ axis: r.axis, value: r.value, design: r.design, point: r.point });
  }
  rows.push({ axis: 'cv', value: base.cv, design: base, point: basePt }, { axis: 'G', value: base.G, design: base, point: basePt });
  rows.sort((a, b) => a.axis.localeCompare(b.axis) || a.value - b.value);
  const gRows = rows.filter(r => r.axis === 'G').sort((a, b) => a.value - b.value);
  const g95 = gRows.find(r => r.point.mc.mean >= 0.95 * ref.mc.mean)?.value ?? null;
  return { request: req, base: basePt, rows, ref, g95, version: RC_VERSION, createdAt: Date.now() };
}

// ── 레시피 추가 시뮬레이션: 측정한 τ에 새 소자(목표 τ × 편차)를 더했을 때 성능이 얼마나 바뀌나 ──
// 시드마다 새 소자의 τ를 새로 뽑고, 추가 전·후를 같은 노이즈 키로 계산해 짝지은 차이를 낸다.
export interface AdditionOption { targetS: number; k: number }      // 새 소자 k개를 목표 τ 근처에
export interface AdditionResult { targetS: number; k: number; base: RcPoint; after: RcPoint; dMc: Stat; dNarma: Stat }
export function evaluateAddition(baseTauS: number[], options: AdditionOption[], cv: number, noisePct: number, seeds: number, salt: number, onTick?: () => void): AdditionResult[] {
  if (baseTauS.length < 2) throw new Error('유효 소자가 2개 이상이어야 한다');
  const base = Float64Array.from(baseTauS), sg = cvToSigma(cv);
  return options.map((o, oi) => {
    const bRows: Record<string, number>[] = [], aRows: Record<string, number>[] = [], aTaus: Float64Array[] = [];
    for (let s = 0; s < seeds; s++) {
      const m = sg > 0 ? new Generator([7400, salt, oi, s, o.k, Math.round(cv * 1e4)]).lognormal(-0.5 * sg * sg, sg, o.k) : new Float64Array(o.k).fill(1);
      const add = Float64Array.from(m, x => o.targetS * x), t = new Float64Array(base.length + o.k); t.set(base); t.set(add, base.length);
      const key = [9004, salt, s, Math.round(noisePct * 100)];
      bRows.push(evalOnce(base, noisePct, key, true)); aRows.push(evalOnce(t, noisePct, key, true)); aTaus.push(t); onTick?.();
    }
    const b = collect(bRows, [base]), a = collect(aRows, aTaus);
    return { targetS: o.targetS, k: o.k, base: b, after: a, dMc: stat(aRows.map((r, i) => r.realMc - bRows[i].realMc)), dNarma: stat(aRows.map((r, i) => r.realNarma - bRows[i].realNarma)) };
  });
}

// 두 평균의 차이가 대략적인 95% 구간에서 0을 넘는지 (서로 다른 시드 집합이라 독립으로 근사)
export function diffInterval(a: Stat, b: Stat): { diff: number; half: number | null } {
  const half = a.ci != null && b.ci != null ? Math.sqrt(a.ci ** 2 + b.ci ** 2) : null;
  return { diff: a.mean - b.mean, half };
}

export { TAU0 };
