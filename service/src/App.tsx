import { useEffect } from 'react';
import { useApp, selectExperiment, type Page } from './store/app';
import { PYTHON } from './backend/python';
import { useExperiment, useRunsOf } from './ui/hooks';
import { fmtClock } from './ui/format';
import PreparePage from './ui/pages/PreparePage';
import MeasurePage from './ui/pages/MeasurePage';
import ResultsPage from './ui/pages/ResultsPage';
import NextPage from './ui/pages/NextPage';
import BenchPage from './ui/pages/BenchPage';
import { loadBenchStore, useBench } from './bench/runner';
import HomePage from './ui/HomePage';
import { ChatDrawer } from './ui/sections/ChatDrawer';
import SimPage from './ui/sim/SimPage';

const STEPS: { id: Page; label: string }[] = [
  { id: 'prepare', label: '기판 등록' }, { id: 'measure', label: 'τ 측정' }, { id: 'results', label: '추가 판단' }, { id: 'next', label: '새 레시피 계획' }, { id: 'bench', label: '실제 성능 확인' },
];

export default function App() {
  const { ready, page, set, save, experiments, toast, mode } = useApp();
  const exp = useExperiment();
  const runs = useRunsOf(exp?.id);
  useEffect(() => { if (toast) { const t = setTimeout(() => set({ toast: null }), 4500); return () => clearTimeout(t); } }, [toast]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [page, mode]);
  useEffect(() => { if (ready) void loadBenchStore(); }, [ready]);
  const benchStatus = useBench(s => s.status);
  if (!ready) return <div className="grid h-screen place-items-center text-ink-500">저장된 실험을 불러오는 중…</div>;
  const saveText = save.state === 'saving' ? '저장 중…' : save.state === 'error' ? `저장 실패: ${save.error ?? ''}` : save.at ? `저장됨 · ${fmtClock(save.at)}` : '저장 전';
  const measuring = runs.some(r => r.status === 'running' || r.status === 'paused');
  const done = runs.some(r => r.status === 'completed');
  const nSub = exp ? exp.arrays.reduce((s, a) => s + a.substrates.length, 0) : 0;
  const status: Record<Page, string> = {
    prepare: exp ? `기판 ${nSub}장` : '', measure: measuring ? '측정 중' : done ? `${runs.filter(r => r.status === 'completed').length}회 완료` : '아직 안 함',
    results: done ? '레시피를 더 만들까?' : '측정 후', next: done ? '만들기로 했을 때' : '판단 후', bench: benchStatus === 'running' || benchStatus === 'paused' ? '측정 중' : '선택 사항',
  };
  const cur = exp ? page : 'prepare';
  return (
    <div className="flex min-h-screen flex-col bg-ink-50 text-ink-900">
      <header className="sticky top-0 z-30 bg-lab-800 text-white shadow">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-2.5">
          <button className="flex items-center gap-2.5 rounded px-1 hover:bg-lab-700" data-testid="go-home" onClick={() => set({ mode: 'home' })} title="첫 화면">
            <svg viewBox="0 0 32 20" className="h-6 w-8" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round"><path d="M2 17 10 9l6 5 8-11 6 4" /><circle cx="10" cy="9" r="1.6" fill="currentColor" /><circle cx="16" cy="14" r="1.6" fill="currentColor" /><circle cx="24" cy="3" r="1.6" fill="currentColor" /></svg>
            <span className="text-xl font-bold tracking-tight">OECT Array Lab</span>
          </button>
          {mode === 'sim' && <div className="flex overflow-hidden rounded-md border border-lab-600 text-sm" role="tablist" aria-label="도구">
            {([['lab', '측정 실험'], ['sim', '가상 설계 계산기']] as const).map(([m, l]) => <button key={m} role="tab" aria-selected={mode === m} data-testid={`mode-${m}`} onClick={() => set({ mode: m })}
              className={`px-3 py-1 font-semibold ${mode === m ? 'bg-white text-lab-800' : 'text-lab-100 hover:bg-lab-700'}`}>{l}</button>)}</div>}
          {mode === 'lab' && <label className="flex min-w-0 items-center gap-2 text-sm">
            <span className="text-lab-100">실험</span>
            <select data-testid="exp-select" className="max-w-[20rem] truncate rounded border border-lab-600 bg-lab-700 px-2 py-1 text-sm text-white" value={exp?.id ?? ''} onChange={e => selectExperiment(e.target.value)}>
              {experiments.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </label>}
          <div className="ml-auto flex flex-wrap items-center gap-3">
            <span data-testid="save-state" className={`text-xs ${save.state === 'error' ? 'font-semibold text-red-200' : 'text-lab-100'}`}>{saveText}</span>
            <span data-testid="demo-badge" className="rounded-md border-2 border-accent-orange bg-white/5 px-2.5 py-1 text-sm font-bold text-orange-200">데모 모드 · 실제 장비 미연결</span>
            {PYTHON && <span data-testid="python-badge" title="τ 측정·적합, 성능 시뮬레이션, 실제 성능 확인 계산을 Python 서버(service-python)가 한다" className="rounded-md border border-sky-300/70 bg-white/5 px-2.5 py-1 text-sm font-bold text-sky-100">계산: Python 서버</span>}
          </div>
        </div>
        {mode === 'lab' && <nav className="bg-white text-ink-800 shadow-sm" aria-label="단계">
          <ol className="mx-auto flex max-w-[1500px] overflow-x-auto">
            {STEPS.map((s, i) => { const on = cur === s.id; return (
              <li key={s.id} className="flex min-w-[9rem] flex-1 items-center">
                <button data-testid={`step-${s.id}`} aria-current={on ? 'step' : undefined} onClick={() => set({ page: s.id })} disabled={!exp && s.id !== 'prepare'}
                  className={`flex w-full items-center gap-2.5 border-b-[3px] px-3 py-2.5 text-left disabled:opacity-40 ${on ? 'border-lab-700 bg-lab-50' : 'border-transparent hover:bg-ink-50'}`}>
                  <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-sm font-bold ${on ? 'bg-lab-700 text-white' : 'bg-ink-200 text-ink-700'}`}>{i + 1}</span>
                  <span className="min-w-0"><span className={`block whitespace-nowrap text-sm font-semibold ${on ? 'text-lab-900' : ''}`}>{s.label}</span><span className="block truncate text-[11px] text-ink-500">{status[s.id]}</span></span>
                </button>
                {i < STEPS.length - 1 && <span className="px-1 text-ink-300" aria-hidden>›</span>}
              </li>); })}
          </ol>
        </nav>}
      </header>
      <main className="mx-auto w-full max-w-[1500px] flex-1 p-3 md:p-5">
        {mode === 'home' ? <HomePage /> : mode === 'sim' ? <SimPage /> : !exp || cur === 'prepare' ? <PreparePage /> : cur === 'measure' ? <MeasurePage /> : cur === 'results' ? <ResultsPage /> : cur === 'bench' ? <BenchPage /> : <NextPage />}
      </main>
      <ChatDrawer />
      {toast && <div role="alert" className="fixed bottom-20 left-1/2 z-50 -translate-x-1/2 rounded-md bg-ink-900 px-4 py-2 text-sm text-white shadow-lg">{toast}</div>}
    </div>
  );
}
