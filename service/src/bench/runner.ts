// 성능 측정 측정 실행기: 소자마다 같은 입력 수열을 차례로 넣는다. 소자 하나에 실제 수열 길이만큼 시간이 걸린다.
import { create } from 'zustand';
import type { Run } from '../domain/types';
import { useApp, persist } from '../store/app';
import * as DB from '../store/db';
import { summarize } from '../core/analysis';
import { trueTauS } from '../core/generate';
import { isLoopActive } from '../run/controller';
import { outputs, score, column, DEVICE_SECONDS, type BenchResult, type BenchOutputs, type BenchScore } from './bench';
import { PYTHON, py, toF64 } from '../backend/python';

export type BenchStatus = 'idle' | 'running' | 'paused' | 'done' | 'aborted';
interface BenchState {
  status: BenchStatus; expId: string | null; arrayId: string | null; runIndex: number | null; deviceIds: string[];
  idx: number; elapsedS: number; live: Float64Array | null;
  results: Record<string, BenchResult[]>;            // 실험 ID → 끝난 성능 측정 (최근 것이 뒤)
  set: (p: Partial<BenchState>) => void;
}
export const useBench = create<BenchState>(set => ({ status: 'idle', expId: null, arrayId: null, runIndex: null, deviceIds: [], idx: 0, elapsedS: 0, live: null, results: {}, set: p => set(p) }));

export async function loadBenchStore() { useBench.getState().set({ results: (await DB.getMeta<Record<string, BenchResult[]>>('benchByExp')) ?? {} }); }

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
let token = 0;

// 측정한 τ가 유효한 소자 = 성능 측정 대상 (τ를 모르는 소자는 예측과 비교할 수 없으므로 뺀다)
export function benchTargets(run: Run, jobs: Parameters<typeof summarize>[1], arrayId: string) {
  const s = summarize(run, jobs, arrayId);
  return s.devices.filter(d => d.state === 'valid').map(d => ({ deviceId: d.deviceId, recipeId: d.recipeId, tauS: d.tauS! }));
}

export async function startBench(run: Run, arrayId: string) {
  const app = useApp.getState(), b = useBench.getState();
  if (!app.instrumentConnected) { app.set({ toast: '모의 장비가 연결되지 않았다. 먼저 "모의 장비 연결"을 누른다.' }); return; }
  if (isLoopActive()) { app.set({ toast: 'τ 측정이 진행 중이다. 끝나거나 중단한 뒤 성능 측정을 시작한다.' }); return; }
  if (b.status === 'running' || b.status === 'paused') return;
  const targets = benchTargets(run, app.jobsByRun[run.id] ?? [], arrayId);
  if (targets.length < 2) { app.set({ toast: '유효 소자가 2개 이상이어야 성능 측정을 할 수 있다.' }); return; }
  const noise = run.snapshot.settings.noisePct, key = [8100, run.index, targets.length, Math.round(noise * 100)];
  const trueT = targets.map(t => trueTauS(run.snapshot.experimentSeed, arrayId, t.deviceId, run.snapshot.recipes.find(r => r.id === t.recipeId)!));
  // 모의 장비가 "기록"하는 출력. Python 버전은 서버가 기록과 채점을 한 번에 돌려준다
  let colOf: (k: number) => Float64Array, scores: () => { measured: BenchScore; predicted: BenchScore };
  if (PYTHON) {
    let r: { columns: (number | null)[][]; measured: BenchScore; predicted: BenchScore };
    try { r = await py('bench', { trueTauS: trueT, measuredTauS: targets.map(t => t.tauS), noisePct: noise, key }); }
    catch (e) { app.set({ toast: String((e as Error).message) }); return; }
    colOf = k => toF64(r.columns[k]); scores = () => ({ measured: r.measured, predicted: r.predicted });
  } else {
    const measured: BenchOutputs = outputs(trueT, noise, key);
    colOf = k => column(measured, k);
    scores = () => ({ measured: score(measured), predicted: score(outputs(targets.map(t => t.tauS), noise, key)) });   // 예측: 측정한 τ로 계산 (같은 노이즈 키)
  }
  const my = ++token;
  b.set({ status: 'running', expId: run.experimentId, arrayId, runIndex: run.index, deviceIds: targets.map(t => t.deviceId), idx: 0, elapsedS: 0, live: null });
  for (let k = 0; k < targets.length; k++) {
    const y = colOf(k);
    useBench.getState().set({ idx: k, elapsedS: 0, live: y });
    let el = 0, last = performance.now();
    while (el < DEVICE_SECONDS) {
      await sleep(50);
      if (token !== my) return;
      const st = useBench.getState().status, now = performance.now(), dt = (now - last) / 1000; last = now;
      if (st === 'aborted') return;
      if (st === 'running') el += dt * useApp.getState().timeScale;
      useBench.getState().set({ elapsedS: Math.min(el, DEVICE_SECONDS) });
    }
  }
  const res: BenchResult = { expId: run.experimentId, arrayId, runIndex: run.index, deviceIds: targets.map(t => t.deviceId), noisePct: noise, at: Date.now(), mock: true,
    ...scores() };
  const all = { ...useBench.getState().results, [run.experimentId]: [...(useBench.getState().results[run.experimentId] ?? []), res] };
  useBench.getState().set({ status: 'done', results: all, live: null });
  void persist(() => DB.setMeta('benchByExp', all));
}
export const pauseBench = () => { const b = useBench.getState(); if (b.status === 'running') b.set({ status: 'paused' }); };
export const resumeBench = () => { const b = useBench.getState(); if (b.status === 'paused') b.set({ status: 'running' }); };
export const abortBench = () => { const b = useBench.getState(); if (b.status === 'running' || b.status === 'paused') { token++; b.set({ status: 'aborted', live: null }); } };
// 측정 기록을 지울 때 그 측정에 붙은 성능 측정 결과도 지운다
export function dropBenchFor(expId: string, runIndex: number) {
  const b = useBench.getState(), all = { ...b.results, [expId]: (b.results[expId] ?? []).filter(r => r.runIndex !== runIndex) };
  b.set({ results: all }); void persist(() => DB.setMeta('benchByExp', all));
}
export function dropBenchExp(expId: string) {
  const b = useBench.getState(), all = { ...b.results }; delete all[expId];
  b.set({ results: all }); void persist(() => DB.setMeta('benchByExp', all));
}
export const latestBench = (expId: string, arrayId?: string) => [...(useBench.getState().results[expId] ?? [])].reverse().find(r => !arrayId || r.arrayId === arrayId) ?? null;
