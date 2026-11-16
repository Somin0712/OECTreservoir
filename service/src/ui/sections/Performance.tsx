// Reservoir Computing 성능 시뮬레이션 화면 조각 (결과 화면: 측정 τ 평가 / 다음 실험 화면: 설계 탐색)
import { useEffect, useMemo, useRef, useState } from 'react';
import { useApp, getJobs } from '../../store/app';
import { useRc, addEval, setSweep, type MeasuredEval } from '../../store/rc';
import { summarize } from '../../core/analysis';
import { rcMeasured, rcSweep } from '../../rc/client';
import { RC_VERSION, diffInterval, type Design, type SweepResult } from '../../rc/rc';
import type { Run } from '../../domain/types';
import { Btn, Tag, Field, NumInput, inputCls, Stat } from '../components/ui';
import { CiLine, McBars } from '../charts/charts';
import { fmtMs, fmtPct, fmtX } from '../format';

const f3 = (v: number | null | undefined) => v == null || !isFinite(v) ? '—' : v.toFixed(3);
export const pm = (m: number, c: number | null, d = 2) => `${m.toFixed(d)}${c != null ? ` ± ${c.toFixed(d)}` : ''}`;
const parseList = (s: string, scale = 1) => [...new Set(s.split(/[,\s]+/).map(Number).filter(v => isFinite(v) && v >= 0).map(v => +(v * scale).toFixed(6)))].sort((a, b) => a - b);
export const DEFAULT_RC = { noisePct: 1, seeds: 5 };

// 측정한 어레이를 재현한 기준 설계: 레시피별 유효 소자 수와 측정한 레시피 평균 τ, 측정한 소자 간 편차
export function arrayBase(run: Run, arrayId: string) {
  const s = summarize(run, getJobs(run.id), arrayId);
  const recs = s.recipes.filter(r => r.n > 0 && r.meanS != null).sort((a, b) => a.meanS! - b.meanS!);
  const design: Design | null = recs.length ? {
    N: recs.reduce((t, r) => t + r.n, 0), G: recs.length, cv: +(s.betweenDeviceCv ?? 0.1).toFixed(3),
    loS: recs[0].meanS!, hiS: recs[recs.length - 1].meanS!, counts: recs.map(r => r.n), centersS: recs.map(r => r.meanS!),
  } : null;
  return { s, design, arr: run.snapshot.arrays.find(a => a.id === arrayId)! };
}

const evalKey = (run: Run, a: string, noise: number, seeds: number) => `${run.id}|${a}|${noise}|${seeds}`;

async function computeEvals(run: Run, expId: string, arrays: string[], noise: number, seeds: number) {
  for (const a of arrays) {
    const { s, arr } = arrayBase(run, a);
    const taus = s.devices.filter(d => d.state === 'valid').map(d => d.tauS!);
    if (taus.length < 2) continue;
    const label = `${arr.name} 성능 계산`;
    useRc.getState().set({ busy: { label, progress: 0 } });
    try {
      const point = await rcMeasured(taus, noise, seeds, run.index * 100 + a.charCodeAt(0), f => useRc.getState().set({ busy: { label, progress: f } }));
      addEval({ key: evalKey(run, a, noise, seeds), experimentId: expId, runId: run.id, runIndex: run.index, arrayId: a, arrayName: arr.name, noisePct: noise, seeds,
        nValid: taus.length, nIncluded: s.counts.included, recipes: [...new Set(s.devices.filter(d => d.included).map(d => d.recipeId))], partial: s.partial,
        failedExcluded: s.counts.fitFailed + s.counts.measureFailed, betweenDeviceCv: s.betweenDeviceCv, loTargetS: 0, hiTargetS: 0, point, version: RC_VERSION, createdAt: Date.now() });
    } catch (e) { useApp.getState().set({ toast: `성능 계산 실패: ${(e as Error).message}` }); }
  }
  useRc.getState().set({ busy: null });
}

export function useEvalsFor(run: Run | null, expId: string) {
  const all = useRc(s => s.evals[expId]);
  return useMemo(() => (all ?? []).filter(e => run && e.runId === run.id), [all, run]);
}

