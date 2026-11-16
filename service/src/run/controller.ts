// 측정 실행기. 한 번에 한 run만, run마다 하나의 루프만 돈다 (중복 작업 방지).
// 측정 하나는 파형의 물리 시간만큼 걸린다 (실제 장비와 같게). 데이터는 키(시드·어레이·소자·반복)로만 정해진다.
import type { MeasureSettings, Run, RunSnapshot } from '../domain/types';
import { useApp, setRun, setJobs, addLog, getRun, getJobs, persist, traceCache, currentExp } from '../store/app';
import * as DB from '../store/db';
import { buildJobs, nextPending, abortJobs, requeueAborted, requeueFailed, carryable, samePulseAmp, sameDemoRecipe, conditionDiff } from './queue';
import { MockBench, MockInstrumentAdapter, MockSwitchAdapter } from '../instruments/mock';
import { InstrumentError } from '../instruments/types';
import { fitInWorker } from '../workers/client';
import { GENERATOR_VERSION, FIT_VERSION } from '../core/version';
import { uid } from '../domain/model';
import { traceLength } from '../core/generate';

export const switchAdapter = new MockSwitchAdapter();
export const instrument = new MockInstrumentAdapter(switchAdapter);

let activeLoop: string | null = null;               // 루프가 도는 run id
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const fmtMs = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;

export async function connectInstrument() { await instrument.connect(); useApp.getState().set({ instrumentConnected: true }); }
export async function disconnectInstrument() {
  if (activeLoop) { useApp.getState().set({ toast: '측정 중에는 연결을 끊을 수 없다. 먼저 일시정지하거나 중단한다.' }); return; }
  await instrument.disconnect(); useApp.getState().set({ instrumentConnected: false });
}

// 측정 큐 생성 = 새 run. 실험 설정을 깊은 복사해 스냅샷으로 고정한다 (이후 설정을 바꿔도 이 run에는 섞이지 않음).
// 이어 쓸 수 있는 이전 측정: 이 실험에서 가장 최근에 끝난(완료) 측정
export function carrySource(expId: string): Run | null {
  return [...useApp.getState().runs].filter(r => r.experimentId === expId && r.status === 'completed').sort((a, b) => b.index - a.index)[0] ?? null;
}
export function carryPreview(settings: MeasureSettings): { from: Run; carried: number; toMeasure: number; ampMismatch: boolean; condDiff: string[]; demoChanged: boolean } | null {
  const e = currentExp(); if (!e) return null;
  const from = carrySource(e.id); if (!from) return null;
  const snap = { ...from.snapshot, experimentSeed: e.seed, recipes: e.recipes, arrays: e.arrays.filter(a => settings.arrayIds.includes(a.id)), settings } as RunSnapshot;
  const m = carryable(from.snapshot, useApp.getState().jobsByRun[from.id] ?? [], snap);
  const included = snap.arrays.reduce((s, a) => s + a.devices.filter(d => d.included).length, 0);
  const demoChanged = snap.arrays.some(a => a.devices.some(d => d.included && !sameDemoRecipe(from.snapshot, snap, d.recipeId) && from.snapshot.recipes.some(r => r.id === d.recipeId)));
  return { from, carried: m.size, toMeasure: included - m.size, ampMismatch: !samePulseAmp(from.snapshot, snap), condDiff: conditionDiff(from.snapshot, snap), demoChanged };
}

// carry = true: 가장 최근에 끝난 측정의 결과를 이어 쓰고, 그때 없던(새로 추가한) 소자만 측정한다.
export function createRun(settings: MeasureSettings, carry = false): Run | null {
  const e = currentExp(); if (!e) return null;
  const snap: RunSnapshot = structuredClone({
    experimentSeed: e.seed, recipes: e.recipes, arrays: e.arrays.filter(a => settings.arrayIds.includes(a.id)), settings,
    generatorVersion: GENERATOR_VERSION, fitVersion: FIT_VERSION,
    instrument: { adapter: instrument.getCapabilities().adapter, switch: switchAdapter.getSwitchStatus().name, note: '데모 모드 · 실제 장비 미연결' },
  });
  snap.settings.arrayIds = snap.settings.arrayIds.filter(id => snap.arrays.some(a => a.id === id));
  const n = Math.max(0, ...useApp.getState().runs.filter(r => r.experimentId === e.id).map(r => r.index)) + 1;   // 지운 측정이 있어도 번호가 겹치지 않게
  const run: Run = { id: uid('run'), experimentId: e.id, index: n, createdAt: Date.now(), startedAt: null, endedAt: null, status: 'ready', snapshot: snap, log: [] };
  const from = carry ? carrySource(e.id) : null;
  const carried = from ? carryable(from.snapshot, useApp.getState().jobsByRun[from.id] ?? [], snap) : new Map();
  if (from && carried.size) snap.carriedFromRunIndex = from.index;
  const jobs = buildJobs(run.id, snap, carried, from?.index);
  const fresh = jobs.filter(j => j.status === 'pending').length;
  run.log.push({ t: Date.now(), level: 'info', msg: `측정 큐 생성: 작업 ${jobs.length}개 (어레이 ${snap.settings.arrayIds.join('·')}, 반복 ${snap.settings.repeats}회)` });
  if (from && carried.size) run.log.push({ t: Date.now(), level: 'info', msg: `측정 #${from.index}의 결과를 이어 씀: 소자 ${carried.size}개 (다시 측정하지 않음). 새로 측정할 작업 ${fresh}개.` });
  setRun(run); setJobs(run.id, jobs, jobs);
  return run;
}

