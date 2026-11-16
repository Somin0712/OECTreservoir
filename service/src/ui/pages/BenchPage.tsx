// ⑤ 실제 성능 확인 (선택): MC·NARMA10 시험 신호를 소자에 직접 넣어 성능을 재고, 측정한 τ로 계산한 예상과 비교한다.
import { useMemo, useState } from 'react';
import { useApp } from '../../store/app';
import { Panel, Btn, Tag, Empty, Synthetic, inputCls } from '../components/ui';
import { EChart, AXIS, FONT, type EOption } from '../charts/EChart';
import { useExperiment, useRunsOf } from '../hooks';
import { StepHead } from './PreparePage';
import { connectInstrument, isLoopActive } from '../../run/controller';
import { useBench, startBench, pauseBench, resumeBench, abortBench, benchTargets } from '../../bench/runner';
import { DEVICE_SECONDS, MC_STEPS, NARMA_STEPS, REST_STEPS, SYMBOL_S, agreement, type BenchResult } from '../../bench/bench';
import { summarize } from '../../core/analysis';
import { decide } from '../../assistant/decision';
import { fmtTime, fmtX } from '../format';

const fmtDur = (s: number) => s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${Math.round(s)}초`;
const sgn = (x: number, d = 1) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}%`;

export default function BenchPage() {
  const exp = useExperiment()!;
  const runs = useRunsOf(exp.id);
  const set = useApp(s => s.set), jobsByRun = useApp(s => s.jobsByRun), connected = useApp(s => s.instrumentConnected);
  const run = [...runs].reverse().find(r => r.status === 'completed') ?? null;
  const b = useBench();
  const arrays = run ? run.snapshot.settings.arrayIds : [];
  const [pick, setPick] = useState<string | null>(null);
  const arrayId = pick ?? (b.expId === exp.id && b.arrayId && arrays.includes(b.arrayId) ? b.arrayId : arrays[0]);
  const targets = useMemo(() => run && arrayId ? benchTargets(run, jobsByRun[run.id] ?? [], arrayId) : [], [run, jobsByRun, arrayId]);
  const sum = useMemo(() => run && arrayId ? summarize(run, jobsByRun[run.id] ?? [], arrayId) : null, [run, jobsByRun, arrayId]);
  const dec = useMemo(() => run && sum ? decide(sum, run) : null, [run, sum]);
  if (!run || !arrayId) return <div className="space-y-4"><StepHead n={5} title="실제 성능 확인 (선택)" text="τ로 계산한 예상 성능이 실제와 맞는지, 시험 신호를 직접 넣어 확인한다. 필수 단계는 아니다." /><Empty>끝난 τ 측정이 없다. <button className="text-lab-700 underline" onClick={() => set({ page: 'measure' })}>② 측정으로</button></Empty></div>;
  const arr = run.snapshot.arrays.find(a => a.id === arrayId)!;
  const mine = b.expId === exp.id && b.arrayId === arrayId;
  const active = mine && (b.status === 'running' || b.status === 'paused');
  const otherActive = !mine && (b.status === 'running' || b.status === 'paused');
  const total = targets.length * DEVICE_SECONDS, doneS = active ? b.idx * DEVICE_SECONDS + b.elapsedS : 0;
  const history = (b.results[exp.id] ?? []).filter(r => r.arrayId === arrayId).slice().reverse();
  const last = history[0] && history[0].runIndex === run.index ? history[0] : null;

  return (
    <div className="space-y-4">
      <StepHead n={5} title="실제 성능 확인 (선택)" text="③·④의 성능은 τ만 재고 계산한 예상값이다. 여기서는 어레이에 시험 신호를 실제로 넣어 기억 용량(MC)과 예측 오차(NARMA10)를 직접 재고 예상과 비교한다. 예상과 맞으면 앞으로는 τ 측정만으로 판단해도 된다는 근거가 된다. 레시피 추가 판단에는 꼭 필요하지 않다." />

      <dl className="grid gap-2 rounded-lg border border-ink-200 bg-white px-4 py-3 text-sm sm:grid-cols-3" data-testid="bench-terms">
        <div><dt className="font-semibold">기억 용량 (MC)</dt><dd className="text-xs text-ink-600">무작위 0/1 신호를 넣고, 출력만 보고 몇 스텝 전 입력까지 맞히는지. 클수록 좋다.</dd></div>
        <div><dt className="font-semibold">예측 오차 (NARMA10)</dt><dd className="text-xs text-ink-600">과거 10스텝에 의존하는 수열을 출력으로 예측했을 때의 오차. 작을수록 좋다.</dd></div>
        <div><dt className="font-semibold">예상과 일치</dt><dd className="text-xs text-ink-600">MC 5%, NARMA10 10% 이내면 τ 측정만으로 판단해도 된다는 근거가 된다.</dd></div>
      </dl>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-ink-200 bg-white px-4 py-2.5 text-sm">
        <span className="font-semibold">계측기</span>
        <Tag tone={connected ? 'green' : 'gray'}>{connected ? '모의 장비 연결됨' : '연결 안 됨'}</Tag>
        {!connected && <Btn kind="primary" testId="bench-connect" onClick={() => void connectInstrument()}>모의 장비 연결</Btn>}
        <Synthetic text="합성 데이터 · 모의 장비" />
        <span className="text-xs text-ink-500">모의 장비는 소자의 실제(모의 제작) τ로 같은 모델을 돌려 출력을 만든다. 실제 장비에서는 모델이 빠뜨린 효과가 여기서 드러난다.</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(280px,360px)_minmax(0,1fr)]">
        <Panel title="측정 조건" bodyClass="space-y-3 p-4">
          {arrays.length > 1 && <label className="block text-sm"><span className="text-ink-600">어레이</span>
            <select data-testid="bench-array" className={`${inputCls} mt-1`} value={arrayId} disabled={active} onChange={e => setPick(e.target.value)}>
              {arrays.map(id => <option key={id} value={id}>{run.snapshot.arrays.find(a => a.id === id)!.name}</option>)}</select></label>}
          {dec && <p className={`rounded border px-2 py-1.5 text-xs ${dec.level === 'fill' ? 'border-orange-300 bg-orange-50 text-orange-900' : 'border-ink-200 bg-ink-50 text-ink-700'}`}>
            판단: {dec.title} (최대 빈틈 {fmtX(sum?.gap.ratio)}).{dec.level === 'fill' && ' 빈틈이 커서 지금 재면 성능이 낮게 나올 수 있다. 그래도 지금 성능을 기록해 두면 배치를 추가한 뒤와 비교할 수 있다.'}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-ink-600">대상 소자</dt><dd><b>{targets.length}개</b> <span className="text-xs text-ink-500">(측정 #{run.index}에서 τ가 유효한 소자)</span></dd>
            <dt className="text-ink-600">시험 두 개</dt><dd>① 기억 용량(MC) 시험 {(MC_STEPS * SYMBOL_S).toFixed(0)}초 → {(REST_STEPS * SYMBOL_S).toFixed(0)}초 쉼 → ② 예측 오차(NARMA10) 시험 {(NARMA_STEPS * SYMBOL_S).toFixed(0)}초 <span className="text-xs text-ink-500">(입력 한 칸 {SYMBOL_S * 1e3} ms. 시험마다 따로 채점한다)</span></dd>
            <dt className="text-ink-600">소자당</dt><dd>{DEVICE_SECONDS.toFixed(0)}초</dd>
            <dt className="text-ink-600">예상 시간</dt><dd><b>{fmtDur(total)}</b></dd>
            <dt className="text-ink-600">출력 노이즈</dt><dd>{run.snapshot.settings.noisePct}% <span className="text-xs text-ink-500">(τ 측정과 같은 장비 조건)</span></dd>
          </dl>
          {!active && <Btn kind="primary" testId="bench-start" className="w-full py-2.5 text-base" disabled={!connected || targets.length < 2 || !!isLoopActive() || otherActive} onClick={() => void startBench(run, arrayId)}>▶ 실제 성능 측정 시작</Btn>}
          {active && <div className="flex gap-2">
            {b.status === 'running' ? <Btn testId="bench-pause" onClick={pauseBench}>❚❚ 일시정지</Btn> : <Btn kind="primary" testId="bench-resume" onClick={resumeBench}>▶ 재개</Btn>}
            <Btn kind="danger" testId="bench-abort" onClick={abortBench}>■ 중단</Btn></div>}
          {!connected && <p className="text-xs text-ink-500">먼저 위의 "모의 장비 연결"을 누른다.</p>}
          {otherActive && <p className="text-xs text-amber-800">다른 어레이의 실제 성능 측정이 진행 중이다.</p>}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          {active && <Panel title={`측정 중: 소자 ${b.deviceIds[b.idx]} (${b.idx + 1} / ${b.deviceIds.length})`} right={<span className="tabular-nums">남은 시간 약 {fmtDur(total - doneS)}</span>}>
            <div className="mb-2 h-2.5 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={Math.round(doneS / total * 100)} data-testid="bench-progress"><div className="h-full bg-accent-blue transition-all" style={{ width: `${doneS / total * 100}%` }} /></div>
            {b.live && <LiveOutput y={b.live} revealS={b.elapsedS} />}
            <p className="mt-1 text-xs text-ink-500">지금 재는 소자 하나의 출력이다. 소자끼리 연결돼 있지 않아서, 같은 입력을 소자마다 차례로 넣고 기록을 모으면 어레이 전체에 한꺼번에 넣은 것과 같다. 모든 소자의 기록이 모이면 그것을 합쳐 <b>어레이 점수 하나</b>를 낸다(소자별 점수가 아니다). ①과 ②는 각자 자기 구간 기록만 써서 따로 채점한다.</p>
          </Panel>}
          {b.status === 'aborted' && mine && <p className="rounded border border-orange-300 bg-orange-50 px-3 py-2 text-sm text-orange-900">실제 성능 측정을 중단했다. 기록이 다 모이지 않아 성능을 계산하지 않았다. 다시 시작하면 처음부터 잰다.</p>}
          {last ? <ResultCard r={last} arrName={arr.name} /> : !active && <Panel title="결과"><Empty>아직 실제 성능을 재지 않았다.</Empty></Panel>}
          {history.length > (last ? 1 : 0) && <Panel title="이전에 잰 실제 성능" bodyClass="p-0"><table className="w-full text-sm"><thead className="bg-ink-50 text-left text-xs text-ink-500"><tr><th className="px-3 py-1.5">τ 측정</th><th>소자</th><th>실측 MC</th><th>예측 MC</th><th>실측 NARMA10</th><th className="pr-3">시각</th></tr></thead>
            <tbody>{history.filter(h => h !== last).map((h, i) => <tr key={i} className="border-t border-ink-100"><td className="px-3 py-1.5">#{h.runIndex}</td><td>{h.deviceIds.length}</td><td className="tabular-nums">{h.measured.mc.toFixed(2)}</td><td className="tabular-nums">{h.predicted.mc.toFixed(2)}</td><td className="tabular-nums">{h.measured.narma.toFixed(3)}</td><td className="pr-3 text-xs text-ink-500">{fmtTime(h.at)}</td></tr>)}</tbody></table></Panel>}
        </div>
      </div>
    </div>
  );
}

function ResultCard({ r, arrName }: { r: BenchResult; arrName: string }) {
  const a = agreement(r), set = useApp(s => s.set);
  return (
    <Panel title={`실제 성능 · ${arrName}`} right={<span>τ 측정 #{r.runIndex} · 소자 {r.deviceIds.length}개 · {fmtTime(r.at)}</span>}>
      <div className="grid gap-3 sm:grid-cols-2" data-testid="bench-result">
        {([['기억 용량 (MC)', 'mc', 2, '클수록 좋음', a.mcRel], ['예측 오차 (NARMA10)', 'narma', 3, '작을수록 좋음', a.narmaRel]] as const).map(([k, f, d, hint, rel]) =>
          <div key={f} className="rounded-md border border-ink-200 p-3">
            <div className="text-sm text-ink-600">{k} <span className="text-xs text-ink-400">· {hint}</span></div>
            <div className="mt-1 flex items-baseline gap-3"><span className="text-2xl font-bold tabular-nums" data-testid={`bench-${f}`}>{r.measured[f].toFixed(d)}</span><span className="text-sm text-ink-500">직접 잰 값</span></div>
            <div className="text-sm text-ink-600">τ로 계산한 예상 <b className="tabular-nums">{r.predicted[f].toFixed(d)}</b> · 차이 <b className="tabular-nums">{sgn(rel)}</b></div>
          </div>)}
      </div>
      <div className={`mt-3 rounded-md border px-3 py-2 text-sm ${a.ok ? 'border-lab-300 bg-lab-50 text-lab-900' : 'border-red-300 bg-red-50 text-red-900'}`} data-testid="bench-verdict">
        {a.ok ? <>예상이 직접 잰 값과 맞는다 (MC 5%, NARMA10 10% 이내). 앞으로 이 공정에서는 τ 측정만으로 판단해도 된다.</>
          : <>예상과 직접 잰 값의 차이가 크다. τ만으로는 설명되지 않는 효과(비선형성, 드리프트, 소자마다 다른 출력 크기 등)가 있다는 뜻이다. 판단 기준을 그대로 믿기 전에 원인을 확인한다.</>}
      </div>
      <div className="mt-3 flex flex-wrap gap-2"><Btn onClick={() => set({ page: 'results' })}>③ 추가 판단으로</Btn><Btn onClick={() => set({ page: 'next' })}>④ 새 레시피 계획</Btn></div>
    </Panel>
  );
}

function LiveOutput({ y, revealS }: { y: Float64Array; revealS: number }) {
  const n = Math.min(y.length, Math.floor(revealS / SYMBOL_S) + 1);
  const option = useMemo<EOption>(() => {
    let lo = Infinity, hi = -Infinity; for (let i = 0; i < y.length; i++) { if (!isFinite(y[i])) continue; if (y[i] < lo) lo = y[i]; if (y[i] > hi) hi = y[i]; }
    const pad = (hi - lo) * 0.12 || 1, step = Math.max(1, Math.ceil(y.length / 1500)), data: [number, number | null][] = [];
    for (let i = 0; i < n; i += step) data.push([+(i * SYMBOL_S).toFixed(3), isFinite(y[i]) ? y[i] : null]);
    const t1 = MC_STEPS * SYMBOL_S, t2 = (MC_STEPS + REST_STEPS) * SYMBOL_S, t3 = y.length * SYMBOL_S;
    return { textStyle: FONT, animation: false, grid: { left: 64, right: 16, top: 30, bottom: 40 },
      xAxis: { type: 'value', name: '시간 (s)', nameLocation: 'middle', nameGap: 24, ...AXIS, min: 0, max: +t3.toFixed(2) },
      yAxis: { type: 'value', name: '출력 전압 (V)', nameLocation: 'middle', nameGap: 50, ...AXIS, min: +(lo - pad).toPrecision(3), max: +(hi + pad).toPrecision(3) },
      series: [{ type: 'line', data, showSymbol: false, connectNulls: false, lineStyle: { width: 1, color: '#2563eb' },
        markArea: { silent: true, label: { position: 'insideTop', fontSize: 11, fontWeight: 'bold' }, data: [
          [{ xAxis: 0, name: '① 기억 용량(MC) 시험', itemStyle: { color: 'rgba(37,99,235,0.06)' }, label: { color: '#1d4ed8' } }, { xAxis: t1 }],
          [{ xAxis: t1, name: '쉼', itemStyle: { color: 'rgba(148,158,161,0.12)' }, label: { color: '#6b7280' } }, { xAxis: t2 }],
          [{ xAxis: t2, name: '② 예측 오차(NARMA10) 시험', itemStyle: { color: 'rgba(234,88,12,0.06)' }, label: { color: '#c2410c' } }, { xAxis: t3 }],
        ] } }] };
  }, [y, n]);
  return <EChart option={option} height={230} testId="bench-live" />;
}
