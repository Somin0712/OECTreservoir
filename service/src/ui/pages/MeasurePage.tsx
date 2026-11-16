// ② 측정: 기판 순서대로 소자마다 펄스를 주고 완화 응답을 기록한다. 파형 하나는 실제 측정과 같은 시간이 걸린다.
import { PulseDiagram } from '../sections/PulseDiagram';
import { DEFAULT_SETTINGS } from '../../domain/model';
import { useEffect, useMemo, useState } from 'react';
import { useApp, settingsFor, updateSettings } from '../../store/app';
import { validateSettings } from '../../domain/model';
import type { MeasureSettings, MeasurementJob, Run } from '../../domain/types';
import { Btn, Field, Issues, Panel, Tag, NumInput, Empty, Synthetic } from '../components/ui';
import { TraceChart } from '../charts/charts';
import { useExperiment, useJobs, useRunsOf } from '../hooks';
import { RUN_LABEL, RUN_TONE, fmtClock, recipeColor } from '../format';
import { countJobs } from '../../run/queue';
import { abortRun, connectInstrument, continueRun, createRun, disconnectInstrument, isLoopActive, pauseRun, resumeRun, retryFailed, startRun, carryPreview } from '../../run/controller';
import { traceLength } from '../../core/generate';
import { StepHead } from './PreparePage';
import { DeviceModal } from '../sections/DeviceModal';

const TILE: Record<string, string> = {
  done: 'bg-lab-100 text-lab-900 border-lab-300', running: 'bg-amber-300 text-amber-950 border-amber-500 animate-pulse', pending: 'bg-white text-ink-500 border-ink-200',
  failed: 'bg-red-200 text-red-900 border-red-400', aborted: 'bg-orange-100 text-orange-900 border-orange-300 border-dashed', excluded: 'bg-ink-100 text-ink-400 border-ink-200 border-dashed line-through',
  fitfail: 'bg-violet-100 text-violet-900 border-violet-300', partial: 'bg-lab-50 text-lab-800 border-lab-200', carried: 'bg-blue-50 text-blue-900 border-blue-200',
};
const LEGEND: [string, string][] = [['pending', '대기'], ['running', '측정 중'], ['partial', '일부 반복 완료'], ['done', '완료'], ['fitfail', '적합 실패 포함'], ['failed', '측정 실패'], ['aborted', '중단'], ['excluded', '측정 제외'], ['carried', '이전 측정 이어 씀']];