async function ensureReady(run: Run) {
  if (!useApp.getState().instrumentConnected) throw new Error('모의 장비가 연결되지 않았다. 먼저 "모의 장비 연결"을 누른다.');
  instrument.attachBench(new MockBench(run.snapshot));
  const s = run.snapshot.settings;
  await instrument.configureMeasurement({ pulse: s.pulse, noisePct: s.noisePct, seed: s.seed, failRatePct: s.failRatePct });
}

export async function startRun(runId: string) {
  const run = getRun(runId); if (!run) return;
  if (activeLoop && activeLoop !== runId) { useApp.getState().set({ toast: '다른 실행이 진행 중이다. 한 번에 하나의 실행만 측정한다.' }); return; }
  if (activeLoop === runId) return;                  // 이미 도는 중 (중복 시작 방지)
  try { await ensureReady(run); } catch (e) { useApp.getState().set({ toast: (e as Error).message }); return; }
  setRun({ ...run, status: 'running', startedAt: run.startedAt ?? Date.now() });
  addLog(runId, 'info', run.status === 'ready' ? '측정 시작' : '측정 이어서 시작');
  void loop(runId);
}

export function pauseRun(runId: string) {
  const r = getRun(runId); if (!r || r.status !== 'running') return;
  setRun({ ...r, status: 'paused' }); addLog(runId, 'warn', '일시정지');
}
export function resumeRun(runId: string) {
  const r = getRun(runId); if (!r || r.status !== 'paused') return;
  setRun({ ...r, status: 'running' }); addLog(runId, 'info', '재개');
}

export async function abortRun(runId: string) {
  const r = getRun(runId); if (!r || !['running', 'paused', 'ready'].includes(r.status)) return;
  await instrument.abort();
  const now = Date.now();
  const before = getJobs(runId), after = abortJobs(before, now);
  setJobs(runId, after, after.filter((j, i) => j !== before[i]));
  setRun({ ...getRun(runId)!, status: 'aborted', endedAt: now });
  addLog(runId, 'error', `측정 중단 (남은 대기 작업 ${after.filter(j => j.status === 'pending').length}개는 실행하지 않음)`);
  void persist(() => DB.saveRun(getRun(runId)!));
  useApp.getState().set({ live: null });
}

// 중단·복구 대기 run을 이어서 측정 (중단된 작업은 다시 대기로)
export async function continueRun(runId: string) {
  const r = getRun(runId); if (!r || !['aborted', 'interrupted'].includes(r.status)) return;
  const before = getJobs(runId), after = requeueAborted(before);
  setJobs(runId, after, after.filter((j, i) => j !== before[i]));
  setRun({ ...r, status: 'ready', endedAt: null });        // startRun이 running으로 바꾼다
  await startRun(runId);
}

export async function retryFailed(runId: string) {
  const r = getRun(runId); if (!r) return;
  const before = getJobs(runId), after = requeueFailed(before);
  const changed = after.filter((j, i) => j !== before[i]);
  if (!changed.length) return;
  setJobs(runId, after, changed);
  addLog(runId, 'info', `실패 작업 ${changed.length}개 재시도 (시도 번호 +1)`);
  if (r.status === 'running' || r.status === 'paused') return;     // 도는 루프가 집어 간다
  setRun({ ...r, status: 'ready', endedAt: null }, false);
  await startRun(runId);
}

