// ③ 추가 판단 화면 맨 위의 카드: "레시피를 하나 더 만들어야 하나?"에 어레이마다 답한다.
// 결론 한 줄 → 핵심 숫자 3개 → 버튼. 자세한 이유와 기준은 접어 둔다.
import type { ArraySummary, Run } from '../../domain/types';
import { useApp, setRun, getRun } from '../../store/app';
import { decide, GAP_OK, GAP_BAD, SPAN_NARROW, type Decision } from '../../assistant/decision';
import { Btn } from '../components/ui';
import { latestBench, useBench } from '../../bench/runner';
import { agreement } from '../../bench/bench';

const TONE: Record<Decision['level'], { box: string; dot: string; label: string }> = {
  ok: { box: 'border-lab-400 bg-lab-50', dot: 'bg-lab-600', label: '추가 안 해도 됨' },
  border: { box: 'border-amber-400 bg-amber-50', dot: 'bg-amber-500', label: '추가는 선택' },
  fill: { box: 'border-orange-400 bg-orange-50', dot: 'bg-orange-600', label: '추가 권장' },
  measure: { box: 'border-red-300 bg-red-50', dot: 'bg-red-500', label: '다시 측정 필요' },
};

// 사용자가 '만들지 않기'를 고른 어레이 (그 측정 기록에 남긴다)
export const isDeclined = (run: Run, arrayId: string) => !!run.addDeclined?.includes(arrayId);

// 판단을 한 문장으로
function oneLine(d: Decision, s: ArraySummary): string {
  if (d.level === 'measure') return '실패했거나 아직 안 잰 소자가 있다. 다시 잰 뒤 판단한다.';
  if (d.level === 'fill') return '소자 τ 사이에 크게 빈 곳이 있다. 그 자리를 채울 레시피를 만들면 성능이 오를 것으로 예상된다.';
  if (d.level === 'border' && (s.gap.ratio ?? 0) <= GAP_OK) return '빈 곳은 없지만 소자들의 τ가 서로 비슷하다.';
  if (d.level === 'border') return '조금 빈 곳이 있다. 추가하면 얼마나 좋아지는지 ④에서 보고 정해도 된다.';
  return 'τ가 빈 곳 없이 고르게 퍼져 있다. 여기서 끝내도 된다.';
}

function Stat({ label, hint, value, tone }: { label: string; hint: string; value: string; tone: 'good' | 'warn' | 'bad' | 'plain' }) {
  const c = { good: 'text-lab-800', warn: 'text-amber-700', bad: 'text-orange-700', plain: 'text-ink-800' }[tone];
  return <div className="min-w-0 rounded-md bg-white/70 px-3 py-1.5"><div className="text-[11px] font-medium text-ink-600">{label}</div><div className={`text-lg font-bold tabular-nums ${c}`}>{value}</div><div className="text-[10px] leading-tight text-ink-500">{hint}</div></div>;
}