// 결과 화면: 실행이 끝나 있으면 기본 조건(판독 노이즈 1%, 시드 5)으로 자동 계산한다
export function MeasuredPerformance({ run, expId }: { run: Run; expId: string }) {
  const evals = useEvalsFor(run, expId);
  const busy = useRc(s => s.busy);
  const [noise, setNoise] = useState(DEFAULT_RC.noisePct), [seeds, setSeeds] = useState(DEFAULT_RC.seeds);
  const arrays = run.snapshot.settings.arrayIds;
  const done = run.status === 'completed';
  const tried = useRef<string | null>(null);     // 실행마다 자동 계산은 한 번만 (실패해도 반복하지 않음)
  useEffect(() => {
    if (!done || busy || tried.current === run.id) return;     // 다른 계산이 끝나기를 기다린다
    const missing = arrays.filter(a => !evals.some(e => e.arrayId === a && e.noisePct === DEFAULT_RC.noisePct && e.seeds === DEFAULT_RC.seeds));
    tried.current = run.id;
    if (missing.length) void computeEvals(run, expId, missing, DEFAULT_RC.noisePct, DEFAULT_RC.seeds);
  }, [run.id, done, busy]);
  const shown = [...evals].sort((a, b) => a.noisePct - b.noisePct || a.arrayId.localeCompare(b.arrayId));
  return (
    <div className="space-y-3" data-testid="perf">
      <p className="rounded-md border border-orange-200 bg-orange-50 px-3 py-2 text-sm text-orange-950">
        <b>실제로 잰 성능이 아니다.</b> τ만 쟀으므로, 측정한 τ를 연구와 같은 OECT 모델에 넣어 기억 용량(MC)과 예측 오차(NARMA10)를 계산했다. 실제로 재 보려면 ⑤ 실제 성능 확인(선택). ± 는 계산 {DEFAULT_RC.seeds}회의 95% 범위.</p>
      {!done && <p className="text-sm text-ink-500">측정이 끝나면 자동으로 계산한다.</p>}
      {busy && <Busy />}
      {shown.length > 0 && <div className="grid gap-3 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
        <McBars labels={shown.map(e => `${e.arrayName}${e.noisePct !== DEFAULT_RC.noisePct ? ` · ${e.noisePct}%` : ''}`)} mc={shown.map(e => e.point.mc.mean)} ci={shown.map(e => e.point.mc.ci)} ideal={shown.map(e => e.point.mcIdeal.mean)} testId="rc-bars" />
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="rc-table">
          <thead className="whitespace-nowrap bg-ink-50 text-left text-xs text-ink-500"><tr><th className="px-2 py-1.5">어레이</th><th>유효 소자</th><th>기억 용량 MC ↑</th><th title="같은 소자 수로 같은 τ 범위를 고르게 채웠을 때">τ를 고르게 채웠다면</th><th>비율</th><th className="pr-2">예측 오차 NARMA10 ↓</th></tr></thead>
          <tbody className="divide-y divide-ink-100 whitespace-nowrap">{shown.map(e => <tr key={e.key}>
            <td className="px-2 py-1.5">{e.arrayName}{e.noisePct !== DEFAULT_RC.noisePct && <span className="text-xs text-ink-500"> · 노이즈 {e.noisePct}%</span>}{e.failedExcluded > 0 && <> <Tag tone="amber">실패 {e.failedExcluded} 제외</Tag></>}</td>
            <td>{e.nValid}</td><td className="font-semibold">{pm(e.point.mc.mean, e.point.mc.ci)}</td><td>{e.point.mcIdeal.mean.toFixed(2)}</td><td>{f3(e.point.ratio.mean)}</td>
            <td className="pr-2">{pm(e.point.narma.mean, e.point.narma.ci, 3)}</td></tr>)}</tbody></table>
          <p className="mt-1 text-xs text-ink-500">비율 = 지금 MC ÷ 같은 τ 범위를 고르게 채웠다면의 MC. 1에 가까울수록 빈 곳 없이 고르게 채운 것이다.</p></div>
      </div>}
      <details className="text-sm"><summary className="cursor-pointer text-ink-600">계산 조건 바꾸기 (연구용)</summary>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <div className="w-64"><Field label="출력 노이즈" hint="계산할 때 출력에 더하는 노이즈 (τ 측정 노이즈와 별개)"><NumInput value={noise} min={0} max={10} step={0.5} onChange={setNoise} suffix="%" /></Field></div>
          <div className="w-48"><Field label="반복 계산 횟수"><NumInput value={seeds} min={2} max={20} step={1} onChange={v => setSeeds(Math.round(v))} /></Field></div>
          <Btn testId="rc-eval" disabled={!!busy || !done || !(noise >= 0) || !(seeds >= 2)} onClick={() => void computeEvals(run, expId, arrays, noise, seeds)}>계산</Btn>
        </div></details>
    </div>
  );
}

