// 분포·공백 분석. 모든 값은 해당 run의 유효 적합 결과(estimated_tau)에서만 계산한다.
// 소자별 대표 τ = 유효 반복값의 중앙값. 반복 측정값을 별도 소자로 취급하지 않는다.
import type { ArraySummary, DeviceSummary, GapResult, MeasurementJob, RecipeStats, Run } from '../domain/types';

export const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sampleSd = (xs: number[]) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1)); };

// 최대 공백: 대표 τ를 오름차순으로 정렬해 인접 비율 tau[i+1]/tau[i]의 최댓값.
// 동률이면 τ가 작은 쪽(먼저 나오는 구간)을 택한다. τ가 같은 소자는 소자 ID 순으로 정렬한다.
export function maxGap(points: { deviceId: string; tauS: number }[]): GapResult {
  if (points.length < 2) return { computable: false, reason: `유효 소자 ${points.length}개 (2개 이상 필요)`, ratio: null, lo: null, hi: null, rangeRatio: null };
  const s = [...points].sort((a, b) => a.tauS - b.tauS || (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0));
  let k = 0, r = -Infinity;
  for (let i = 0; i < s.length - 1; i++) { const q = s[i + 1].tauS / s[i].tauS; if (q > r) { r = q; k = i; } }
  return { computable: true, reason: null, ratio: r, lo: s[k], hi: s[k + 1], rangeRatio: s[s.length - 1].tauS / s[0].tauS };
}

export function summarize(run: Run, jobs: MeasurementJob[], arrayId: string): ArraySummary {
  const arr = run.snapshot.arrays.find(a => a.id === arrayId)!;
  const mine = jobs.filter(j => j.arrayId === arrayId);
  const byDev = new Map<string, MeasurementJob[]>();
  for (const j of mine) { if (!byDev.has(j.deviceId)) byDev.set(j.deviceId, []); byDev.get(j.deviceId)!.push(j); }
  const devices: DeviceSummary[] = arr.devices.map(d => {
    const js = byDev.get(d.id) ?? [];
    const valid = js.filter(j => j.status === 'done' && j.fit?.valid).map(j => j.fit!.estimatedTauS!);
    const nFitFailed = js.filter(j => j.status === 'done' && !j.fit?.valid).length;
    const nMeasureFailed = js.filter(j => j.status === 'failed').length;
    const state: DeviceSummary['state'] = !d.included ? 'excluded' : valid.length ? 'valid' : nFitFailed ? 'fit_failed' : nMeasureFailed ? 'measure_failed' : 'unmeasured';
    const tau = median(valid);
    return { arrayId, deviceId: d.id, recipeId: d.recipeId, included: d.included, state, repeatTausS: valid,
      nRepeats: js.length, nValid: valid.length, nFitFailed, nMeasureFailed, tauS: tau,
      repeatCv: valid.length >= 2 ? sampleSd(valid) / mean(valid) : null };
  });
  const ok = devices.filter(d => d.state === 'valid');
  const recipeIds = [...new Set(arr.devices.map(d => d.recipeId))];
  const recipes: RecipeStats[] = recipeIds.map(rid => {
    const xs = ok.filter(d => d.recipeId === rid).map(d => d.tauS!);
    const m = xs.length ? mean(xs) : null, sd = xs.length >= 2 ? sampleSd(xs) : null;
    return { recipeId: rid, n: xs.length, meanS: m, sdS: sd, cv: m && sd != null ? sd / m : null,
      minS: xs.length ? Math.min(...xs) : null, maxS: xs.length ? Math.max(...xs) : null };
  });
  const cvs = recipes.map(r => r.cv).filter((x): x is number => x != null);
  const rcv = devices.map(d => d.repeatCv).filter((x): x is number => x != null);
  const unfinished = mine.some(j => j.status === 'pending' || j.status === 'running' || j.status === 'aborted');
  return {
    runId: run.id, arrayId, partial: unfinished || run.status !== 'completed',
    counts: { devices: arr.devices.length, included: devices.filter(d => d.included).length, valid: ok.length,
      fitFailed: devices.filter(d => d.state === 'fit_failed').length, measureFailed: devices.filter(d => d.state === 'measure_failed').length,
      unmeasured: devices.filter(d => d.state === 'unmeasured').length },
    recipes, gap: maxGap(ok.map(d => ({ deviceId: d.deviceId, tauS: d.tauS! }))), devices,
    betweenDeviceCv: cvs.length ? mean(cvs) : null, repeatCvMedian: median(rcv),
  };
}
