// 첫 화면: 실험 목록과 실험마다 '다음 할 일' 버튼 하나만 둔다.
// 단계 설명은 실험 안의 단계 표시가, 저장한 설계안은 대안 계산 화면이 맡는다.
import { useApp, selectExperiment, addMeasuredSample, upsertExperiment, type Page } from '../store/app';
import { useState } from 'react';
import { useBench, dropBenchExp } from '../bench/runner';
import { deleteExperimentAll } from '../run/controller';
import { agreement, type BenchResult } from '../bench/bench';
import { summarize } from '../core/analysis';
import { decide, worst } from '../assistant/decision';
import { blankExperiment } from '../domain/model';
import { fmtTime } from './format';
import { Btn } from './components/ui';
import type { Experiment, MeasurementJob, Run } from '../domain/types';

type Next = { label: string; page: Page; detail: string; tone: 'do' | 'wait' | 'done' };

function nextAction(e: Experiment, runs: Run[], jobsByRun: Record<string, MeasurementJob[]>, bench: BenchResult[]): Next {
  const nDev = e.arrays.reduce((s, a) => s + a.devices.filter(d => d.included).length, 0);
  if (!e.arrays.length || !nDev) return { label: '기판 등록', page: 'prepare', detail: '가진 기판과 소자 수를 등록한다', tone: 'do' };
  const mine = runs.filter(r => r.experimentId === e.id).sort((a, b) => a.index - b.index);
  const live = mine.find(r => r.status === 'running' || r.status === 'paused');
  if (live) return { label: '측정 중', page: 'measure', detail: `측정 #${live.index} 진행 중`, tone: 'wait' };
  const last = mine[mine.length - 1];
  if (last && (last.status === 'aborted' || last.status === 'interrupted')) return { label: '측정 이어서 하기', page: 'measure', detail: `측정 #${last.index}이 끊겼다`, tone: 'do' };
  const done = [...mine].reverse().find(r => r.status === 'completed');
  if (!done) return { label: 'τ 측정하기', page: 'measure', detail: `소자 ${nDev}개`, tone: 'do' };
  const measured = new Set((jobsByRun[done.id] ?? []).map(j => `${j.arrayId}|${j.deviceId}|${j.recipeId}`));
  const fresh = e.arrays.flatMap(a => a.devices.filter(d => d.included && !measured.has(`${a.id}|${d.id}|${d.recipeId}`))).length;
  if (fresh) return { label: `새 소자 ${fresh}개 측정`, page: 'measure', detail: '추가한 기판을 측정한다 (기존 결과는 이어 씀)', tone: 'do' };
  const ds = done.snapshot.settings.arrayIds.map(id => { const d = decide(summarize(done, jobsByRun[done.id] ?? [], id), done); return done.addDeclined?.includes(id) && (d.level === 'fill' || d.level === 'border') ? { ...d, level: 'ok' as const, title: '만들지 않기로 함' } : d; });
  const w = worst(ds);
  if (!w) return { label: '결과 보기', page: 'results', detail: '', tone: 'done' };
  const gap = Math.max(...done.snapshot.settings.arrayIds.map(id => summarize(done, jobsByRun[done.id] ?? [], id).gap.ratio ?? 0));
  const declined = !!done.addDeclined?.length;
  const b = [...bench].reverse().find(x => x.runIndex === done.index);
  if (w.level === 'measure') return { label: 'τ 다시 측정', page: 'results', detail: '실패하거나 안 잰 소자가 있다', tone: 'do' };
  if (w.level === 'fill') return { label: '새 레시피 계획', page: 'next', detail: `최대 빈틈 ${gap.toFixed(2)}배 · 레시피 추가 권장`, tone: 'do' };
  if (w.level === 'border') return { label: '추가할지 정하기', page: 'results', detail: w.title, tone: 'do' };
  if (b) { const ag = agreement(b); return { label: ag.ok ? '완료' : '실제 성능 확인 결과 보기', page: ag.ok ? 'results' : 'bench', detail: `실제 성능이 예상과 ${ag.ok ? '일치' : '다름'} (MC ${b.measured.mc.toFixed(2)}, 예상 ${b.predicted.mc.toFixed(2)})`, tone: ag.ok ? 'done' : 'do' }; }
  return { label: '판단 끝', page: 'results', detail: declined ? '레시피를 만들지 않기로 함 · 원하면 실제 성능 확인' : `레시피 추가 안 해도 됨 (최대 빈틈 ${gap.toFixed(2)}배)`, tone: 'done' };
}