function deviceState(js: MeasurementJob[], included: boolean) {
  if (!included) return 'excluded';
  if (!js.length) return 'pending';
  if (js.every(j => j.sourceJobId)) return 'carried';
  if (js.some(j => j.status === 'running')) return 'running';
  if (js.some(j => j.status === 'failed')) return 'failed';
  if (js.some(j => j.status === 'aborted')) return 'aborted';
  if (js.every(j => j.status === 'done')) return js.some(j => !j.fit?.valid) ? 'fitfail' : 'done';
  return js.some(j => j.status === 'done') ? 'partial' : 'pending';
}
const fmtDur = (s: number) => s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.round((s % 3600) / 60)}분` : s >= 60 ? `${Math.floor(s / 60)}분 ${Math.round(s % 60)}초` : `${Math.round(s)}초`;
const jobSeconds = (p: MeasureSettings['pulse']) => (traceLength(p) - 1) * p.dtS;

export default function MeasurePage() {
  const exp = useExperiment()!;
  const settingsByExp = useApp(s => s.settingsByExp);
  const st: MeasureSettings = useMemo(() => settingsFor(exp.id), [exp.id, settingsByExp, exp]);
  const setSt = (p: Partial<MeasureSettings>) => updateSettings(exp.id, { ...st, ...p });
  const setPulse = (p: Partial<MeasureSettings['pulse']>) => setSt({ pulse: { ...st.pulse, ...p } });
  const runs = useRunsOf(exp.id);
  const jobsByRun = useApp(s => s.jobsByRun);
  const knownTau = useMemo(() => {   // 이 실험에서 이미 측정한 τ 범위 (측정 조건 경고용)
    const t = runs.flatMap(r => (jobsByRun[r.id] ?? []).flatMap(j => j.fit?.valid ? [j.fit.estimatedTauS!] : []));
    return t.length ? { minS: Math.min(...t), maxS: Math.max(...t) } : null;
  }, [runs, jobsByRun]);
  const { errors, warnings } = validateSettings(st, exp, knownTau);
  const connected = useApp(s => s.instrumentConnected), set = useApp(s => s.set);
  const [viewId, setViewId] = useState<string | null>(null);
  const active = runs.find(r => r.id === isLoopActive());
  const run: Run | null = runs.find(r => r.id === viewId) ?? active ?? runs[runs.length - 1] ?? null;
  const jobs = useJobs(run?.id);
  const busy = !!isLoopActive();
  const preview = useMemo(() => carryPreview(st), [st, exp, runs, jobsByRun]);
  const canCarry = !!preview && preview.carried > 0;
  const [carryPick, setCarryPick] = useState<boolean | null>(null);
  const carry = canCarry && (carryPick ?? true);
  const nDev = exp.arrays.filter(a => st.arrayIds.includes(a.id)).reduce((s, a) => s + a.devices.filter(d => d.included).length, 0);
  const nJobs = (carry ? preview!.toMeasure : nDev) * (st.repeats || 0);
  const start = async () => { const r = createRun(st, carry); if (r) { setViewId(r.id); setCarryPick(null); await startRun(r.id); } };

  return (
    <div className="space-y-4">
      <StepHead n={2} title="τ 측정" text="소자마다 게이트에 사각 펄스를 주고, 펄스가 꺼진 뒤 출력이 돌아오는 속도로 τ를 구한다. 배치를 추가했다면 새 기판만 재고 기존 결과는 이어 쓴다." />

      {canCarry && preview!.toMeasure > 0 && !busy && <div className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-blue-300 bg-blue-50 px-4 py-3" data-testid="new-devices-banner">
        <span className="min-w-0 flex-1 text-sm text-blue-950"><b>새로 추가한 소자 {preview!.toMeasure}개가 측정 대기 중이다.</b> 측정 #{preview!.from.index}의 소자 {preview!.carried}개 결과는 이어 쓰고, 새 소자만 측정한다 (예상 {st.pulse.dtS > 0 ? fmtDur(preview!.toMeasure * st.repeats * jobSeconds(st.pulse)) : '—'}).</span>
        <Btn kind="primary" testId="quick-start" disabled={!!errors.length} onClick={() => void (async () => { if (!connected) await connectInstrument(); setCarryPick(true); const r = createRun(st, true); if (r) { setViewId(r.id); await startRun(r.id); } })()}>{connected ? '▶ 새 소자 측정 시작' : '연결하고 새 소자 측정 시작'}</Btn>
      </div>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-ink-200 bg-white px-4 py-2.5 text-sm">
        <span className="font-semibold">계측기</span>
        <Tag tone={connected ? 'green' : 'gray'} testId="instrument-state">{connected ? '모의 장비 연결됨' : '연결 안 됨'}</Tag>
        {connected ? <Btn kind="ghost" onClick={() => void disconnectInstrument()}>연결 해제</Btn> : <Btn kind="primary" testId="connect" onClick={() => void connectInstrument()}>모의 장비 연결</Btn>}
        <span className="text-ink-500">관측량: 게이트 펄스에 대한 드레인 출력 감소량 (mV)</span><Synthetic />
        <span className="text-xs text-ink-500">실제 Keithley 연동은 장비 모델·채널·스위치 구성 확인 후 붙인다.</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(280px,340px)_minmax(0,1fr)]">
        <Panel title="측정 조건" bodyClass="space-y-3 p-4">
          <div className="space-y-1.5">
            <div className="text-sm text-ink-600">측정할 어레이</div>
            {exp.arrays.map(a => { const on = st.arrayIds.includes(a.id); return (
              <label key={a.id} className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm ${on ? 'border-lab-300 bg-lab-50' : 'border-ink-200'}`}>
                <input type="checkbox" className="mt-0.5" data-testid={`measure-array-${a.id}`} checked={on} onChange={() => setSt({ arrayIds: on ? st.arrayIds.filter(x => x !== a.id) : exp.arrays.map(x => x.id).filter(x => x === a.id || st.arrayIds.includes(x)) })} />
                <span><span className="font-medium">{a.name}</span><span className="block text-xs text-ink-500">기판 {a.substrates.length}장 · 소자 {a.devices.filter(d => d.included).length}개 측정{a.devices.some(d => !d.included) ? ` (제외 ${a.devices.filter(d => !d.included).length})` : ''}</span></span></label>); })}
            {!exp.arrays.length && <Empty>① 실험 준비에서 어레이를 먼저 만든다.</Empty>}
          </div>
          <div className="space-y-2 rounded-md border border-ink-200 p-2.5" data-testid="conditions">
            <div className="text-sm font-semibold">측정 조건 <span className="font-normal text-ink-500">· 실험 안에서는 바꾸지 않는다</span></div>
            <PulseDiagram p={st.pulse} />
            <div className="text-xs font-semibold text-green-800">게이트 (입력 펄스)</div>
            <Field label="펄스 크기 V_G" hint="레저버 입력 범위(0–0.2 V)와 같게"><NumInput testId="cond-vg" value={st.pulse.ampV ?? 0.2} min={0} max={1} step={0.05} onChange={v => setPulse({ ampV: v })} suffix="V" /></Field>
            <Field label="시작 지연"><NumInput testId="cond-pre" value={+(st.pulse.preS * 1e3).toPrecision(6)} min={0} step={5} onChange={v => setPulse({ preS: v / 1e3 })} suffix="ms" /></Field>
            <Field label="펄스 길이"><NumInput testId="cond-width" value={+(st.pulse.widthS * 1e3).toPrecision(6)} min={0} step={10} onChange={v => setPulse({ widthS: v / 1e3 })} suffix="ms" /></Field>
            <Field label="완화 기록 시간" hint="τ의 5배 이상 권장"><NumInput testId="cond-relax" value={+(st.pulse.relaxS * 1e3).toPrecision(6)} min={0} step={10} onChange={v => setPulse({ relaxS: v / 1e3 })} suffix="ms" /></Field>
            <div className="pt-1 text-xs font-semibold text-amber-800">드레인</div>
            <Field label="드레인 전압 V_D" hint="레저버 동작 조건과 같게 (기본 −0.5 V)"><NumInput testId="cond-vd" value={st.pulse.vdV ?? -0.5} min={-1.2} max={0} step={0.05} onChange={v => setPulse({ vdV: v })} suffix="V" /></Field>
            <div className="pt-1 text-xs font-semibold text-ink-600">기록</div>
            <Field label="기록 간격"><NumInput value={+(st.pulse.dtS * 1e3).toPrecision(6)} min={0} step={0.1} onChange={v => setPulse({ dtS: v / 1e3 })} suffix="ms" /></Field>
            <Field label="반복 횟수"><NumInput value={st.repeats} min={1} max={20} step={1} onChange={v => setSt({ repeats: v })} suffix="회/소자" /></Field>
            <button type="button" className="text-xs text-lab-700 underline" data-testid="cond-reset" onClick={() => setSt({ pulse: { ...DEFAULT_SETTINGS.pulse }, repeats: DEFAULT_SETTINGS.repeats })}>기본값으로 (V_G 0.2 V · V_D −0.5 V · 20 / 400 / 600 ms · 3회)</button>
          </div>
          {preview?.demoChanged && !preview.ampMismatch && <p className="rounded border border-blue-300 bg-blue-50 px-2 py-1.5 text-xs text-blue-900" data-testid="demo-changed">① 기판 등록에서 모의 장비 설정(레시피 τ·편차)을 바꿨다. 바뀐 레시피의 소자는 이전 결과를 이어 쓰지 않고 다시 잰다.</p>}
          {preview?.ampMismatch && <p className="rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900" data-testid="amp-mismatch">측정 #{preview.from.index}과 측정 조건이 다르다: {preview.condDiff.join(', ')}. 조건이 다르면 τ가 달라질 수 있어 이전 결과를 이어 쓰지 않고 전체를 다시 잰다. 이어 쓰려면 같은 조건으로 맞춘다.</p>}
          <details className="rounded-md border border-dashed border-orange-300 bg-orange-50/50 px-3 py-2 text-sm"><summary className="cursor-pointer text-orange-900">데모 전용 · 모의 장비</summary>
            <div className="mt-2 space-y-2">
              <Field label="측정 노이즈" hint="0.2 V 펄스 응답 크기 대비 표준편차 (절대 크기라 펄스가 작으면 상대적으로 커진다)"><NumInput value={st.noisePct} min={0} step={0.5} onChange={v => setSt({ noisePct: v })} suffix="%" /></Field>
              <Field label="노이즈 시드"><NumInput value={st.seed} min={0} step={1} onChange={v => setSt({ seed: v })} /></Field>
              <Field label="가상 오류율" hint="재시도 확인용 (기본 0)"><NumInput value={st.failRatePct} min={0} max={100} step={1} onChange={v => setSt({ failRatePct: v })} suffix="%" /></Field>
            </div></details>
          <p className="text-sm text-ink-700">측정 {nJobs}회 · 예상 시간 <b>{st.pulse.dtS > 0 ? fmtDur(nJobs * jobSeconds(st.pulse)) : '—'}</b> <span className="text-xs text-ink-500">(파형 1개 {st.pulse.dtS > 0 ? `${jobSeconds(st.pulse).toFixed(2)}초` : '—'})</span></p>
          {canCarry && <fieldset className="space-y-1.5 rounded-md border border-blue-200 bg-blue-50/60 p-2.5 text-sm" data-testid="carry-choice">
            <legend className="px-1 text-xs font-semibold text-blue-900">이미 측정한 소자</legend>
            <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={carry} onChange={() => setCarryPick(true)} data-testid="carry-on" />
              <span><b>새로 추가한 소자만 측정</b><span className="block text-xs text-ink-600">측정 #{preview!.from.index}의 소자 {preview!.carried}개 결과를 이어 쓴다 · 새로 측정 {preview!.toMeasure}개</span></span></label>
            <label className="flex items-start gap-2"><input type="radio" className="mt-1" checked={!carry} onChange={() => setCarryPick(false)} data-testid="carry-off" />
              <span><b>전체 다시 측정</b><span className="block text-xs text-ink-600">소자 {nDev}개 모두 (드리프트를 확인하거나 측정 조건을 바꿨을 때)</span></span></label>
          </fieldset>}
          {carry && preview!.toMeasure === 0 && <p className="rounded border border-ink-200 bg-ink-50 px-2 py-1 text-xs text-ink-700">새로 측정할 소자가 없다. ④ 새 레시피 계획에서 기판을 추가하거나, "전체 다시 측정"을 고른다.</p>}
          <Issues errors={errors} warnings={warnings} />
          {busy && <p className="rounded border border-blue-200 bg-blue-50 px-2 py-1 text-xs text-blue-900">여기서 바꾼 조건은 진행 중인 측정 #{active?.index}에는 섞이지 않고 다음 측정에 쓰인다.</p>}
          <Btn kind="primary" testId="start" className="w-full py-2.5 text-base" disabled={!!errors.length || !connected || busy || nJobs === 0} onClick={() => void start()}>▶ {carry ? `새 소자 ${preview!.toMeasure}개 측정 시작` : '측정 시작'}</Btn>
          {!connected && <p className="text-xs text-ink-500">먼저 위의 "모의 장비 연결"을 누른다.</p>}
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          {run ? <>
            <RunPanel run={run} jobs={jobs} runs={runs} onPick={setViewId} />
            <LiveTrace run={run} />
            <Tiles run={run} jobs={jobs} />
            {run.status === 'completed' && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-lab-300 bg-lab-50 px-4 py-3" data-testid="measure-done">
              <span className="flex-1 font-semibold text-lab-900">측정 #{run.index}이 끝났다. 소자 {new Set(jobs.map(j => j.arrayId + j.deviceId)).size}개의 τ{run.snapshot.carriedFromRunIndex ? ` (이어 쓴 ${new Set(jobs.filter(j => j.sourceJobId).map(j => j.arrayId + j.deviceId)).size}개 포함)` : ''}를 얻었다.</span>
              <Btn kind="primary" testId="to-results" onClick={() => set({ page: 'results' })}>③ 추가 판단 보기 →</Btn></div>}
            <LogPanel run={run} />
          </> : <Panel title="측정"><Empty>아직 측정하지 않았다. 왼쪽에서 조건을 정하고 측정을 시작한다.</Empty></Panel>}
        </div>
      </div>
    </div>
  );
}