export function Busy() {
  const busy = useRc(s => s.busy); if (!busy) return null;
  return <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="rc-busy">{busy.label} · {Math.round(busy.progress * 100)}%
    <div className="mt-1 h-1.5 overflow-hidden rounded bg-blue-100"><div className="h-full bg-accent-blue" style={{ width: `${busy.progress * 100}%` }} /></div></div>;
}

// ── 다음 실험 화면: 설계 탐색 ──
export function SweepSection({ run, expId }: { run: Run; expId: string }) {
  const set = useApp(s => s.set);
  const sweepRes = useRc(s => s.sweeps[expId]) ?? null;
  const busy = useRc(s => s.busy);
  const arrays = run.snapshot.settings.arrayIds;
  const [src, setSrc] = useState(sweepRes?.request.sourceArrayId && arrays.includes(sweepRes.request.sourceArrayId) ? sweepRes.request.sourceArrayId : arrays[0]);
  const base0 = useMemo(() => arrayBase(run, src).design, [run, src]);
  const [draft, setDraft] = useState<Design | null>(null);
  const base = draft ?? base0;
  const [cvText, setCv] = useState('0, 5, 10, 20, 30'), [gText, setG] = useState('1, 2, 3, 5, 10');
  const [noise, setNoise] = useState(DEFAULT_RC.noisePct), [seeds, setSeeds] = useState(DEFAULT_RC.seeds);
  const ed = (p: Partial<Design>) => base && setDraft({ N: base.N, G: base.G, cv: base.cv, loS: base.loS, hiS: base.hiS, ...p });   // 직접 고치면 가상 등간격 구성이 된다

  const go = async (b: Design | null = base) => {
    if (!b) return;
    const req = { base: b, cvs: parseList(cvText, 0.01), Gs: parseList(gText).map(Math.round), noisePct: noise, seeds, sourceArrayId: src, sourceRunIndex: run.index };
    useRc.getState().set({ busy: { label: '설계 탐색', progress: 0 } });
    try { setSweep(expId, await rcSweep(req, f => useRc.getState().set({ busy: { label: '설계 탐색', progress: f } }))); }
    catch (e) { set({ toast: `설계 탐색 실패: ${(e as Error).message}` }); }
    finally { useRc.getState().set({ busy: null }); }
  };
  // 이 실행으로 아직 탐색하지 않았으면 기본 조건으로 자동 실행
  const tried = useRef<string | null>(null);
  useEffect(() => {
    if (run.status !== 'completed' || busy || !base0 || tried.current === run.id) return;   // 다른 계산이 끝나기를 기다린다
    tried.current = run.id;
    if (!sweepRes || sweepRes.request.sourceRunIndex !== run.index) void go(base0);
  }, [run.id, busy, base0]);

  return (
    <div className="space-y-3" data-testid="sweep">
      <p className="text-sm text-ink-700">지금 어레이를 그대로 재현한 가상 어레이(레시피별 유효 소자 수, 측정한 레시피 평균 τ, 측정한 소자 간 편차)를 기준으로, <b>소자 간 편차</b>와 <b>공정 레시피 수</b>를 한 가지씩 바꿨을 때의 시뮬레이션 성능이다. 레시피 수를 바꾼 경우는 같은 τ 범위를 로그 등간격으로 나누고 소자를 고르게 나눈 가상 구성이다.</p>
      <Busy />
      {sweepRes && <SweepView r={sweepRes} />}
      <details className="text-sm" data-testid="sweep-settings"><summary className="cursor-pointer text-ink-600">탐색 조건 바꾸기</summary>
        {base && <div className="mt-2 space-y-2">
          <div className="grid gap-x-6 gap-y-2 md:grid-cols-2 2xl:grid-cols-3">
            <label className="text-sm"><div className="text-ink-600">기준 어레이</div><select data-testid="sw-from" className={inputCls} value={src} onChange={e => { setSrc(e.target.value); setDraft(null); }}>
              {arrays.map(a => <option key={a} value={a}>{run.snapshot.arrays.find(x => x.id === a)?.name}</option>)}</select></label>
            <Field label="소자 수"><NumInput value={base.N} min={2} max={200} step={1} onChange={v => ed({ N: Math.round(v) })} /></Field>
            <Field label="레시피 수"><NumInput value={base.G} min={1} max={base.N} step={1} onChange={v => ed({ G: Math.round(v) })} /></Field>
            <Field label="소자 간 편차"><NumInput value={+(base.cv * 100).toFixed(1)} min={0} max={100} step={1} onChange={v => ed({ cv: v / 100 })} suffix="%" /></Field>
            <Field label="τ 범위 최소"><NumInput value={+(base.loS * 1e3).toPrecision(4)} min={0.1} step={1} onChange={v => ed({ loS: v / 1e3 })} suffix="ms" /></Field>
            <Field label="τ 범위 최대"><NumInput value={+(base.hiS * 1e3).toPrecision(4)} min={0.1} step={1} onChange={v => ed({ hiS: v / 1e3 })} suffix="ms" /></Field>
            <Field label="편차 후보" hint="쉼표로 구분, %"><input data-testid="sw-cvs" className={inputCls} value={cvText} onChange={e => setCv(e.target.value)} /></Field>
            <Field label="레시피 수 후보" hint="쉼표로 구분"><input data-testid="sw-gs" className={inputCls} value={gText} onChange={e => setG(e.target.value)} /></Field>
            <Field label="판독 노이즈"><NumInput value={noise} min={0} step={0.5} onChange={setNoise} suffix="%" /></Field>
            <Field label="반복 계산 횟수"><NumInput value={seeds} min={2} max={20} step={1} onChange={v => setSeeds(Math.round(v))} /></Field>
          </div>
          {draft && <p className="text-xs text-amber-800">값을 직접 바꾸면 기준이 "실제 구성"이 아니라 레시피를 로그 등간격·소자를 고르게 나눈 가상 구성이 된다.</p>}
          <div className="flex gap-2"><Btn kind="primary" testId="sw-run" disabled={!!busy || !(base.N >= 2) || base.G > base.N || !(base.hiS > base.loS) || !(seeds >= 2)} onClick={() => void go()}>다시 탐색</Btn>
            {draft && <Btn kind="ghost" onClick={() => setDraft(null)}>실제 구성으로 되돌리기</Btn>}</div>
        </div>}
      </details>
    </div>
  );
}

