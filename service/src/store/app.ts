// 앱 상태 (한 곳에서만 관리). 진행률·소자 타일·로그·분석은 모두 jobsByRun과 runs에서 계산한다.
import { create } from 'zustand';
import type { Experiment, LogEntry, MeasureSettings, MeasurementJob, RawTrace, Run } from '../domain/types';
import { DEFAULT_SETTINGS, migrateArray, migrateRecipe } from '../domain/model';
import * as DB from './db';
import { recoverJobs } from '../run/queue';
import { measuredSample } from '../domain/sample';
import { loadRcStore } from './rc';
import { loadSimStore } from './sim';

export type Page = 'prepare' | 'measure' | 'results' | 'next' | 'bench';
export type Mode = 'home' | 'sim' | 'lab';      // 첫 화면 / 대안 계산(시뮬레이터) / 측정 실험(모의 측정 장비)
export type SaveState = { state: 'idle' | 'saving' | 'saved' | 'error'; at: number | null; error?: string };

export interface LiveView { runId: string; jobId: string; elapsedS: number; durationS: number; y: Float32Array | null; dtS: number; t0S: number }

interface AppState {
  ready: boolean;
  mode: Mode;
  page: Page;
  experiments: Experiment[];
  currentExpId: string | null;
  runs: Run[];
  jobsByRun: Record<string, MeasurementJob[]>;
  settingsByExp: Record<string, MeasureSettings>;
  instrumentConnected: boolean;
  timeScale: number;                     // 측정 시간 배율. 항상 1(실제 측정과 같은 시간). 자동 테스트에서만 URL ?devspeed= 로 바꾼다
  live: LiveView | null;
  selected: { arrayId: string; deviceId: string } | null;
  save: SaveState;
  traceVersion: number;                  // 파형 캐시가 바뀐 횟수 (그래프 갱신용)
  toast: string | null;
  batchPrefill: { arrayId: string; tauS: number } | null;
  chatOpen: boolean;                     // 설계 상의(AI 대화) 창
  chatDraft: string | null;              // 대화 창 입력칸에 미리 채울 질문   // 추천에서 "빈틈 자리 레시피 추가"를 눌렀을 때 다음 배치 계획에 채울 값
  set: (p: Partial<AppState>) => void;
}

export const useApp = create<AppState>(set => ({
  ready: false, mode: 'home', page: 'prepare', experiments: [], currentExpId: null, runs: [], jobsByRun: {}, settingsByExp: {},
  instrumentConnected: false, timeScale: devTimeScale(), live: null, selected: null, save: { state: 'idle', at: null }, traceVersion: 0, toast: null, batchPrefill: null, chatOpen: false, chatDraft: null,
  set: p => set(p),
}));

export const traceCache = new Map<string, RawTrace>();

// 자동 테스트 전용: ?devspeed=inf 이면 측정 시간을 기다리지 않는다. 화면에는 노출하지 않는다.
function devTimeScale(): number {
  try { const v = new URLSearchParams(location.search).get('devspeed'); if (!v) return 1; return v === 'inf' ? Infinity : Math.max(1, Number(v) || 1); } catch { return 1; }
}

// 샘플: 측정이 끝난 실험 하나 (실험·실행·작업·파형을 모두 저장)
export async function addMeasuredSample(): Promise<Experiment> {
  const { exp, run, jobs, traces } = measuredSample();
  await DB.saveExperiment(exp); await DB.saveRun(run); await DB.saveJobs(jobs);
  for (const t of traces) await DB.saveTrace(t);
  const s = useApp.getState();
  s.set({ experiments: [...s.experiments, exp], runs: [...s.runs, run], jobsByRun: { ...s.jobsByRun, [run.id]: jobs } });
  return exp;
}

// ── 저장 ──
let saving = 0;
export async function persist<T>(fn: () => Promise<T>): Promise<T | undefined> {
  saving++; useApp.getState().set({ save: { state: 'saving', at: useApp.getState().save.at } });
  try { const r = await fn(); return r; }
  catch (e) { useApp.getState().set({ save: { state: 'error', at: Date.now(), error: String((e as Error).message ?? e) } }); return undefined; }
  finally { if (--saving === 0 && useApp.getState().save.state !== 'error') useApp.getState().set({ save: { state: 'saved', at: Date.now() } }); }
}

