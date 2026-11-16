// 완화 구간 적합: y(t) = baseline + amplitude · exp(−(t − t0)/τ)
// τ를 하나 정하면 baseline과 amplitude는 선형 최소제곱으로 바로 풀린다.
// 그래서 τ 하나만 로그 격자로 훑은 뒤 황금분할로 다듬는다(가변 투영). 초기값에 덜 민감하다.
import type { FitResult } from '../domain/types';
import { FIT_VERSION } from './version';

export const FIT_RULES = {
  minWindowOverTau: 3,       // 관측 구간 < 3τ → 실패 (관측 시간이 너무 짧음)
  warnWindowOverTau: 5,      // 3τ ≤ 관측 구간 < 5τ → 경고
  minTauOverDt: 3,           // τ < 3·기록 간격 → 실패 (기록 간격이 너무 큼)
  minSnr: 5,                 // 진폭 / 잔차 표준편차 < 5 → 실패
  minR2: 0.9,                // 감쇠 구간 R² < 0.9 → 실패
  qualityWindowOverTau: 5,   // R²를 계산하는 구간 = t0 ~ t0 + 5τ
  minPoints: 8,
};

function linSolve(t: Float64Array, y: Float64Array, tau: number) {
  // y ≈ b + a·e,  e = exp(−t/τ)
  let n = t.length, se = 0, see = 0, sy = 0, sey = 0;
  for (let i = 0; i < n; i++) { const e = Math.exp(-t[i] / tau); se += e; see += e * e; sy += y[i]; sey += e * y[i]; }
  const det = n * see - se * se;
  if (!(Math.abs(det) > 1e-300)) return null;
  const a = (n * sey - se * sy) / det, b = (sy - a * se) / n;
  let sse = 0; for (let i = 0; i < n; i++) { const r = y[i] - b - a * Math.exp(-t[i] / tau); sse += r * r; }
  return { a, b, sse };
}

export function fitRelaxation(y: ArrayLike<number>, dtS: number, t0S: number): FitResult {
  const i0 = Math.ceil(t0S / dtS - 1e-9);
  const n = y.length - i0;
  const base: FitResult = { valid: false, warning: null, failReason: null, estimatedTauS: null, baseline: null, amplitude: null,
    t0S, windowStartS: i0 * dtS, windowEndS: (y.length - 1) * dtS, r2: null, rmse: null, snr: null, method: FIT_VERSION };
  if (n < FIT_RULES.minPoints) return { ...base, failReason: '완화 구간 데이터가 너무 적음' };
  const t = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) { t[i] = (i0 + i) * dtS - t0S; v[i] = y[i0 + i]; }
  const T = t[n - 1];
  const lo = Math.log(dtS / 2), hi = Math.log(T * 20), G = 90;
  let best = -1, bestSse = Infinity; const grid: number[] = [];
  for (let k = 0; k < G; k++) {
    const lt = lo + (hi - lo) * k / (G - 1); grid.push(lt);
    const s = linSolve(t, v, Math.exp(lt)); if (s && s.sse < bestSse) { bestSse = s.sse; best = k; }
  }
  if (best < 0) return { ...base, failReason: '적합 계산 실패 (수치 오류)' };
  if (best === 0 || best === G - 1) return { ...base, failReason: 'τ가 탐색 범위 경계에 걸림 (지수 완화가 보이지 않음)' };
  // 황금분할로 [grid[best−1], grid[best+1]] 안을 다듬기
  let a = grid[best - 1], b = grid[best + 1];
  const gr = (Math.sqrt(5) - 1) / 2;
  const f = (lt: number) => linSolve(t, v, Math.exp(lt))?.sse ?? Infinity;
  let c = b - gr * (b - a), d = a + gr * (b - a), fc = f(c), fd = f(d);
  for (let it = 0; it < 80; it++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - gr * (b - a); fc = f(c); }
    else { a = c; c = d; fc = fd; d = a + gr * (b - a); fd = f(d); }
  }
  const tau = Math.exp((a + b) / 2);
  const s = linSolve(t, v, tau)!;
  // 품질 지표(R², RMSE)는 정보가 있는 감쇠 구간 [t0, t0 + 5τ]에서 계산한다.
  // 전체 완화 구간으로 계산하면 τ가 짧은 소자는 평평한 꼬리(잡음)가 대부분이라 좋은 적합도 R²가 낮게 나온다.
  const nq = Math.max(FIT_RULES.minPoints, Math.min(n, Math.ceil(FIT_RULES.qualityWindowOverTau * tau / dtS) + 1));
  let mean = 0; for (let i = 0; i < nq; i++) mean += v[i]; mean /= nq;
  let sst = 0, sseQ = 0;
  for (let i = 0; i < nq; i++) { sst += (v[i] - mean) ** 2; sseQ += (v[i] - s.b - s.a * Math.exp(-t[i] / tau)) ** 2; }
  const r2 = sst > 0 ? 1 - sseQ / sst : null;
  const rmse = Math.sqrt(s.sse / n);                 // 잔차 표준편차는 전체 완화 구간에서 (잡음 추정)
  const snr = rmse > 0 ? Math.abs(s.a) / rmse : Infinity;
  const out: FitResult = { ...base, estimatedTauS: tau, baseline: s.b, amplitude: s.a, r2, rmse, snr };
  // 실패 판정 (실패값을 정상 τ로 바꾸지 않고 사유와 함께 남긴다)
  if (s.a <= 0) return { ...out, failReason: '완화 진폭이 0 이하 (감쇠가 보이지 않음)' };
  if (snr < FIT_RULES.minSnr) return { ...out, failReason: `신호 대 잡음비 부족 (SNR ${snr.toFixed(1)} < ${FIT_RULES.minSnr})` };
  if (r2 === null || r2 < FIT_RULES.minR2) return { ...out, failReason: `적합 품질 낮음 (R² ${r2?.toFixed(3)} < ${FIT_RULES.minR2})` };
  if (T < FIT_RULES.minWindowOverTau * tau) return { ...out, failReason: `관측 시간이 너무 짧음 (완화 구간 ${(T * 1e3).toFixed(0)} ms < 3τ)` };
  if (tau < FIT_RULES.minTauOverDt * dtS) return { ...out, failReason: `기록 간격에 비해 τ가 너무 짧음 (τ < 3 × ${(dtS * 1e3).toFixed(2)} ms)` };
  const warning = T < FIT_RULES.warnWindowOverTau * tau ? `완화 구간이 5τ보다 짧음 (${(T / tau).toFixed(1)}τ)` : null;
  return { ...out, valid: true, warning };
}

// 화면용: 적합 곡선 값
export function fitCurve(f: FitResult, tS: number): number | null {
  if (f.estimatedTauS == null || f.baseline == null || f.amplitude == null || tS < f.t0S) return null;
  return f.baseline + f.amplitude * Math.exp(-(tS - f.t0S) / f.estimatedTauS);
}