function RunPanel({ run, jobs, runs, onPick }: { run: Run; jobs: MeasurementJob[]; runs: Run[]; onPick: (id: string) => void }) {
  const c = countJobs(jobs), live = useApp(s => s.live);
  const cur = jobs.find(j => j.status === 'running');
  const pct = c.total ? (c.finished / c.total) * 100 : 0;
  const s = run.status, busyOther = isLoopActive() && isLoopActive() !== run.id;
  const left = (c.pending + c.running) * jobSeconds(run.snapshot.settings.pulse);
  const sub = cur && run.snapshot.arrays.find(a => a.id === cur.arrayId)?.devices.find(d => d.id === cur.deviceId)?.substrateId;
  return (
    <Panel title={<span className="flex items-center gap-2">측정 #{run.index} <span className={`rounded px-1.5 py-0.5 text-xs font-semibold ${RUN_TONE[run.status]}`} data-testid="run-status">{RUN_LABEL[run.status]}</span></span>}
      right={runs.length > 1 && <select data-testid="run-select" className="rounded border border-lab-600 bg-lab-700 px-1.5 py-0.5 text-xs text-white" value={run.id} onChange={e => onPick(e.target.value)}>
        {[...runs].reverse().map(r => <option key={r.id} value={r.id}>측정 #{r.index} · {RUN_LABEL[r.status]} · {fmtClock(r.createdAt)}</option>)}</select>}>
      <div className="space-y-2" data-testid="progress">
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span data-testid="current-job" className="font-medium">{cur ? `기판 ${sub} · 소자 ${cur.deviceId} · 반복 ${cur.repeatIndex}` : s === 'completed' ? '모든 측정이 끝났다' : '측정 중인 소자 없음'}</span>
          <span className="tabular-nums"><b data-testid="progress-count">{c.finished} / {c.total}</b>{(s === 'running' || s === 'paused') && <span className="text-ink-500"> · 남은 시간 약 {fmtDur(left)}</span>}</span>
        </div>
        <div className="h-2.5 overflow-hidden rounded-full bg-ink-100" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}><div className="h-full rounded-full bg-accent-blue transition-all" style={{ width: `${pct}%` }} /></div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-600" data-testid="progress-chips">
          <span>완료 <b className="text-lab-800">{c.done}</b></span><span>적합 실패 <b className="text-violet-800">{c.fitFailed}</b></span><span>측정 실패 <b className="text-red-700">{c.failed}</b></span>
          <span>대기 <b>{c.pending}</b></span><span>중단 <b className="text-orange-700">{c.aborted}</b></span>
          {cur && live?.jobId === cur.id && <span className="tabular-nums">현재 파형 {(live.elapsedS).toFixed(2)} / {live.durationS.toFixed(2)} s</span>}
        </div>
        <div className="flex flex-wrap gap-2 pt-1">
          {s === 'running' && <Btn testId="pause" onClick={() => pauseRun(run.id)}>❚❚ 일시정지</Btn>}
          {s === 'paused' && <Btn testId="resume" kind="primary" onClick={() => resumeRun(run.id)}>▶ 재개</Btn>}
          {(s === 'running' || s === 'paused') && <Btn testId="abort" kind="danger" onClick={() => void abortRun(run.id)}>■ 중단</Btn>}
          {s === 'ready' && <Btn testId="start-ready" kind="primary" disabled={!!busyOther} onClick={() => void startRun(run.id)}>▶ 시작</Btn>}
          {(s === 'aborted' || s === 'interrupted') && <Btn testId="continue" kind="primary" disabled={!!busyOther} onClick={() => void continueRun(run.id)}>▶ 이어서 측정</Btn>}
          {c.failed > 0 && s !== 'running' && <Btn testId="retry" disabled={!!busyOther} onClick={() => void retryFailed(run.id)}>실패한 측정 다시 ({c.failed})</Btn>}
        </div>
        {s === 'interrupted' && <p className="text-xs text-orange-800">페이지를 다시 열어 측정이 끊겼다. 끊긴 측정은 '중단'으로 표시했고, 자동으로 이어지지 않았다.</p>}
      </div>
    </Panel>
  );
}

function LiveTrace({ run }: { run: Run }) {
  const live = useApp(s => s.live);
  if (!live || live.runId !== run.id || !live.y) return null;
  const p = run.snapshot.settings.pulse;
  return (
    <Panel title={`지금 기록 중인 파형 · ${live.jobId.split('|').slice(2, 3)[0]} 반복 ${live.jobId.split('|')[3]}`} right={<span className="rounded bg-orange-100 px-1.5 py-0.5 font-semibold text-orange-900">합성 데이터</span>}>
      <TraceChart traces={[{ label: '측정 중', color: '#2563c9', y: live.y, dtS: live.dtS, revealS: live.elapsedS }]} pulseOnS={p.preS} pulseOffS={p.preS + p.widthS} ampV={p.ampV} height={200} testId="live-trace" xMaxS={live.durationS} />
    </Panel>
  );
}

function Tiles({ run, jobs }: { run: Run; jobs: MeasurementJob[] }) {
  const [open, setOpen] = useState<{ a: string; d: string } | null>(null);
  const byDev = useMemo(() => { const m = new Map<string, MeasurementJob[]>(); for (const j of jobs) { const k = j.arrayId + '|' + j.deviceId; (m.get(k) ?? m.set(k, []).get(k)!).push(j); } return m; }, [jobs]);
  const rids = run.snapshot.recipes.map(r => r.id);
  const curArr = jobs.find(j => j.status === 'running')?.arrayId;
  const [tab, setTab] = useState(run.snapshot.settings.arrayIds[0]);
  useEffect(() => { if (curArr) setTab(curArr); }, [curArr]);
  useEffect(() => { if (!run.snapshot.settings.arrayIds.includes(tab)) setTab(run.snapshot.settings.arrayIds[0]); }, [run.id]);
  const arr = run.snapshot.arrays.find(a => a.id === tab)!;
  return (
    <Panel title="기판별 소자 상태" right={<div className="flex gap-1">{run.snapshot.settings.arrayIds.map(id => (
      <button key={id} data-testid={`tiles-tab-${id}`} onClick={() => setTab(id)} className={`rounded px-2 py-0.5 ${id === tab ? 'bg-white text-lab-800' : 'bg-lab-600 text-white hover:bg-lab-500'}`}>{run.snapshot.arrays.find(a => a.id === id)?.name}</button>))}</div>}>
      <div className="space-y-3" data-testid="tiles">
        {arr.substrates.map(s => { const devs = arr.devices.filter(d => d.substrateId === s.id); return (
          <div key={s.id} data-testid={`sub-${s.id}`}>
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-ink-700"><span className="h-2.5 w-2.5 rounded-full" style={{ background: recipeColor(rids, s.recipeId) }} />기판 {s.id} · 레시피 {s.recipeId} · 소자 {devs.length}개{(s.batch ?? 1) > 1 && <Tag tone="blue">배치 {s.batch}</Tag>}</div>
            <div className="flex flex-wrap gap-1.5">{devs.map(d => { const js = byDev.get(arr.id + '|' + d.id) ?? [], k = deviceState(js, d.included), done = js.filter(j => j.status === 'done').length; return (
              <button key={d.id} data-testid={`tile-${d.id}`} data-state={k} disabled={!js.length} title={`${d.id} · ${LEGEND.find(x => x[0] === k)?.[1]}${d.memo ? ` · ${d.memo}` : ''}`} onClick={() => setOpen({ a: arr.id, d: d.id })}
                className={`w-14 rounded-md border px-1 py-1 text-center text-xs font-semibold tabular-nums disabled:cursor-default ${TILE[k]}`}>
                {d.id.split('-').pop()}<span className="block text-[10px] font-normal opacity-80">{d.included ? `${done}/${js.length || run.snapshot.settings.repeats}` : '제외'}</span></button>); })}</div>
          </div>); })}
        <ul className="flex flex-wrap gap-x-3 gap-y-1 border-t border-ink-100 pt-2 text-xs text-ink-600">{LEGEND.map(([k, l]) => <li key={k} className="flex items-center gap-1"><span className={`inline-block h-3 w-4 rounded border ${TILE[k].replace('animate-pulse', '')}`} />{l}</li>)}</ul>
        <p className="text-xs text-ink-500">타일 아래 숫자 = 끝난 반복 / 전체 반복. 측정한 소자를 누르면 반복 파형과 적합 곡선을 본다.</p>
      </div>
      {open && <DeviceModal run={run} arrayId={open.a} deviceId={open.d} onClose={() => setOpen(null)} />}
    </Panel>
  );
}

function LogPanel({ run }: { run: Run }) {
  const [onlyIssues, setOnly] = useState(false);
  const rows = run.log.filter(l => !onlyIssues || l.level === 'warn' || l.level === 'error').slice(-300).reverse();
  const dot = { info: 'bg-accent-blue', ok: 'bg-lab-500', warn: 'bg-amber-500', error: 'bg-red-600' };
  return (
    <details className="rounded-lg border border-ink-200 bg-white">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">측정 기록 (로그 {run.log.length}줄)</summary>
      <div className="border-t border-ink-100">
        <label className="flex items-center gap-1 px-4 py-1.5 text-xs text-ink-600"><input type="checkbox" checked={onlyIssues} onChange={e => setOnly(e.target.checked)} />경고·오류만</label>
        <ol className="max-h-56 overflow-y-auto font-mono text-xs" data-testid="log">
          {rows.map((l, i) => <li key={i} className="flex gap-3 border-t border-ink-100 px-4 py-1.5"><span className="shrink-0 text-ink-500">[{fmtClock(l.t)}]</span>
            <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${dot[l.level]}`} aria-hidden /><span className="sr-only">{l.level}</span><span className="break-words font-sans">{l.msg}</span></li>)}
        </ol></div>
    </details>
  );
}
