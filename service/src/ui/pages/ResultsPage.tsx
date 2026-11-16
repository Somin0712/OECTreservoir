// ③ 결과: 요약 → 시간상수 분포(모든 소자) → 기판별 τ → 모든 소자 표 → Reservoir Computing 성능(시뮬레이션) → 내보내기 → 다음 단계
import { useMemo, useState } from 'react';
import { useApp, settingsFor, deleteRunRecord } from '../../store/app';
import { dropBenchFor, useBench } from '../../bench/runner';
import { carryPreview } from '../../run/controller';
import * as DB from '../../store/db';
import type { ArraySummary, Run } from '../../domain/types';
import { summarize, median } from '../../core/analysis';
import { trueTauS } from '../../core/generate';
import { Panel, Btn, Tag, Empty, inputCls, Synthetic } from '../components/ui';
import { TauStrip, RepeatChart } from '../charts/charts';
import { useExperiment, useJobs, useRunsOf, stripData } from '../hooks';
import { fmtMs, fmtPct, fmtX, RUN_LABEL, RUN_TONE, recipeColor, fmtTime } from '../format';
import { StepHead } from './PreparePage';
import { DeviceModal } from '../sections/DeviceModal';
import { MeasuredPerformance, useEvalsFor, DEFAULT_RC, pm } from '../sections/Performance';
import { download, experimentJson, tracesCsv, fitsCsv, deviceCsv, summaryCsv, logText } from '../../export/export';
import { useRc } from '../../store/rc';
import { RC_VERSION } from '../../rc/rc';
import { DecisionPanel } from '../sections/Decision';

const STATE_LABEL: Record<string, string> = { valid: '유효', fit_failed: '적합 실패', measure_failed: '측정 실패', unmeasured: '미측정', excluded: '측정 제외' };
const STATE_CLS: Record<string, string> = { valid: 'text-lab-800', fit_failed: 'text-violet-800', measure_failed: 'text-red-700', unmeasured: 'text-ink-500', excluded: 'text-ink-400' };

