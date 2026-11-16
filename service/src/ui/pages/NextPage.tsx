// ④ 새 레시피 계획: 어떤 τ의 레시피를 더할지 고르고(후보마다 예상 효과 계산), 그 레시피로 만든 기판을 추가한다.
// 같은 실험·같은 어레이에 기판을 덧붙이고, 측정은 새 기판만 한다 (기존 소자의 측정값은 이어 쓴다).
import { useEffect, useMemo, useState } from 'react';
import { useApp, upsertExperiment, settingsFor, updateSettings, openChat } from '../../store/app';
import { Panel, Empty, Tag, Btn, Field, NumInput, inputCls } from '../components/ui';
import { useExperiment, useRunsOf } from '../hooks';
import { StepHead } from './PreparePage';
import { DEFAULT_RC } from '../sections/Performance';
import { rcAddition } from '../../rc/client';
import type { AdditionResult } from '../../rc/rc';
import { LitNotes } from '../sections/Assistant';
import { summarize, median } from '../../core/analysis';
import { gapsOf, GAP_OK, type Gap } from '../../assistant/decision';
import { plansOf, buildArray } from '../../domain/model';
import { fmtMs, fmtX, recipeColor } from '../format';
import { StepStrip, TauMap, TrendChart } from '../sections/BatchViz';
import { procPoints, trend, tauAt, valueFor, niceValue } from '../../assistant/process';

export default function NextPage() {
  const exp = useExperiment()!;
  const runs = useRunsOf(exp.id);
  const set = useApp(s => s.set), prefill = useApp(s => s.batchPrefill);
  const run = [...runs].reverse().find(r => r.status === 'completed') ?? null;
  const [litOpen, setLitOpen] = useState(false);
  return (
    <div className="space-y-4">
      <StepHead n={4} title="새 레시피 계획" text="소자가 없는 τ 구간 중 어디를 채울지 고르고, 그 구간을 노릴 공정 조건을 정한다. 새 레시피의 정확한 τ는 미리 알 수 없어서, 이미 잰 레시피들의 경향으로 대략 짐작만 한다. 기판을 만든 뒤 ②에서 새 기판만 재면 실제 τ가 나온다." />
      {!run ? <Empty>끝난 측정이 없다. <button className="text-lab-700 underline" onClick={() => set({ page: 'measure' })}>② 측정으로</button></Empty> : <>
        <BatchPlanner key={`${run.id}|${prefill ? `${prefill.arrayId}:${prefill.tauS}` : ''}`} />
        <details id="lit" open={litOpen} onToggle={e => setLitOpen((e.target as HTMLDetailsElement).open)} className="rounded-lg border border-ink-200 bg-white" data-testid="more-options">
          <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold" data-testid="lit-toggle">문헌 메모 <span className="font-normal text-ink-500">· 공정·물질 관련 문헌을 적어 두면 '설계 상의' AI가 근거로 쓴다</span></summary>
          <div className="border-t border-ink-100 p-4"><LitNotes /></div>
        </details>
      </>}
    </div>
  );
}