export const currentExp = () => { const s = useApp.getState(); return s.experiments.find(e => e.id === s.currentExpId) ?? null; };
export const settingsFor = (expId: string): MeasureSettings => {
  const s = useApp.getState().settingsByExp[expId];
  if (s) return s.pulse.ampV == null || s.pulse.vdV == null ? { ...s, pulse: { ...s.pulse, ampV: s.pulse.ampV ?? DEFAULT_SETTINGS.pulse.ampV, vdV: s.pulse.vdV ?? DEFAULT_SETTINGS.pulse.vdV } } : s;
  const e = useApp.getState().experiments.find(x => x.id === expId);
  return { ...DEFAULT_SETTINGS, pulse: { ...DEFAULT_SETTINGS.pulse }, arrayIds: e?.arrays.map(a => a.id) ?? [], seed: e?.seed ?? DEFAULT_SETTINGS.seed };
};

export function upsertExperiment(e: Experiment) {
  const s = useApp.getState();
  const exps = s.experiments.some(x => x.id === e.id) ? s.experiments.map(x => x.id === e.id ? e : x) : [...s.experiments, e];
  s.set({ experiments: exps });
  void persist(() => DB.saveExperiment(e));
}
export function updateSettings(expId: string, st: MeasureSettings) {
  const s = useApp.getState(); s.set({ settingsByExp: { ...s.settingsByExp, [expId]: st } });
  void persist(() => DB.setMeta('settingsByExp', useApp.getState().settingsByExp));
}
export function setRun(r: Run, save = true) {
  const s = useApp.getState();
  s.set({ runs: s.runs.some(x => x.id === r.id) ? s.runs.map(x => x.id === r.id ? r : x) : [...s.runs, r] });
  if (save) void persist(() => DB.saveRun(r));
}
export function setJobs(runId: string, jobs: MeasurementJob[], changed?: MeasurementJob[]) {
  const s = useApp.getState(); s.set({ jobsByRun: { ...s.jobsByRun, [runId]: jobs } });
  if (changed?.length) void persist(() => DB.saveJobs(changed));
}
export function addLog(runId: string, level: LogEntry['level'], msg: string) {
  const r = useApp.getState().runs.find(x => x.id === runId); if (!r) return;
  const log = [...r.log, { t: Date.now(), level, msg }].slice(-3000);
  setRun({ ...r, log }, false);
}
// 측정 기록 하나 지우기. 뒤의 측정이 이 기록의 결과를 이어 썼다면, 그 파형을 뒤 측정으로 옮겨 두고 지운다
// (이어 쓴 소자의 τ·파형은 그대로 남는다). 진행 중인 측정은 지울 수 없다.
export async function deleteRunRecord(runId: string): Promise<string | null> {
  const s = useApp.getState(), run = s.runs.find(r => r.id === runId);
  if (!run) return null;
  if (run.status === 'running' || run.status === 'paused') return '진행 중인 측정은 먼저 중단해야 지울 수 있다.';
  const prefix = runId + '|', moved = new Map<string, string>(), jobsByRun = { ...s.jobsByRun }, changed: MeasurementJob[] = [];
  const later = s.runs.filter(r => r.id !== runId).sort((a, b) => a.createdAt - b.createdAt);
  const ok = await persist(async () => {
    for (const r of later) {
      const js = jobsByRun[r.id] ?? []; let hit = false;
      const next = [] as MeasurementJob[];
      for (const j of js) {
        if (!j.sourceJobId?.startsWith(prefix)) { next.push(j); continue; }
        let key = moved.get(j.sourceJobId);
        if (!key) {
          const t = await DB.loadTrace(j.sourceJobId);
          if (t) await DB.saveTrace({ ...t, jobId: j.id, runId: r.id });
          key = j.id; moved.set(j.sourceJobId, key);
        }
        const nj = { ...j, sourceJobId: key }; next.push(nj); changed.push(nj); hit = true;
      }
      if (hit) jobsByRun[r.id] = next;
    }
    if (changed.length) await DB.saveJobs(changed);
    await DB.deleteRun(runId);
    return true;
  });
  if (!ok) return '삭제하지 못했다. 저장소 오류를 확인한다.';
  delete jobsByRun[runId];
  for (const k of [...traceCache.keys()]) if (k.startsWith(prefix)) traceCache.delete(k);
  s.set({ runs: s.runs.filter(r => r.id !== runId), jobsByRun, selected: null });
  return null;
}