export function SweepView({ r }: { r: SweepResult }) {
  const cvRows = r.rows.filter(x => x.axis === 'cv'), gRows = r.rows.filter(x => x.axis === 'G');
  const b = r.request.base, bi = (rows: typeof cvRows, v: number) => rows.findIndex(x => x.value === v);
  const best = (rows: typeof cvRows) => rows.reduce((m, x) => x.point.mc.mean > m.point.mc.mean ? x : m, rows[0]);
  const bc = best(cvRows), bg = best(gRows);
  const dcv = diffInterval(bc.point.mc, r.base.mc), dg = diffInterval(bg.point.mc, r.base.mc);
  const actual = !!b.counts;
  return (
    <div className="space-y-3" data-testid="sw-result">
      <div className="text-xs text-ink-500">기준: {actual ? `레시피 ${b.G}종, 레시피별 소자 ${b.counts!.join('·')}개` : `가상 구성 (레시피 ${b.G}종, 소자 ${b.N}개 고르게)`} · 소자 간 편차 {fmtPct(b.cv, 1)} · τ {fmtMs(b.loS)}–{fmtMs(b.hiS)} · 판독 노이즈 {r.request.noisePct}% · 시드 {r.request.seeds}</div>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Stat label="기준 구성 MC" value={pm(r.base.mc.mean, r.base.mc.ci)} sub="같은 구성으로 시드마다 소자 τ를 새로 뽑아 계산 (측정 τ 그대로 계산한 값과 조금 다를 수 있음)" />
        <Stat label="모든 소자가 다른 τ일 때 MC" value={r.ref.mc.mean.toFixed(2)} sub="같은 τ 범위, 소자마다 다른 τ (편차 0)" />
        <Stat label="G95" value={<span data-testid="sw-g95">{r.g95 ?? '후보 안에 없음'}</span>} sub="위 MC의 95%에 처음 닿는 레시피 수" />
        <Stat label="가장 높은 MC" value={`편차 ${fmtPct(bc.value, 0)} / 레시피 ${bg.value}종`} sub={`기준 대비 ${dcv.diff >= 0 ? '+' : ''}${dcv.diff.toFixed(2)} / ${dg.diff >= 0 ? '+' : ''}${dg.diff.toFixed(2)}`} />
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="min-w-0"><h3 className="mb-1 text-sm font-semibold">소자 간 편차를 바꾸면 (레시피 구성 그대로)</h3>
          <CiLine testId="sw-cv-mc" x={cvRows.map(x => fmtPct(x.value, 0))} xName="소자 간 편차" yName="MC" highlight={bi(cvRows, b.cv)}
            series={[{ name: 'MC', color: '#2563c9', mean: cvRows.map(x => x.point.mc.mean), ci: cvRows.map(x => x.point.mc.ci) },
              { name: '같은 범위 등간격 MC', color: '#e2741d', dashed: true, mean: cvRows.map(x => x.point.mcIdeal.mean), ci: cvRows.map(() => null) }]}
            refLine={{ value: 0.95 * r.ref.mc.mean, label: '95% 기준' }} /></div>
        <div className="min-w-0"><h3 className="mb-1 text-sm font-semibold">공정 레시피 수를 바꾸면 (편차 {fmtPct(b.cv, 0)} 그대로)</h3>
          <CiLine testId="sw-g-mc" x={gRows.map(x => String(x.value))} xName="공정 레시피 수" yName="MC" highlight={bi(gRows, b.G)}
            series={[{ name: 'MC', color: '#2563c9', mean: gRows.map(x => x.point.mc.mean), ci: gRows.map(x => x.point.mc.ci) },
              { name: '같은 범위 등간격 MC', color: '#e2741d', dashed: true, mean: gRows.map(x => x.point.mcIdeal.mean), ci: gRows.map(() => null) }]}
            refLine={{ value: 0.95 * r.ref.mc.mean, label: '95% 기준' }} /></div>
      </div>
      <details className="text-sm"><summary className="cursor-pointer text-ink-600">숫자 표 보기 (NARMA10 포함)</summary>
        <div className="mt-2 overflow-x-auto"><table className="w-full text-sm" data-testid="sw-table">
          <thead className="whitespace-nowrap bg-ink-50 text-left text-xs text-ink-500"><tr><th className="px-2 py-1.5">바꾼 것</th><th>값</th><th>τ 범위</th><th>최대 공백</th><th>MC</th><th>같은 범위 MC</th><th>비율</th><th className="pr-2">NARMA10 NRMSE</th></tr></thead>
          <tbody className="divide-y divide-ink-100 whitespace-nowrap">{r.rows.map((x, i) => { const isBase = x.design === b || (x.design.cv === b.cv && x.design.G === b.G && !!x.design.counts === actual); return (
            <tr key={i} className={isBase ? 'bg-lab-50' : ''}><td className="px-2 py-1">{x.axis === 'cv' ? '소자 간 편차' : '레시피 수'}</td><td>{x.axis === 'cv' ? fmtPct(x.value, 0) : x.value}{isBase && ' (기준)'}</td>
              <td>{fmtX(x.point.spanRatio)}</td><td>{fmtX(x.point.maxGap)}</td><td>{pm(x.point.mc.mean, x.point.mc.ci)}</td><td>{x.point.mcIdeal.mean.toFixed(2)}</td><td>{f3(x.point.ratio.mean)}</td>
              <td className="pr-2">{pm(x.point.narma.mean, x.point.narma.ci, 3)}</td></tr>); })}</tbody></table></div>
      </details>
      <p className="text-xs text-ink-500">읽는 법: 편차를 키우면 τ 범위도 넓어진다. MC가 오른 이유가 공백을 메워서인지, 범위가 넓어져서인지는 주황 점선(같은 범위 등간격 MC)이 함께 오르는지로 가른다.</p>
    </div>
  );
}

export type { MeasuredEval };