async function loop(runId: string) {
  activeLoop = runId;
  try {
    for (;;) {
      let run = getRun(runId);
      if (!run || run.status === 'aborted') break;
      if (run.status === 'paused') { await sleep(80); continue; }
      const job = nextPending(getJobs(runId));
      if (!job) {
        const now = Date.now();
        setRun({ ...run, status: 'completed', endedAt: now });
        const js = getJobs(runId);
        addLog(runId, 'ok', `측정 완료: 완료 ${js.filter(j => j.status === 'done').length} · 실패 ${js.filter(j => j.status === 'failed').length} · 적합 실패 ${js.filter(j => j.status === 'done' && !j.fit?.valid).length}`);
        void persist(() => DB.saveRun(getRun(runId)!));
        useApp.getState().set({ live: null });
        break;
      }
      const label = `${job.arrayId} / ${job.deviceId} / 반복 ${job.repeatIndex}${job.attempt > 1 ? ` (시도 ${job.attempt})` : ''}`;
      const started = { ...job, status: 'running' as const, startedAt: Date.now() };
      setJobs(runId, getJobs(runId).map(j => j.id === job.id ? started : j), [started]);
      addLog(runId, 'info', `측정 시작: ${label}`);
      const p = run.snapshot.settings.pulse;
      const durationS = (traceLength(p) - 1) * p.dtS;
      const live = { runId, jobId: job.id, elapsedS: 0, durationS, y: null as Float32Array | null, dtS: p.dtS, t0S: p.preS + p.widthS };
      useApp.getState().set({ live, selected: useApp.getState().selected ?? { arrayId: job.arrayId, deviceId: job.deviceId } });

      // 장비 동작: 소자 선택 → 측정. 화면은 물리 시간에 맞춰 파형을 그린다
      let data: { y: Float32Array; dtS: number; t0S: number } | null = null, err: InstrumentError | Error | null = null;
      const measuring = (async () => {
        try { await switchAdapter.selectDevice(job.arrayId, job.deviceId); data = await instrument.runMeasurement({ arrayId: job.arrayId, deviceId: job.deviceId, repeatIndex: job.repeatIndex, attempt: job.attempt }); }
        catch (e) { err = e as Error; }
        finally { await switchAdapter.releaseDevice(); }
      })();
      let elapsed = 0, last = performance.now();
      for (;;) {
        await sleep(40);
        run = getRun(runId);
        if (!run || run.status === 'aborted') break;
        const now = performance.now(), dt = (now - last) / 1000; last = now;
        if (run.status === 'running') elapsed += dt * useApp.getState().timeScale;
        if (data) useApp.getState().set({ live: { ...live, elapsedS: Math.min(elapsed, durationS), y: (data as { y: Float32Array }).y } });
        if (elapsed >= durationS && (data || err)) break;
        if (err && run.status === 'running') break;
      }
      await measuring;
      if (!getRun(runId) || getRun(runId)!.status === 'aborted') break;     // 중단: abortRun이 작업 상태를 정리했다

      if (err || !data) {
        const reason = (err as Error | null)?.message ?? '알 수 없는 오류';
        const failed = { ...started, status: 'failed' as const, endedAt: Date.now(), failReason: reason };
        setJobs(runId, getJobs(runId).map(j => j.id === job.id ? failed : j), [failed]);
        addLog(runId, 'error', `측정 실패: ${label} · ${reason}`);
        continue;
      }
      const d = data as { y: Float32Array; dtS: number; t0S: number };
      const fit = await fitInWorker(d.y, d.dtS, d.t0S);
      const trace = { jobId: job.id, runId, dtS: d.dtS, t0S: d.t0S, y: d.y, ...(getRun(runId)?.snapshot.settings.pulse.ampV != null ? { unit: 'mV' as const } : {}) };
      traceCache.set(job.id, trace);
      const done = { ...started, status: 'done' as const, endedAt: Date.now(), fit };
      if (getRun(runId)?.status === 'aborted') break;
      setJobs(runId, getJobs(runId).map(j => j.id === job.id ? done : j), [done]);
      useApp.getState().set({ traceVersion: useApp.getState().traceVersion + 1 });
      void persist(() => DB.saveTrace(trace));
      if (fit.valid) addLog(runId, fit.warning ? 'warn' : 'ok', `측정 완료: ${label} · τ 추정 ${fmtMs(fit.estimatedTauS!)}${fit.warning ? ` · 경고: ${fit.warning}` : ''}`);
      else addLog(runId, 'warn', `측정 완료, 적합 실패: ${label} · ${fit.failReason}`);
      void persist(() => DB.saveRun(getRun(runId)!));
    }
  } finally {
    activeLoop = null;
  }
}

export const isLoopActive = () => activeLoop;

// 실험 하나를 통째로 지운다 (설정·측정 기록·파형). 그 실험의 측정이 진행 중이면 먼저 중단한다.
export async function deleteExperimentAll(expId: string) {
  const active = isLoopActive();
  if (active && getRun(active)?.experimentId === expId) await abortRun(active);
  await persist(() => DB.deleteExperiment(expId));
  const s = useApp.getState(), left = s.experiments.filter(x => x.id !== expId);
  const jobsByRun = { ...s.jobsByRun };
  s.runs.filter(r => r.experimentId === expId).forEach(r => { delete jobsByRun[r.id]; for (const k of [...traceCache.keys()]) if (k.startsWith(r.id + '|')) traceCache.delete(k); });
  s.set({ experiments: left, runs: s.runs.filter(r => r.experimentId !== expId), jobsByRun, currentExpId: s.currentExpId === expId ? left[0]?.id ?? null : s.currentExpId });
  if (s.currentExpId === expId && left[0]) void persist(() => DB.setMeta('currentExpId', left[0].id));
}