function BatchPlanner() {
  const exp = useExperiment()!;
  const runs = useRunsOf(exp.id);
  const run = [...runs].reverse().find(r => r.status === 'completed')!;
  const jobsByRun = useApp(s => s.jobsByRun), prefill = useApp(s => s.batchPrefill), set = useApp(s => s.set);
  const arrays = run.snapshot.settings.arrayIds.filter(id => exp.arrays.some(a => a.id === id));
  const sums = useMemo(() => Object.fromEntries(arrays.map(id => [id, summarize(run, jobsByRun[run.id] ?? [], id)])), [run, jobsByRun]);
  const [arrayId, setArrayId] = useState(prefill && arrays.includes(prefill.arrayId) ? prefill.arrayId : arrays.slice().sort((a, b) => (sums[b].gap.ratio ?? 0) - (sums[a].gap.ratio ?? 0))[0]);
  const s = sums[arrayId], arr = exp.arrays.find(a => a.id === arrayId)!;
  // 선택지: 큰 빈틈 5개 + 범위 넓히기 2개 (빠른 쪽·느린 쪽으로 τ 범위의 2배 바깥)
  const opts = useMemo<Opt[]>(() => {
    const v = s.devices.filter(d => d.state === 'valid').sort((a, b) => a.tauS! - b.tauS!);
    const all = gapsOf(s, 1), big = all.filter(x => x.ratio > GAP_OK).slice(0, 3), small = all.filter(x => x.ratio <= GAP_OK).slice(0, 3);
    const list: Opt[] = [...big];
    if (v.length >= 2) {
      const lo = v[0], hi = v[v.length - 1];
      list.push({ ext: 'lo', ratio: NaN, loS: lo.tauS! / EXT, hiS: lo.tauS!, loId: '', hiId: lo.deviceId, loRecipe: lo.recipeId, hiRecipe: lo.recipeId, targetS: lo.tauS! / EXT },
                { ext: 'hi', ratio: NaN, loS: hi.tauS!, hiS: hi.tauS! * EXT, loId: hi.deviceId, hiId: '', loRecipe: hi.recipeId, hiRecipe: hi.recipeId, targetS: hi.tauS! * EXT });
    }
    return [...list, ...small.map(x => ({ ...x, minor: true }))];
  }, [s]);
  const gaps = opts.filter(o => !o.ext && !o.minor);
  const pickDefault = () => { const p = prefill && prefill.arrayId === arrayId && prefill.tauS > 0 ? opts.findIndex(g => Math.abs(g.targetS / prefill.tauS - 1) < 0.02) : -1; return p >= 0 ? p : 0; };
  const [gi, setGi] = useState(pickDefault);
  const g: Opt | undefined = opts[gi];
  const perSub = Math.round(median(plansOf(arr).map(p => p.n)) ?? 10);
  const nextNo = (() => { let k = exp.recipes.length + 1; while (exp.recipes.some(r => r.id === `R${k}`)) k++; return k; })();
  const nextBatch = 1 + Math.max(1, ...arr.substrates.map(x => x.batch ?? 1));
  const cv = s.betweenDeviceCv ?? 0.1;
  // 공정 변수: 측정한 레시피들의 (공정 값, τ)를 이어서 새 조건의 τ를 짐작한다 (정확한 예측이 아님)
  const ax = exp.processAxis && exp.processAxis.name ? exp.processAxis : null;
  const pts = useMemo(() => ax ? procPoints(exp, s) : [], [exp, s, ax]);
  const canGuess = !!ax && !!trend(pts);
  const unit = ax?.unit ?? '';
  const recLabel = (rid: string) => { const r = exp.recipes.find(x => x.id === rid); return ax && r?.processValue != null ? `${rid} (${r.processValue}${unit})` : rid; };
  const suggestValue = (o?: Opt) => { if (!o || !canGuess) return null; const v = valueFor(pts, o.targetS); return v ? niceValue(v.value) : null; };
  const [form, setForm] = useState(() => ({ procValue: suggestValue(g), name: '', note: '', nSub: 1, nDev: perSub, demoCv: +(cv * 100).toFixed(1), demoTauMs: null as number | null }));
  useEffect(() => { setForm(f => ({ ...f, procValue: suggestValue(g), demoTauMs: null })); }, [gi, arrayId, canGuess]);
  const guess = canGuess && form.procValue != null ? tauAt(pts, form.procValue) : null;
  const demoTauMs = form.demoTauMs ?? +((guess?.tauS ?? g?.targetS ?? 0.02) * 1e3).toPrecision(3);
  const defaultName = ax && form.procValue != null ? `${ax.name} ${form.procValue}${unit}` : `레시피 ${nextNo}`;
  const rest = opts.filter(x => !x.ext && x !== g);
  const after = g ? Math.max(g.ext ? 1 : Math.sqrt(g.ratio), rest[0]?.ratio ?? 1) : null;     // 편차가 없다고 볼 때의 대략값
  const gain = useAdditionGain(run.id, run.index, arrayId, s, opts, form.nSub * form.nDev, cv);
  const best = gain.res ? gain.res.reduce((b, r, i) => r.dMc.mean > gain.res![b].dMc.mean ? i : b, 0) : -1;
  const sel = gain.res?.[gi] ?? null;
  const whereText = (o: Opt) => o.ext === 'lo' ? `가장 빠른 소자(${fmtMs(o.hiS)}, ${recLabel(o.hiRecipe)})보다 더 빠른 쪽`
    : o.ext === 'hi' ? `가장 느린 소자(${fmtMs(o.loS)}, ${recLabel(o.loRecipe)})보다 더 느린 쪽`
    : `${fmtMs(o.loS)}(${recLabel(o.loRecipe)})와 ${fmtMs(o.hiS)}(${recLabel(o.hiRecipe)}) 사이`;
  const discuss = () => {
    if (!g) return;
    const known = pts.length ? ` 지금까지 측정: ${pts.map(p => `${p.recipeId} ${ax!.name} ${p.value}${unit} → τ ${fmtMs(p.tauS)}`).join(', ')}.` : '';
    const cond = form.procValue != null && ax ? ` 시도하려는 조건: ${ax.name} ${form.procValue}${unit}${guess ? ` (이어서 짐작한 τ ≈ ${fmtMs(guess.tauS)}${guess.extrap ? ', 측정 범위 밖이라 불확실' : ''})` : ''}.` : '';
    const sim = sel ? ` 이 구간에 소자를 채우면 예상 MC ${sel.base.mc.mean.toFixed(2)} → ${sel.after.mc.mean.toFixed(2)}.` : '';
    openChat(`${arr.name}에서 τ가 ${whereText(g)}인 소자가 없다. 이 구간을 채울 레시피를 하나 더 만들려고 한다.${known}${cond}${sim} 어떤 공정 조건을 시도하면 좋을지, 그 조건으로 실제로 만들 수 있을지, 어렵다면 다른 방법은 무엇인지 같이 따져 줘. 우리 제약: `);
  };

  const add = () => {
    const id = `R${nextNo}`;
    const recipe = { id, name: form.name.trim() || defaultName, processNote: form.note.trim(), processValue: ax ? form.procValue : null, demoTauS: demoTauMs / 1e3, demoCv: form.demoCv / 100 };
    const plans = [...plansOf(arr), ...Array.from({ length: form.nSub }, () => ({ recipeId: id, n: form.nDev, memo: `배치 ${nextBatch}`, batch: nextBatch }))];
    const next = { ...exp, updatedAt: Date.now(), recipes: [...exp.recipes, recipe], arrays: exp.arrays.map(a => a.id === arrayId ? { ...a, ...buildArray(a.id, plans, a.devices) } : a) };
    upsertExperiment(next);
    const st = settingsFor(exp.id); if (!st.arrayIds.includes(arrayId)) updateSettings(exp.id, { ...st, arrayIds: [...st.arrayIds, arrayId] });
    set({ page: 'measure', batchPrefill: null, toast: `${arr.name}에 새 레시피 ${id}의 기판 ${form.nSub}장을 추가했다. 기판을 만든 뒤 여기서 새 기판만 측정하면 실제 τ를 알 수 있다.` });
  };

  const rids = exp.recipes.map(r => r.id);
  const dots = s.devices.filter(d => d.state === 'valid').map(d => ({ id: d.deviceId, tauS: d.tauS!, recipeId: d.recipeId, color: recipeColor(rids, d.recipeId) }));
  const mapRecipes = [...new Set(dots.map(d => d.recipeId))].sort((a, b) => rids.indexOf(a) - rids.indexOf(b)).map(id => ({ id, label: recLabel(id), color: recipeColor(rids, id) }));
  const newTauS = guess?.tauS ?? g?.targetS ?? null;

  return (
    <Panel title="어느 τ 구간을 채울까" right={<Tag tone="gray">측정 #{run.index} 결과 기준</Tag>}>
      <div className="mb-4 space-y-3">
        <StepStrip active={1} />
        <TauMap dots={dots} recipes={mapRecipes} opts={opts} sel={gi} onPick={setGi} newTauS={newTauS}
          newLabel={guess ? `새 레시피 τ ≈ ${fmtMs(guess.tauS)} (짐작)` : '새 레시피 (구간 가운데로 가정)'} />
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          {arrays.length > 1 && <Field label="어레이"><select data-testid="batch-array" className={inputCls} value={arrayId} onChange={e => { setArrayId(e.target.value); setGi(0); }}>
            {arrays.map(id => <option key={id} value={id}>{exp.arrays.find(a => a.id === id)!.name} · 최대 빈틈 {fmtX(sums[id].gap.ratio)}</option>)}</select></Field>}
          <div>
            <div className="mb-1.5 text-sm font-semibold">소자가 없는 τ 구간 <span className="font-normal text-ink-500">· 오른쪽 = 그 구간을 채우면 예상 기억 용량(MC)이 얼마나 오르나</span></div>
            {opts.length ? <div className="space-y-1.5" data-testid="gap-list">
              {opts.map((x, i) => !x.minor && <OptRow key={i} x={x} i={i} on={i === gi} pick={() => setGi(i)} r={gain.res?.[i]} best={i === best} rule={i === 0 && !x.ext} recLabel={recLabel} />)}
              {opts.some(x => x.minor) && <details className="pt-0.5" open={!!opts[gi]?.minor}>
                <summary className="cursor-pointer select-none text-xs text-ink-500 hover:text-lab-700">작은 빈 곳({GAP_OK}배 이하) {opts.filter(x => x.minor).length}곳도 보기</summary>
                <div className="mt-1.5 space-y-1.5">{opts.map((x, i) => x.minor && <OptRow key={i} x={x} i={i} on={i === gi} pick={() => setGi(i)} r={gain.res?.[i]} best={i === best} rule={false} recLabel={recLabel} />)}</div>
              </details>}
            </div> : <Empty>소자가 2개 미만이다.</Empty>}
            <p className="mt-1.5 text-xs text-ink-500">{gain.res ? <>구간 가운데 τ에 새 소자 {form.nSub * form.nDev}개가 생긴다고 보고 {GAIN_SEEDS}번 계산한 평균이다. 회색 "효과 불확실"은 계산할 때마다 결과가 달라 오른다고 말하기 어렵다는 뜻이다.</> : `예상 효과 계산 중 ${Math.round(gain.prog * 100)}%…`}</p>
            {!gaps.length && <p className="mt-2 rounded border border-lab-300 bg-lab-50 px-2 py-1.5 text-xs text-lab-900">큰 빈 곳은 없다. 더한다면 τ가 더 빠르거나 느린 쪽으로 범위를 넓히는 레시피다. 만들지 않아도 된다.</p>}
          </div>
          <div className="rounded-md border border-ink-200 bg-ink-50 px-3 py-2.5 text-sm" data-testid="batch-preview">
            <div className="text-xs text-ink-500">이 구간을 채우면 (측정한 τ로 계산한 예상)</div>
            {sel ? <div className="mt-1 grid grid-cols-2 gap-2" data-testid="batch-sim-gain">
              <div><div className="text-[11px] text-ink-500">기억 용량 MC (클수록 좋음)</div><div className="text-base font-bold tabular-nums">{sel.base.mc.mean.toFixed(2)} → {sel.after.mc.mean.toFixed(2)}</div></div>
              <div><div className="text-[11px] text-ink-500">예측 오차 NARMA10 (작을수록 좋음)</div><div className="text-base font-bold tabular-nums">{sel.base.narma.mean.toFixed(3)} → {sel.after.narma.mean.toFixed(3)}</div></div>
            </div> : <div className="mt-1 text-ink-500">계산 중…</div>}
            {g && !g.ext && <div className="mt-1.5 text-xs text-ink-600">구간 가운데(τ ≈ {fmtMs(g.targetS)})에 소자가 생기면 이 빈틈 {fmtX(g.ratio)}가 약 {fmtX(Math.sqrt(g.ratio))} 두 개로 나뉜다. 남는 최대 빈틈 약 {fmtX(after)}.</div>}
            {g?.ext && <div className="mt-1.5 text-xs text-ink-600">τ ≈ {fmtMs(g.targetS)} 근처에 소자가 생기면 τ 범위가 {fmtX(s.gap.rangeRatio)} → 약 {fmtX((s.gap.rangeRatio ?? 1) * EXT)}로 넓어진다.</div>}
          </div>
        </div>

        <div className="space-y-2.5">
          <div className="text-sm font-semibold">어떤 조건으로 만들까</div>
          <p className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950">새 레시피의 τ는 만들어서 재 보기 전에는 알 수 없다. 여기서는 <b>이미 잰 레시피들의 경향</b>을 보고 시도할 조건을 정한다. 실제 τ는 기판을 만든 뒤 ② τ 측정에서 확인하고, 구간에서 벗어나면 ③에서 다시 판단한다.</p>
          {canGuess ? <>
            <Field label={`${ax!.name}${unit ? ` (${unit})` : ''}`} hint={`이 구간에 맞게 짐작한 값으로 채웠다. 공정에서 실제로 쓸 값으로 바꾼다.`}>
              <NumInput value={form.procValue ?? 0} step={1} suffix={unit} onChange={v => setForm({ ...form, procValue: v, demoTauMs: null })} /></Field>
            <TrendChart pts={pts.map(p => ({ recipeId: p.recipeId, value: p.value, tauS: p.tauS, color: recipeColor(rids, p.recipeId) }))} axisLabel={ax!.name} unit={unit}
              value={form.procValue} guessS={guess?.tauS ?? null} extrap={!!guess?.extrap} band={g && !g.ext ? { loS: g.loS, hiS: g.hiS } : null} />
            <div className="rounded-md border border-ink-200 px-3 py-2 text-sm" data-testid="tau-guess">
              <div>이 조건이면 τ는 대략 <b className="tabular-nums">{guess ? fmtMs(guess.tauS) : '—'}</b>{guess?.extrap && <span className="ml-1 rounded bg-amber-100 px-1 text-xs text-amber-900">잰 범위 밖 · 더 불확실</span>}</div>
              <div className="mt-0.5 text-xs text-ink-500">근거: {pts.map(p => `${p.recipeId} ${p.value}${unit} → ${fmtMs(p.tauS)}`).join(' · ')} (레시피별 τ 중앙값을 이은 선)</div>
            </div>
          </> : <p className="rounded-md border border-ink-200 px-3 py-2 text-xs text-ink-600" data-testid="no-axis">{!ax ? <>레시피끼리 바꾼 공정 변수(예: 어닐링 온도)를 숫자로 적어 두면, 어떤 값을 시도하면 τ가 대략 얼마일지 짐작해 준다. <button className="text-lab-700 underline" onClick={() => set({ page: 'prepare' })}>① 기판 등록 → 공정 레시피</button>에서 적는다.</>
            : pts.length < 2 ? <>공정 변수 값이 적힌 레시피가 2개 이상 측정돼야 짐작할 수 있다.</> : <>공정 변수를 키울 때 τ가 한 방향으로 움직이지 않아(늘었다 줄었다) 짐작하지 않는다.</>}
            {g && <> 지금은 "{whereText(g)}" 조건을 공정 메모에 적어 두면 된다.</>}</p>}
          <Field label="레시피 이름"><input data-testid="batch-name" className={inputCls} value={form.name} placeholder={defaultName} onChange={e => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="공정 조건 메모"><textarea rows={2} data-testid="batch-note" className={inputCls} value={form.note} placeholder="예: 다른 조건은 R2와 같고 어닐링 온도만 바꿈" onChange={e => setForm({ ...form, note: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="기판 수"><NumInput value={form.nSub} min={1} max={10} step={1} suffix="장" onChange={v => setForm({ ...form, nSub: Math.max(1, Math.round(v)) })} /></Field>
            <Field label="기판당 소자 수" hint={`지금 중앙값 ${perSub}개`}><NumInput value={form.nDev} min={1} max={200} step={1} suffix="개" onChange={v => setForm({ ...form, nDev: Math.max(1, Math.round(v)) })} /></Field>
          </div>
          <details className="rounded-md border border-dashed border-orange-300 bg-orange-50/50 px-3 py-2 text-sm"><summary className="cursor-pointer text-orange-900">데모 전용 · 모의 장비가 새 기판을 흉내 낼 값</summary>
            <p className="mt-1 text-xs text-orange-900">실제 장비가 없어서, 새 기판의 소자가 어떤 τ로 나올지 모의 장비에 정해 줘야 한다. 기본은 위의 짐작 τ(없으면 구간 가운데)다. 짐작과 다르게 나오는 경우를 보고 싶으면 바꿔 본다.</p>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <Field label="모의 τ"><NumInput value={demoTauMs} min={0.1} step={1} suffix="ms" onChange={v => setForm({ ...form, demoTauMs: v })} /></Field>
              <Field label="모의 편차"><NumInput value={form.demoCv} min={0} step={1} suffix="%" onChange={v => setForm({ ...form, demoCv: v })} /></Field>
            </div></details>
          <div className="flex flex-wrap gap-2 pt-1">
            <Btn kind="primary" testId="batch-add" disabled={canGuess && form.procValue == null} onClick={add}>이 조건으로 기판 추가 → ② 새 기판 측정</Btn>
            <Btn testId="batch-discuss" disabled={!g} onClick={discuss}>설계 상의 창에서 AI에게 묻기</Btn>
          </div>
          <p className="text-xs text-ink-500">"AI에게 묻기"는 오른쪽 아래 설계 상의 창을 이 구간·조건 질문이 채워진 채로 연다(같은 창이다). 추가하면 {arr.name}에 기판 {arr.substrates.length + 1}{form.nSub > 1 ? `–${arr.substrates.length + form.nSub}` : ''}번(R{nextNo})이 생기고, ① 기판 등록에서 언제든 고칠 수 있다.</p>
        </div>
      </div>
    </Panel>
  );
}
type Opt = Gap & { ext?: 'lo' | 'hi'; minor?: boolean };

// 선택지 한 줄: 소자가 없는 τ 구간(굵게) → 어느 레시피 사이인지(작게) → 오른쪽 MC 변화
function OptRow({ x, i, on, pick, r, best, rule, recLabel }: { x: Opt; i: number; on: boolean; pick: () => void; r?: AdditionResult; best: boolean; rule: boolean; recLabel: (rid: string) => string }) {
  const title = x.ext === 'lo' ? `${fmtMs(x.hiS)}보다 빠른 쪽` : x.ext === 'hi' ? `${fmtMs(x.loS)}보다 느린 쪽` : `${fmtMs(x.loS)} – ${fmtMs(x.hiS)} 사이`;
  const where = x.ext === 'lo' ? `가장 빠른 레시피 ${recLabel(x.hiRecipe)}보다 τ가 짧게 나오는 조건 · τ 범위 넓히기`
    : x.ext === 'hi' ? `가장 느린 레시피 ${recLabel(x.loRecipe)}보다 τ가 길게 나오는 조건 · τ 범위 넓히기`
    : x.loRecipe === x.hiRecipe ? `${recLabel(x.loRecipe)} 안의 빈 곳 · 이웃 τ 비율 ${fmtX(x.ratio)}`
    : `${recLabel(x.loRecipe)}와 ${recLabel(x.hiRecipe)} 사이 조건 · 이웃 τ 비율 ${fmtX(x.ratio)}`;
  const border = on ? (x.ext ? 'border-blue-400 bg-blue-50' : 'border-orange-400 bg-orange-50') : 'border-ink-200 bg-white hover:bg-ink-50';
  return (
    <label className={`flex cursor-pointer items-center gap-3 rounded-md border px-3 py-2.5 ${border}`}>
      <input type="radio" name="gap" checked={on} onChange={pick} data-testid={x.ext ? `ext-${x.ext}` : `gap-${i}`} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-1.5"><b className="text-base">{title}</b>
          {rule && x.ratio > GAP_OK && <span className="rounded bg-orange-100 px-1.5 text-[11px] font-semibold text-orange-800">가장 큰 빈 곳</span>}
          {best && <span className="rounded bg-lab-100 px-1.5 text-[11px] font-semibold text-lab-900">예상 효과 가장 큼</span>}</span>
        <span className="block truncate text-xs text-ink-500">{where}</span>
      </span>
      <GainChip r={r} />
    </label>);
}
const GAIN_SEEDS = 3;
const gainCache = new Map<string, AdditionResult[]>();
// 선택지마다 "새 소자를 더했을 때 MC·NARMA10이 어떻게 바뀌나"를 시뮬레이션한다 (같은 조건이면 다시 계산하지 않음)
function useAdditionGain(runId: string, runIndex: number, arrayId: string, s: ReturnType<typeof summarize>, opts: Opt[], k: number, cv: number) {
  const key = `${runId}|${arrayId}|${k}|${cv.toFixed(4)}|${opts.map(o => o.targetS.toPrecision(5)).join(',')}`;
  const [st, setSt] = useState<{ key: string; res: AdditionResult[] | null; prog: number }>(() => ({ key, res: gainCache.get(key) ?? null, prog: 0 }));
  useEffect(() => {
    if (gainCache.has(key)) { setSt({ key, res: gainCache.get(key)!, prog: 1 }); return; }
    setSt({ key, res: null, prog: 0 });
    const tau = s.devices.filter(d => d.state === 'valid').map(d => d.tauS!);
    if (tau.length < 2 || !opts.length || k < 1) return;
    let alive = true;
    const t = setTimeout(() => {
      rcAddition(tau, opts.map(o => ({ targetS: o.targetS, k })), cv, DEFAULT_RC.noisePct, GAIN_SEEDS, runIndex, f => alive && setSt(x => x.key === key ? { ...x, prog: f } : x))
        .then(r => { gainCache.set(key, r); if (alive) setSt({ key, res: r, prog: 1 }); }).catch(() => alive && setSt({ key, res: [], prog: 1 }));
    }, 400);
    return () => { alive = false; clearTimeout(t); };
  }, [key]);
  return st.key === key ? st : { key, res: null, prog: 0 };
}
function GainChip({ r }: { r?: AdditionResult }) {
  if (!r) return <span className="w-20 shrink-0 text-right text-xs text-ink-400">…</span>;
  const d = r.dMc.mean, ci = r.dMc.ci, sig = ci != null && Math.abs(d) > ci;
  return <span className="w-20 shrink-0 text-right tabular-nums" data-testid="gain-chip" title={ci != null ? `MC ${d.toFixed(2)} ± ${ci.toFixed(2)} (95% 구간)` : ''}>
    <span className={`block text-base font-bold ${!sig ? 'text-ink-400' : d > 0 ? 'text-lab-800' : 'text-red-700'}`}>{d >= 0 ? '+' : ''}{d.toFixed(2)}</span>
    <span className="block text-[11px] text-ink-500">{sig ? 'MC 변화' : '효과 불확실'}</span></span>;
}
const EXT = 2;     // 범위 넓히기: 지금 끝 τ의 몇 배 바깥을 노릴지