export function DecisionPanel({ run, sums, mcBy }: { run: Run; sums: ArraySummary[]; mcBy?: Record<string, number | undefined> }) {
  const set = useApp(s => s.set);
  useBench(s => s.results);
  return (
    <section className="space-y-2" data-testid="decision">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold">레시피를 하나 더 만들어야 할까?</h2>
        <details className="text-xs text-ink-500" data-testid="decision-basis">
          <summary className="cursor-pointer select-none hover:text-lab-700">어떻게 판단하나</summary>
          <div className="mt-1 max-w-2xl space-y-1 rounded-md border border-ink-200 bg-white px-3 py-2 text-ink-700">
            <p>소자 τ를 작은 것부터 늘어놓고, 이웃한 두 소자의 τ 비율을 본다. 이 비율이 가장 큰 곳이 <b>최대 빈틈</b>이다. 빈틈이 크면 그 사이 길이의 시간을 기억하는 소자가 없다.</p>
            <p>연구(시뮬레이션)에서 최대 빈틈이 <b>{GAP_OK}배 이하</b>면 τ를 촘촘히 고르게 채운 경우와 성능이 거의 같았고, <b>{GAP_BAD}배를 넘으면</b> 늘 낮았다. 그래서 {GAP_OK}배 이하 = 추가 안 해도 됨, {GAP_OK}–{GAP_BAD}배 = 선택, {GAP_BAD}배 초과 = 추가 권장으로 본다. τ 범위가 {SPAN_NARROW}배보다 좁아도 선택으로 본다.</p>
            <p>실제 소자로는 아직 검증하지 않은 기준이다. 판단은 제안일 뿐이고, 만들지 않아도 된다.</p>
          </div>
        </details>
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {sums.map(s => {
          const d = decide(s, run), t = TONE[d.level], arr = run.snapshot.arrays.find(a => a.id === s.arrayId)!;
          const bench = latestBench(run.experimentId, s.arrayId), ag = bench && bench.runIndex === run.index ? agreement(bench) : null;
          const toBatch = () => set({ page: 'next', batchPrefill: d.gaps[0] ? { arrayId: s.arrayId, tauS: d.gaps[0].targetS } : { arrayId: s.arrayId, tauS: 0 } });
          const gap = s.gap.ratio, span = s.gap.rangeRatio, mc = mcBy?.[s.arrayId];
          const declined = isDeclined(run, s.arrayId) && (d.level === 'fill' || d.level === 'border');
          const line = declined ? '레시피를 더 만들지 않기로 했다. 여기서 끝내도 되고, 원하면 ⑤에서 실제 성능을 재 본다.' : oneLine(d, s);
          const setDeclined = (on: boolean) => { const r = getRun(run.id) ?? run, cur = r.addDeclined ?? []; setRun({ ...r, addDeclined: on ? [...new Set([...cur, s.arrayId])] : cur.filter(x => x !== s.arrayId) }); };
          return (
            <article key={s.arrayId} className={`rounded-lg border-2 p-4 ${t.box}`} data-testid={`decision-${s.arrayId}`} data-level={d.level}>
              <div className="mb-1 flex flex-wrap items-center gap-2 text-sm"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${t.dot}`} /><b className="truncate">{arr.name}</b><span className="shrink-0 text-ink-600">· {t.label}</span>
                {declined && <span className="shrink-0 rounded bg-ink-200 px-1.5 text-xs font-semibold text-ink-700" data-testid={`declined-${s.arrayId}`}>만들지 않기로 함</span>}
                {ag && <span className={`ml-auto shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold ${ag.ok ? 'bg-lab-100 text-lab-900' : 'bg-red-100 text-red-800'}`}>실제 성능 {ag.ok ? '예상과 일치' : '예상과 다름'}</span>}</div>
              <h3 className="text-lg font-bold leading-snug" data-testid={`decision-title-${s.arrayId}`}>{d.title}</h3>
              <p className="mt-0.5 text-sm text-ink-700">{line}</p>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <Stat label="최대 빈틈" hint={`이웃 τ 사이 최대 비율 · ${GAP_OK}배 이하면 충분`} value={gap != null ? `${gap.toFixed(2)}배` : '—'} tone={gap == null ? 'plain' : gap <= GAP_OK ? 'good' : gap <= GAP_BAD ? 'warn' : 'bad'} />
                <Stat label="τ 범위" hint="가장 느린 τ ÷ 가장 빠른 τ" value={span != null ? `${span.toFixed(1)}배` : '—'} tone={span == null ? 'plain' : span < SPAN_NARROW ? 'warn' : 'plain'} />
                <Stat label="예상 기억 용량 (MC)" hint="측정한 τ로 계산 · 클수록 좋음" value={mc != null ? mc.toFixed(2) : '계산 중…'} tone="plain" />
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {d.level === 'measure' && <Btn kind="primary" testId={`dec-measure-${s.arrayId}`} onClick={() => set({ page: 'measure' })}>② τ 다시 측정하기 →</Btn>}
                {declined ? <>
                  <Btn testId={`dec-bench-${s.arrayId}`} onClick={() => set({ page: 'bench' })}>⑤ 실제 성능 확인 (선택)</Btn>
                  <Btn kind="ghost" testId={`dec-undo-${s.arrayId}`} onClick={() => setDeclined(false)}>결정 되돌리기</Btn>
                </> : <>
                  {d.level === 'fill' && <Btn kind="primary" testId={`dec-batch-${s.arrayId}`} onClick={toBatch}>④ 새 레시피 계획하기 →</Btn>}
                  {d.level === 'border' && <Btn kind="primary" testId={`dec-batch-${s.arrayId}`} onClick={toBatch}>④ 추가하면 얼마나 좋아지나 보기 →</Btn>}
                  {(d.level === 'fill' || d.level === 'border') && <Btn kind="ghost" testId={`dec-decline-${s.arrayId}`} title="제안일 뿐이다. 만들기 어렵거나 지금으로 충분하면 만들지 않아도 된다" onClick={() => setDeclined(true)}>만들지 않기</Btn>}
                  {d.level === 'ok' && <Btn testId={`dec-bench-${s.arrayId}`} onClick={() => set({ page: 'bench' })}>⑤ 실제 성능 확인 (선택)</Btn>}
                </>}
              </div>
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer select-none text-xs text-ink-500 hover:text-lab-700">왜 이렇게 판단했나</summary>
                <ul className="mt-1 list-disc space-y-1 pl-5 text-ink-800">{d.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
              </details>
            </article>
          );
        })}
      </div>
    </section>
  );
}