export const getRun = (id: string) => useApp.getState().runs.find(r => r.id === id) ?? null;
export const getJobs = (id: string) => useApp.getState().jobsByRun[id] ?? [];

export async function loadTraceCached(jobId: string): Promise<RawTrace | undefined> {
  if (traceCache.has(jobId)) return traceCache.get(jobId);
  const t = await DB.loadTrace(jobId);
  if (t) { traceCache.set(jobId, t); useApp.getState().set({ traceVersion: useApp.getState().traceVersion + 1 }); }
  return t;
}

// ── 시작: 저장된 내용 불러오기, 끊긴 실행은 '복구 대기'로 ──
export async function boot() {
  try {
    let exps = await DB.loadExperiments();
    if (!exps.length) {                    // 처음 열면 측정이 끝난 샘플 실험을 넣는다
      const { exp, run, jobs, traces } = measuredSample();
      await DB.saveExperiment(exp); await DB.saveRun(run); await DB.saveJobs(jobs); for (const t of traces) await DB.saveTrace(t);
      exps = [exp];
    }
    const runs = await DB.loadRuns();
    const jobs = await DB.loadAllJobs();
    const jobsByRun: Record<string, MeasurementJob[]> = {};
    for (const j of jobs) (jobsByRun[j.runId] ??= []).push(j);
    for (const k in jobsByRun) jobsByRun[k].sort((a, b) => a.order - b.order);
    const now = Date.now();
    for (const r of runs) {
      if (r.status === 'running' || r.status === 'paused') {
        r.status = 'interrupted';
        r.log = [...r.log, { t: now, level: 'warn', msg: '페이지를 다시 열었다. 이 실행은 자동으로 이어지지 않았다 (복구 대기). 측정 실행 화면에서 이어서 측정할 수 있다.' }];
        const fixed = recoverJobs(jobsByRun[r.id] ?? [], now);
        jobsByRun[r.id] = fixed;
        await DB.saveRun(r); await DB.saveJobs(fixed.filter(j => j.status === 'aborted'));
      }
    }
    exps = exps.map(e => ({ ...e, recipes: e.recipes.map(migrateRecipe), arrays: e.arrays.map(migrateArray) }));   // 예전 버전에서 저장한 데이터
    for (const r of runs) { r.snapshot.arrays = r.snapshot.arrays.map(migrateArray); r.snapshot.recipes = r.snapshot.recipes.map(migrateRecipe); }
    runs.sort((a, b) => a.createdAt - b.createdAt);
    exps.sort((a, b) => a.createdAt - b.createdAt);
    const settingsByExp = (await DB.getMeta<Record<string, MeasureSettings>>('settingsByExp')) ?? {};
    const lastExp = await DB.getMeta<string>('currentExpId');
    await loadRcStore(); await loadSimStore();
    const cur = exps.find(e => e.id === lastExp)?.id ?? exps[0]?.id ?? null;
    const page: Page = runs.some(r => r.experimentId === cur && r.status === 'completed') ? 'results' : 'prepare';
    useApp.getState().set({ ready: true, mode: 'home', experiments: exps, runs, jobsByRun, settingsByExp, currentExpId: cur, page, save: { state: 'saved', at: now } });
  } catch (e) {
    useApp.getState().set({ ready: true, save: { state: 'error', at: Date.now(), error: '브라우저 저장소(IndexedDB)를 열 수 없다: ' + String((e as Error).message ?? e) } });
  }
}
export function selectExperiment(id: string) { useApp.getState().set({ currentExpId: id, selected: null }); void persist(() => DB.setMeta('currentExpId', id)); }

export const openChat = (draft?: string) => useApp.getState().set({ chatOpen: true, chatDraft: draft ?? null });