export default function ResultsPage() {
  const exp = useExperiment()!;
  const runs = useRunsOf(exp.id);
  const set = useApp(s => s.set);
  const [runId, setRunId] = useState<string | null>(null);
  const run: Run | null = runs.find(r => r.id === runId) ?? [...runs].reverse().find(r => r.status === 'completed') ?? runs[runs.length - 1] ?? null;
  const jobs = useJobs(run?.id);
  const sums = useMemo(() => run ? run.snapshot.settings.arrayIds.map(a => summarize(run, jobs, a)) : [], [run, jobs]);
  const [open, setOpen] = useState<{ a: string; d: string } | null>(null);
  const evals = useEvalsFor(run, exp.id);
  if (!run) return <div className="space-y-4"><StepHead n={3} title="추가 판단" text="τ 측정이 끝나면 여기서 레시피를 더 만들지 판단한다." /><Empty>아직 측정하지 않았다. <button className="text-lab-700 underline" onClick={() => set({ page: 'measure' })}>② 측정으로</button></Empty></div>;
  const data = stripData(sums.map(s => ({ run, summary: s, label: run.snapshot.arrays.find(a => a.id === s.arrayId)!.name })));
  const pick = (a: string, d: string) => setOpen({ a, d });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <StepHead n={3} title="추가 판단" text="측정한 τ로 '레시피를 하나 더 만들어야 하나'를 판단한다. 성능(기억 용량 MC·예측 오차 NARMA10)은 실제로 잰 값이 아니라 측정한 τ로 계산한 예상값이다." />
        <div className="flex flex-wrap items-center gap-2">
          {runs.length > 1 && <select data-testid="res-run" className={`${inputCls} w-auto`} value={run.id} onChange={e => setRunId(e.target.value)}>
            {[...runs].reverse().map(r => <option key={r.id} value={r.id}>측정 #{r.index} · {RUN_LABEL[r.status]} · {fmtTime(r.createdAt)}</option>)}</select>}
          <DeleteRun run={run} later={runs.filter(r => r.createdAt > run.createdAt && r.snapshot.carriedFromRunIndex != null).length} onDone={() => setRunId(null)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded px-1.5 py-0.5 font-semibold ${RUN_TONE[run.status]}`}>측정 #{run.index} {RUN_LABEL[run.status]}</span>
        {sums.some(s => s.partial) ? <Tag tone="amber" testId="res-partial">부분 결과 · 아직 측정하지 않은 소자가 있다</Tag> : <Tag tone="green" testId="res-final">최종 결과</Tag>}
        <Synthetic />
        {run.snapshot.carriedFromRunIndex && <Tag tone="blue" testId="res-carried">측정 #{run.snapshot.carriedFromRunIndex} 결과 이어 씀 · 새 기판만 측정</Tag>}
        <span className="text-ink-500" data-testid="res-conditions">측정 조건: V_G {run.snapshot.settings.pulse.ampV ?? '—'} V · V_D {run.snapshot.settings.pulse.vdV ?? -0.5} V · 펄스 {+(run.snapshot.settings.pulse.widthS * 1e3).toFixed(3)} ms · 완화 기록 {+(run.snapshot.settings.pulse.relaxS * 1e3).toFixed(3)} ms · 반복 {run.snapshot.settings.repeats}회</span>
      </div>

      {(() => { const pv = carryPreview(settingsFor(exp.id)); return pv && pv.from.id === run.id && pv.toMeasure > 0 && pv.carried > 0 ? <div className="flex flex-wrap items-center gap-3 rounded-lg border-2 border-blue-300 bg-blue-50 px-4 py-2.5 text-sm" data-testid="res-pending-new">
        <span className="flex-1 text-blue-950">이 결과 뒤에 추가한 소자 {pv.toMeasure}개가 아직 측정 전이다. 아래 판단은 추가 전 기준이다.</span>
        <Btn kind="primary" onClick={() => set({ page: 'measure' })}>② 새 소자 측정하기 →</Btn></div> : null; })()}
      {run.status === 'completed' && <DecisionPanel run={run} sums={sums} mcBy={Object.fromEntries(sums.map(s => [s.arrayId, evals.find(e => e.arrayId === s.arrayId && e.noisePct === DEFAULT_RC.noisePct && e.seeds === DEFAULT_RC.seeds)?.point.mc.mean]))} />}

      <h2 className="pt-2 text-base font-semibold text-ink-700">자세한 결과</h2>

      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3" data-testid="res-summary">
        {sums.map(s => <SummaryCard key={s.arrayId} run={run} s={s} mc={evals.find(e => e.arrayId === s.arrayId && e.noisePct === DEFAULT_RC.noisePct && e.seeds === DEFAULT_RC.seeds)?.point} />)}
      </div>

      <Panel title="시간상수 분포 (모든 소자, 로그 축)" right={<span>점 = 소자 하나 · 누르면 파형</span>}>
        {data.points.length ? <TauStrip {...data} testId="res-strip" onPick={(d, row) => pick(sums[row].arrayId, d)} /> : <Empty>유효한 τ가 없다.</Empty>}
        <p className="mt-1 text-xs text-ink-500">색 = 레시피(기판). 주황 띠 = 어레이마다 따로 계산한 최대 빈틈(τ를 크기순으로 놓았을 때 이웃 두 소자 τ의 비율이 가장 큰 곳). 세로 흩어짐은 겹침을 피하려는 것일 뿐이다. 서로 다른 어레이는 합쳐 계산하지 않는다.</p>
      </Panel>

      <SubstrateTable run={run} sums={sums} />
      <AllDevices run={run} sums={sums} onPick={pick} />

      <Panel title="예상 성능 (측정한 τ로 계산한 값)"><MeasuredPerformance run={run} expId={exp.id} /></Panel>

      <ExportRow run={run} />
      <DemoTruth run={run} sums={sums} />
      {open && <DeviceModal run={run} arrayId={open.a} deviceId={open.d} onClose={() => setOpen(null)} />}
    </div>
  );
}

function SummaryCard({ run, s, mc }: { run: Run; s: ArraySummary; mc?: { mc: { mean: number; ci: number | null }; narma: { mean: number; ci: number | null } } }) {
  const arr = run.snapshot.arrays.find(a => a.id === s.arrayId)!;
  const valid = s.devices.filter(d => d.state === 'valid').map(d => d.tauS!);
  const failed = s.counts.fitFailed + s.counts.measureFailed;
  const usedR = [...new Set(s.devices.filter(d => d.included).map(d => d.recipeId))];
  const emptyR = usedR.filter(id => !s.devices.some(d => d.recipeId === id && d.state === 'valid'));
  const Row = ({ k, v, sub, t }: { k: string; v: React.ReactNode; sub?: React.ReactNode; t?: string }) =>
    <div className="flex items-baseline justify-between gap-3 border-t border-ink-100 py-1.5"><span className="text-sm text-ink-600">{k}</span><span className="text-right"><b className="tabular-nums" data-testid={t}>{v}</b>{sub && <span className="block text-xs text-ink-500">{sub}</span>}</span></div>;
  return (
    <section className="rounded-lg border border-ink-200 bg-white p-4 shadow-sm" data-testid={`card-${s.arrayId}`}>
      <h2 className="text-lg font-semibold">{arr.name}</h2>
      <p className="mb-2 text-xs text-ink-500">기판 {arr.substrates.length}장 · 레시피 {usedR.length}종 · {arr.substrates.map(x => `${x.recipeId} ${arr.devices.filter(d => d.substrateId === x.id).length}`).join(' / ')}개</p>
      <Row k="유효 소자" v={`${s.counts.valid} / ${s.counts.included}`} sub={[s.counts.devices - s.counts.included ? `측정 제외 ${s.counts.devices - s.counts.included}` : '', failed ? `실패 ${failed}` : '', s.counts.unmeasured ? `미측정 ${s.counts.unmeasured}` : ''].filter(Boolean).join(' · ') || undefined} />
      <Row k="τ 범위" v={valid.length ? `${fmtMs(Math.min(...valid))} – ${fmtMs(Math.max(...valid))}` : '—'} sub={valid.length ? `${fmtX(s.gap.rangeRatio)}` : undefined} />
      <Row k="최대 빈틈" t={`gap-${s.arrayId}`} v={s.gap.computable ? fmtX(s.gap.ratio) : '계산 불가'} sub={s.gap.lo && s.gap.hi ? `${s.gap.lo.deviceId} ${fmtMs(s.gap.lo.tauS)} ↔ ${s.gap.hi.deviceId} ${fmtMs(s.gap.hi.tauS)}` : s.gap.reason} />
      <Row k="같은 레시피 안 τ 차이" v={fmtPct(s.betweenDeviceCv)} sub={`같은 소자를 반복해 잰 차이 ${fmtPct(s.repeatCvMedian)}`} />
      <Row k="예상 기억 용량 (MC)" t={`mc-${s.arrayId}`} v={mc ? pm(mc.mc.mean, mc.mc.ci) : '계산 중…'} sub="측정한 τ로 계산 · 클수록 좋음" />
      <Row k="예상 예측 오차 (NARMA10)" t={`narma-${s.arrayId}`} v={mc ? pm(mc.narma.mean, mc.narma.ci, 3) : '계산 중…'} sub="측정한 τ로 계산 · 작을수록 좋음" />
      {(failed > 0 || emptyR.length > 0) && <p className="mt-2 rounded border border-amber-300 bg-amber-50 px-2 py-1.5 text-xs text-amber-900" data-testid={`warn-${s.arrayId}`}>
        실패한 소자 {failed}개를 빼고 계산했다.{emptyR.length > 0 && <> 레시피 <b>{emptyR.join(', ')}</b>에 유효 소자가 없어 그 τ 대역이 통째로 빠졌다.</>} 빈틈·성능을 최종값으로 보지 않는다.</p>}
      {s.counts.valid < 2 && <p className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1.5 text-xs text-red-800">유효 소자가 2개 미만이라 분포·빈틈을 계산하지 않는다.</p>}
    </section>
  );
}

function SubstrateTable({ run, sums }: { run: Run; sums: ArraySummary[] }) {
  const rids = run.snapshot.recipes.map(r => r.id);
  return (
    <Panel title="기판(레시피)별 τ" bodyClass="p-0">
      <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="res-substrates">
        <thead className="whitespace-nowrap bg-ink-50 text-left text-xs text-ink-500"><tr><th className="px-3 py-2">어레이</th><th>기판</th><th>레시피</th><th>소자</th><th>유효</th><th>평균 τ</th><th>표준편차</th><th>소자 간 편차</th><th className="pr-3">범위</th></tr></thead>
        <tbody className="divide-y divide-ink-100 whitespace-nowrap">{sums.flatMap(s => { const arr = run.snapshot.arrays.find(a => a.id === s.arrayId)!; return arr.substrates.map((sub, i) => {
          const devs = s.devices.filter(d => arr.devices.find(x => x.id === d.deviceId)?.substrateId === sub.id);
          const t = devs.filter(d => d.state === 'valid').map(d => d.tauS!), m = t.length ? t.reduce((a, b) => a + b, 0) / t.length : null;
          const sd = t.length > 1 ? Math.sqrt(t.reduce((a, v) => a + (v - m!) ** 2, 0) / (t.length - 1)) : null;
          const r = run.snapshot.recipes.find(x => x.id === sub.recipeId);
          return <tr key={sub.id}><td className="px-3 py-1.5">{i === 0 ? arr.name : ''}</td><td className="font-medium">{sub.id}</td>
            <td><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full" style={{ background: recipeColor(rids, sub.recipeId) }} />{sub.recipeId} {r?.name}</td>
            <td>{devs.length}</td><td>{t.length}</td><td className="tabular-nums">{fmtMs(m)}</td><td className="tabular-nums">{fmtMs(sd)}</td><td className="tabular-nums">{fmtPct(sd != null && m ? sd / m : null)}</td>
            <td className="pr-3 text-xs tabular-nums">{t.length ? `${fmtMs(Math.min(...t))} – ${fmtMs(Math.max(...t))}` : '—'}</td></tr>; }); })}</tbody></table></div>
    </Panel>
  );
}

function AllDevices({ run, sums, onPick }: { run: Run; sums: ArraySummary[]; onPick: (a: string, d: string) => void }) {
  const [tab, setTab] = useState(sums[0]?.arrayId);
  const s = sums.find(x => x.arrayId === tab) ?? sums[0];
  if (!s) return null;
  const arr = run.snapshot.arrays.find(a => a.id === s.arrayId)!;
  const rids = run.snapshot.recipes.map(r => r.id);
  const reps = run.snapshot.settings.repeats;
  return (
    <Panel title="모든 소자" right={<div className="flex gap-1">{sums.map(x => <button key={x.arrayId} data-testid={`dev-tab-${x.arrayId}`} onClick={() => setTab(x.arrayId)} className={`rounded px-2 py-0.5 ${x.arrayId === s.arrayId ? 'bg-white text-lab-800' : 'bg-lab-600 text-white hover:bg-lab-500'}`}>{run.snapshot.arrays.find(a => a.id === x.arrayId)?.name}</button>)}</div>}>
      <RepeatChart devices={s.devices.filter(d => d.repeatTausS.length).map(d => ({ id: d.deviceId, color: recipeColor(rids, d.recipeId), repeats: d.repeatTausS, median: d.tauS }))} height={230} testId="res-repeat" />
      <p className="mb-3 text-xs text-ink-500">작은 회색 점 = 반복 측정 하나, 마름모 = 그 소자의 τ(반복 중앙값). 반복값을 따로 소자로 세지 않는다.</p>
      <div className="max-h-[420px] overflow-auto"><table className="w-full text-sm" data-testid="res-devices">
        <thead className="sticky top-0 whitespace-nowrap bg-ink-50 text-left text-xs text-ink-500"><tr><th className="px-3 py-2">기판</th><th>소자</th><th>상태</th>{Array.from({ length: reps }, (_, i) => <th key={i}>반복 {i + 1}</th>)}<th>소자 τ (중앙값)</th><th>반복 변동</th><th className="pr-3"></th></tr></thead>
        <tbody className="divide-y divide-ink-100 whitespace-nowrap">{arr.substrates.flatMap(sub => s.devices.filter(d => arr.devices.find(x => x.id === d.deviceId)?.substrateId === sub.id).map((d, i) => (
          <tr key={d.deviceId} className={d.included ? '' : 'text-ink-400'}>
            <td className="px-3 py-1">{i === 0 && <span className="flex items-center gap-1.5 font-medium"><span className="h-2.5 w-2.5 rounded-full" style={{ background: recipeColor(rids, sub.recipeId) }} />{sub.id}</span>}</td>
            <td className="font-medium">{d.deviceId}</td><td className={STATE_CLS[d.state]}>{STATE_LABEL[d.state]}</td>
            {Array.from({ length: reps }, (_, k) => <td key={k} className="tabular-nums text-ink-600">{d.repeatTausS[k] != null ? (d.repeatTausS[k] * 1e3).toPrecision(3) : '—'}</td>)}
            <td className="tabular-nums font-semibold">{fmtMs(d.tauS)}</td><td className="tabular-nums">{fmtPct(d.repeatCv)}</td>
            <td className="pr-3">{d.included && d.state !== 'unmeasured' && <button className="text-xs text-lab-700 underline" data-testid={`wave-${d.deviceId}`} onClick={() => onPick(s.arrayId, d.deviceId)}>파형</button>}</td></tr>)))}</tbody></table></div>
      <p className="mt-1 text-xs text-ink-500">반복 열은 유효한 반복의 τ(ms)다. 적합에 실패한 반복은 빠진다.</p>
    </Panel>
  );
}

function ExportRow({ run }: { run: Run }) {
  const exp = useExperiment()!;
  const jobs = useJobs(run.id);
  const set = useApp(s => s.set);
  const rcEvals = useRc(s => s.evals[exp.id]) ?? [], rcSweep = useRc(s => s.sweeps[exp.id]) ?? null;
  const base = `oect-lab_demo_${exp.id.replace(/[^A-Za-z0-9_-]+/g, '_')}_run${run.index}`;
  const files: [string, string, () => Promise<void> | void][] = [
    ['json', '실험·측정 조건 (JSON)', () => download(`${base}_experiment.json`, experimentJson(exp, run), 'application/json;charset=utf-8')],
    ['fits', '반복별 τ 적합 (CSV)', () => download(`${base}_fits.csv`, fitsCsv(exp, run, jobs))],
    ['devices', '소자별 τ (CSV)', () => download(`${base}_devices.csv`, deviceCsv(exp, run, jobs))],
    ['summary', '어레이 요약 (CSV)', () => download(`${base}_summary.csv`, summaryCsv(exp, run, jobs))],
    ['raw', '원시 파형 (CSV)', async () => { const ids = [...new Set([run.id, ...jobs.flatMap(j => j.sourceJobId ? [j.sourceJobId.split('|')[0]] : [])])]; download(`${base}_raw_traces.csv`, tracesCsv(exp, run, jobs, (await Promise.all(ids.map(id => DB.loadTraces(id)))).flat())); }],
    ['rc', '성능 시뮬레이션 (JSON)', () => download(`oect-lab_demo_${exp.id.replace(/[^A-Za-z0-9_-]+/g, '_')}_rc_simulation.json`, JSON.stringify({ demo: true, kind: 'simulation (not measured performance)', engine: RC_VERSION,
      units: { mc: 'sum of R² over delays 1–20', narma10: 'NRMSE', readout_noise_pct: '% of reference output SD', tau: 's' }, experiment_id: exp.id, measured_tau_evaluations: rcEvals, design_sweep: rcSweep }, null, 2), 'application/json;charset=utf-8')],
    ['log', '측정 로그 (TXT)', () => download(`${base}_log.txt`, logText(exp, run), 'text/plain;charset=utf-8')],
  ];
  return (
    <Panel title="결과 파일 내려받기">
      <div className="flex flex-wrap gap-2">{files.map(([k, l, go]) => <Btn key={k} testId={`ex-${k}`} onClick={() => void Promise.resolve(go()).then(() => set({ toast: `${l} 저장` }))}>{l}</Btn>)}</div>
      <p className="mt-2 text-xs text-ink-500">모든 파일에 demo=true, 실험·측정 ID, 기판·소자 ID, 시드, 단위, 방법 버전, 적합 상태를 기록한다. CSV는 엑셀에서 한글이 그대로 열린다.</p>
    </Panel>
  );
}

function DemoTruth({ run, sums }: { run: Run; sums: ArraySummary[] }) {
  const [open, setOpen] = useState(false);
  const rows = useMemo(() => open ? sums.flatMap(s => s.devices.filter(d => d.included).map(d => {
    const r = run.snapshot.recipes.find(x => x.id === d.recipeId)!, t = trueTauS(run.snapshot.experimentSeed, s.arrayId, d.deviceId, r);
    return { a: s.arrayId, d, t, err: d.tauS != null ? d.tauS / t - 1 : null };
  })) : [], [open, sums, run]);
  const errs = rows.flatMap(r => r.err != null ? [Math.abs(r.err)] : []);
  return (
    <section className="rounded-lg border border-dashed border-orange-300 bg-orange-50/60">
      <button data-testid="demo-truth" onClick={() => setOpen(!open)} className="flex w-full items-center justify-between px-4 py-2.5 text-left text-sm font-semibold text-orange-900">
        <span>데모 검증 · 모의 장비가 쓴 τ와 측정으로 추정한 τ 비교</span><span>{open ? '접기 ▲' : '펼치기 ▼'}</span></button>
      {open && <div className="border-t border-orange-200 px-4 py-3 text-sm">
        <p className="mb-2 text-xs text-orange-900">실제 장비에서는 알 수 없는 값이다. 측정·적합이 맞게 동작하는지 확인하는 용도로만 보여 주고, 결과 계산에는 쓰지 않는다.</p>
        <p className="mb-2">추정 오차 |τ_est/τ_true − 1| 중앙값 <b data-testid="truth-err">{fmtPct(median(errs), 2)}</b> · 최대 {fmtPct(errs.length ? Math.max(...errs) : null, 2)} · 소자 {errs.length}개</p>
        <div className="max-h-64 overflow-auto"><table className="w-full text-xs"><thead className="sticky top-0 bg-orange-50 text-left text-ink-500"><tr><th>소자</th><th>레시피</th><th>모의 장비 τ</th><th>측정 τ</th><th>상대 오차</th></tr></thead>
          <tbody>{rows.map(({ a, d, t, err }) => <tr key={a + d.deviceId} className="border-t border-orange-100"><td className="py-0.5">{d.deviceId}</td><td>{d.recipeId}</td><td className="tabular-nums">{fmtMs(t, 4)}</td><td className="tabular-nums">{fmtMs(d.tauS, 4)}</td><td className="tabular-nums">{err == null ? '—' : `${(err * 100).toFixed(2)}%`}</td></tr>)}</tbody></table></div>
      </div>}
    </section>
  );
}

// 측정 기록 하나 지우기 (확인 한 번 더). 뒤 측정이 이어 쓴 결과는 지워지지 않는다.
function DeleteRun({ run, later, onDone }: { run: Run; later: number; onDone: () => void }) {
  const [ask, setAsk] = useState(false), [err, setErr] = useState<string | null>(null);
  const benchBusy = useBench(b => (b.status === 'running' || b.status === 'paused') && b.expId === run.experimentId && b.runIndex === run.index);
  const live = run.status === 'running' || run.status === 'paused' || benchBusy;
  if (!ask) return <Btn kind="ghost" className="text-xs !text-ink-500 hover:!text-red-700" testId="res-delete" disabled={live} title={live ? '진행 중에는 지울 수 없다' : ''} onClick={() => { setErr(null); setAsk(true); }}>이 측정 기록 삭제</Btn>;
  const go = async () => {
    const e = await deleteRunRecord(run.id);
    if (e) { setErr(e); return; }
    dropBenchFor(run.experimentId, run.index); setAsk(false); onDone();
  };
  return (
    <div className="flex w-full flex-wrap items-center gap-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm sm:w-auto" data-testid="res-delete-confirm">
      <span className="min-w-0 flex-1 text-red-900">측정 #{run.index}의 τ·파형·로그와 실제 성능 확인 결과를 지운다.{later ? ' 뒤 측정이 이어 쓴 결과는 그대로 남는다.' : ''} 되돌릴 수 없다.{err && <b className="block">{err}</b>}</span>
      <Btn kind="danger" testId="res-delete-ok" onClick={() => void go()}>삭제</Btn>
      <Btn kind="ghost" onClick={() => setAsk(false)}>취소</Btn>
    </div>);
}