export default function HomePage() {
  const { experiments, runs, jobsByRun, set } = useApp();
  const bench = useBench(s => s.results);
  const open = (id: string, page: Page) => { selectExperiment(id); set({ mode: 'lab', page }); };
  const newExp = () => { const e = blankExperiment(); upsertExperiment(e); selectExperiment(e.id); set({ mode: 'lab', page: 'prepare' }); };
  const sample = () => void addMeasuredSample().then(e => open(e.id, 'results'));
  const exps = [...experiments].sort((a, b) => b.updatedAt - a.updatedAt);
  const [ask, setAsk] = useState<string | null>(null);
  const del = async (id: string) => { await deleteExperimentAll(id); dropBenchExp(id); setAsk(null); };

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-6" data-testid="home">
      <div className="text-center"><h1 className="text-xl font-semibold text-ink-800">레시피를 하나 더 만들어야 할지 판단한다</h1>
        <p className="mt-1 text-sm text-ink-500">가진 소자의 τ를 잰다 → τ 사이 빈 곳을 보고 판단한다 → 필요하면 새 레시피 τ를 정한다</p></div>

      {!exps.length ? (
        <section className="rounded-xl border border-dashed border-ink-300 bg-white px-6 py-10 text-center" data-testid="home-exps">
          <p className="text-ink-700">아직 실험이 없다.</p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Btn kind="primary" testId="home-new" onClick={newExp}>+ 새 실험 시작</Btn>
            <Btn testId="home-sample" onClick={sample}>샘플로 둘러보기</Btn>
          </div>
        </section>
      ) : (
        <section>
          <div className="mb-2 flex items-center gap-2">
            <h2 className="flex-1 text-base font-semibold text-ink-700">내 실험</h2>
            <Btn kind="primary" testId="home-new" onClick={newExp}>+ 새 실험</Btn>
          </div>
          <ul className="divide-y divide-ink-100 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-sm" data-testid="home-exps">
            {exps.map(e => {
              const n = nextAction(e, runs, jobsByRun, bench[e.id] ?? []);
              const nRun = runs.filter(r => r.experimentId === e.id).length;
              if (ask === e.id) return (
                <li key={`${e.id}-del`} className="flex flex-wrap items-center gap-2 bg-red-50 px-4 py-3.5" data-testid={`home-del-confirm-${e.id}`}>
                  <span className="min-w-0 flex-1 text-sm text-red-900"><b>{e.name}</b>을(를) 지운다. 설정{nRun ? `과 측정 기록 ${nRun}회·파형` : ''}이 모두 사라지고 되돌릴 수 없다.</span>
                  <Btn kind="danger" testId={`home-del-ok-${e.id}`} onClick={() => void del(e.id)}>삭제</Btn>
                  <Btn kind="ghost" onClick={() => setAsk(null)}>취소</Btn>
                </li>);
              return (
                <li key={e.id} className="group flex flex-wrap items-center gap-3 px-4 py-3.5" data-testid={`home-exp-${e.id}`}>
                  <button className="min-w-0 flex-1 text-left" onClick={() => open(e.id, n.page)}>
                    <b className="block truncate hover:text-lab-700">{e.name}</b>
                    <span className="block truncate text-xs text-ink-500">{n.detail || '결과 보기'} · {fmtTime(e.updatedAt)}</span>
                  </button>
                  <Btn kind={n.tone === 'done' ? 'secondary' : 'primary'} testId={`home-go-${e.id}`} onClick={() => open(e.id, n.page)}>{n.label} →</Btn>
                  <button className="rounded p-1.5 text-ink-400 hover:bg-red-50 hover:text-red-600" aria-label={`${e.name} 삭제`} title="실험 삭제" data-testid={`home-del-${e.id}`} onClick={() => setAsk(e.id)}>
                    <svg viewBox="0 0 20 20" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 5.5h13M8 5.5V4h4v1.5M5 5.5l.8 10.5h8.4L15 5.5M8.3 8.5v5M11.7 8.5v5" /></svg>
                  </button>
                </li>);
            })}
          </ul>
          <p className="mt-2 text-right"><button className="text-xs text-ink-500 underline hover:text-lab-700" data-testid="home-sample" onClick={sample}>샘플 실험 추가</button></p>
        </section>
      )}

      <p className="text-center text-xs text-ink-500">
        <button className="underline hover:text-lab-700" data-testid="open-sim" onClick={() => set({ mode: 'sim' })}>가상 설계 계산기 열기</button><span className="ml-1">(측정 없이 레시피 수·τ 범위를 가정해 비교하는 연구용 도구)</span>
      </p>
    </div>
  );
}
