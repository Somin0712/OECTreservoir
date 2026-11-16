// ① 실험 준비: 실험 정보, 레시피(공정), 어레이(= 기판 묶음). τ는 입력하지 않는다 (측정으로 얻는다).
import { useEffect, useMemo, useState } from 'react';
import { useApp, upsertExperiment, selectExperiment, addMeasuredSample } from '../../store/app';
import * as DB from '../../store/db';
import { blankExperiment, buildArray, plansOf, uid, validateExperiment, nextDemoTauS, spreadDemoTaus, type SubstratePlan } from '../../domain/model';
import { suggestAxis } from '../../assistant/process';
import type { ArrayDef, Experiment, Recipe } from '../../domain/types';
import { Btn, Field, Issues, Panel, Tag, inputCls, NumInput, Empty } from '../components/ui';
import { useExperiment, useRunsOf } from '../hooks';
import { recipeColor, RUN_LABEL, fmtTime } from '../format';
import { isLoopActive, abortRun, deleteExperimentAll } from '../../run/controller';
import { dropBenchExp } from '../../bench/runner';

export default function PreparePage() {
  const exp = useExperiment();
  const set = useApp(s => s.set);
  const [draft, setDraft] = useState<Experiment | null>(exp ? structuredClone(exp) : null);
  useEffect(() => { setDraft(exp ? structuredClone(exp) : null); }, [exp?.id, exp?.updatedAt]);
  const dirty = !!exp && !!draft && JSON.stringify(exp) !== JSON.stringify(draft);
  const issues = draft ? validateExperiment(draft) : [];
  const save = () => { if (draft && !issues.length) upsertExperiment({ ...draft, updatedAt: Date.now() }); };
  const runs = useRunsOf(exp?.id);

  if (!exp || !draft) return <NoExperiment />;
  const rids = draft.recipes.map(r => r.id);
  const setArr = (i: number, a: ArrayDef) => setDraft({ ...draft, arrays: draft.arrays.map((x, k) => k === i ? a : x) });
  const addArray = () => {
    const used = new Set(draft.arrays.map(a => a.id)); const id = 'ABCDEFGHIJKLMNOPQRSUVWXYZ'.split('').find(c => !used.has(c)) ?? `X${draft.arrays.length + 1}`;
    setDraft({ ...draft, arrays: [...draft.arrays, { id, name: `어레이 ${id}`, batch: '', fabDate: '', memo: '', ...buildArray(id, [{ recipeId: rids[0] ?? 'R1', n: 10 }]) }] });
  };

  return (
    <div className="space-y-4 pb-24">
      <StepHead n={1} title="기판 등록" text="가진 기판과 그 레시피(공정 조건)를 등록한다. 기판마다 소자 수가 달라도 된다. 어레이 = 함께 쓸 소자 묶음(여러 기판). τ는 여기서 넣지 않고 ②에서 측정한다. 나중에 추가로 만든 기판은 배치 번호로 구분한다." />

      <ExperimentCard draft={draft} setDraft={setDraft} runs={runs.length} lastRun={runs[runs.length - 1]} />

      <Panel title="공정 레시피" right={<span>{draft.recipes.length}종</span>} bodyClass="p-0">
        <ProcessAxisRow draft={draft} setDraft={setDraft} />
        <div className="overflow-x-auto"><table className="w-full text-sm" data-testid="recipes">
          <thead className="bg-ink-50 text-left text-xs text-ink-500"><tr><th className="w-24 px-3 py-2">ID</th><th>이름</th><th>공정 조건 메모</th>{draft.processAxis && <th className="whitespace-nowrap pr-2">{draft.processAxis.name || '공정 변수'}{draft.processAxis.unit ? ` (${draft.processAxis.unit})` : ''}</th>}<th>쓰는 기판</th><th></th></tr></thead>
          <tbody className="divide-y divide-ink-100">{draft.recipes.map((r, i) => {
            const nSub = draft.arrays.reduce((s, a) => s + a.substrates.filter(x => x.recipeId === r.id).length, 0);
            const upd = (p: Partial<Recipe>) => setDraft({ ...draft, recipes: draft.recipes.map((x, k) => k === i ? { ...x, ...p } : x) });
            return <tr key={i}>
              <td className="px-3 py-1.5"><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: recipeColor(rids, r.id) }} />
                {nSub > 0 ? <span className="font-semibold" title="기판에서 쓰는 레시피는 ID를 바꿀 수 없다">{r.id}</span> : <input className="w-16 rounded-md border border-ink-300 px-2 py-1 text-sm" value={r.id} onChange={e => upd({ id: e.target.value.trim() })} />}</span></td>
              <td><input className={`${inputCls} w-40`} value={r.name} onChange={e => upd({ name: e.target.value })} /></td>
              <td className="pr-2"><input className={inputCls} value={r.processNote} placeholder="예: PEDOT:PSS 두께, 어닐링 조건, 채널 크기 (직접 입력)" onChange={e => upd({ processNote: e.target.value })} /></td>
              {draft.processAxis && <td className="w-32 pr-2"><input type="number" data-testid={`proc-${r.id}`} className={inputCls} value={r.processValue ?? ''} placeholder="값" onChange={e => upd({ processValue: e.target.value === '' ? null : +e.target.value })} /></td>}
              <td className="whitespace-nowrap text-ink-600">{nSub}장</td>
              <td className="pr-3"><Btn kind="ghost" disabled={nSub > 0} title={nSub > 0 ? '기판에서 쓰는 레시피는 지울 수 없다' : ''} onClick={() => setDraft({ ...draft, recipes: draft.recipes.filter((_, k) => k !== i) })}>삭제</Btn></td></tr>;
          })}</tbody></table></div>
        <div className="border-t border-ink-100 px-3 py-2"><Btn testId="add-recipe" onClick={() => {
          let k = draft.recipes.length + 1; while (draft.recipes.some(r => r.id === `R${k}`)) k++;
          setDraft({ ...draft, recipes: [...draft.recipes, { id: `R${k}`, name: `레시피 ${k}`, processNote: '', demoTauS: nextDemoTauS(draft.recipes), demoCv: 0.1 }] });
        }}>+ 레시피 추가</Btn></div>
      </Panel>

      {draft.arrays.map((a, i) => <ArrayCard key={i} a={a} recipes={draft.recipes} onChange={x => setArr(i, x)} onDelete={() => setDraft({ ...draft, arrays: draft.arrays.filter((_, k) => k !== i) })} />)}
      <Btn testId="add-array" onClick={addArray}>+ 어레이 추가</Btn>

      <DemoBench draft={draft} setDraft={setDraft} />

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-ink-200 bg-white/95 px-4 py-2.5 shadow-[0_-4px_12px_rgba(0,0,0,0.05)] backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">{issues.length ? <Issues errors={issues.slice(0, 2)} /> : dirty ? <span className="text-sm text-amber-800">저장하지 않은 변경이 있다.</span> : <span className="text-sm text-ink-500">저장됨. 이미 끝난 측정 결과는 바뀌지 않는다 (측정할 때의 설정이 따로 기록된다).</span>}</div>
          {dirty && <Btn kind="ghost" onClick={() => setDraft(structuredClone(exp))}>되돌리기</Btn>}
          <Btn kind="primary" testId="save-prepare" disabled={!dirty || !!issues.length} onClick={save}>저장</Btn>
          <Btn kind="primary" testId="to-measure" disabled={dirty || !!issues.length || !draft.arrays.length} onClick={() => set({ page: 'measure' })}>② τ 측정으로 →</Btn>
        </div>
      </div>
    </div>
  );
}

export function StepHead({ n, title, text }: { n: number; title: string; text: string }) {
  return <div><h1 className="flex items-center gap-2 text-2xl font-bold"><span className="grid h-8 w-8 place-items-center rounded-full bg-lab-700 text-base text-white">{n}</span>{title}</h1>
    <p className="mt-1 max-w-4xl text-sm text-ink-600">{text}</p></div>;
}

function NoExperiment() {
  return <div className="mx-auto max-w-lg space-y-3 py-10 text-center">
    <h1 className="text-xl font-bold">실험이 없다</h1>
    <div className="flex justify-center gap-2">
      <Btn kind="primary" onClick={() => { const e = blankExperiment(); upsertExperiment(e); selectExperiment(e.id); }}>+ 새 실험</Btn>
      <Btn testId="load-sample" onClick={() => void addMeasuredSample().then(e => { selectExperiment(e.id); useApp.getState().set({ page: 'results' }); })}>측정이 끝난 샘플 불러오기</Btn>
    </div></div>;
}

function ExperimentCard({ draft, setDraft, runs, lastRun }: { draft: Experiment; setDraft: (e: Experiment) => void; runs: number; lastRun?: { status: keyof typeof RUN_LABEL; createdAt: number } }) {
  const set = useApp(s => s.set), experiments = useApp(s => s.experiments);
  const [confirm, setConfirm] = useState<'delete' | 'reset' | null>(null);
  const del = async () => { await deleteExperimentAll(draft.id); dropBenchExp(draft.id); setConfirm(null); };
  const reset = async () => { const a = isLoopActive(); if (a) await abortRun(a); await DB.wipeAll(); location.reload(); };
  return (
    <Panel title="실험" right={<span>{runs ? `측정 ${runs}회 · 마지막 ${lastRun ? `${RUN_LABEL[lastRun.status]} (${fmtTime(lastRun.createdAt)})` : ''}` : '측정 전'}</span>}>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        <Field label="실험 이름"><input data-testid="exp-name" className={inputCls} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} /></Field>
        <Field label="설명"><textarea rows={2} className={inputCls} value={draft.description} onChange={e => setDraft({ ...draft, description: e.target.value })} /></Field>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 border-t border-ink-100 pt-3">
        <Btn testId="new-exp" onClick={() => { const e = blankExperiment(); upsertExperiment(e); selectExperiment(e.id); }}>+ 새 실험</Btn>
        <Btn onClick={() => { const c = structuredClone(draft); c.id = uid('exp'); c.name = `${draft.name} (복제)`; c.createdAt = c.updatedAt = Date.now(); upsertExperiment(c); selectExperiment(c.id); set({ toast: '설정만 복제했다 (측정 기록은 복제하지 않음).' }); }}>복제</Btn>
        <Btn testId="load-sample" onClick={() => void addMeasuredSample().then(e => { selectExperiment(e.id); set({ page: 'results' }); })}>측정이 끝난 샘플 불러오기</Btn>
        <span className="flex-1" />
        <Btn kind="danger" testId="delete-exp" onClick={() => setConfirm('delete')}>실험 삭제</Btn>
        <Btn kind="danger" testId="reset-all" onClick={() => setConfirm('reset')}>전체 초기화</Btn>
      </div>
      {confirm && <div role="alertdialog" className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
        <span className="min-w-0 flex-1">{confirm === 'delete' ? `"${draft.name}"의 설정과 측정 기록 ${runs}회, 저장된 파형이 지워진다.${experiments.length === 1 ? ' 남은 실험이 없게 된다.' : ''}` : '이 브라우저에 저장된 모든 실험·측정 기록·파형을 지우고 처음 상태(측정이 끝난 샘플)로 돌아간다. 되돌릴 수 없다.'}</span>
        <Btn kind="danger" testId={confirm === 'delete' ? 'confirm-delete' : 'confirm-reset'} onClick={() => void (confirm === 'delete' ? del() : reset())}>{confirm === 'delete' ? '삭제' : '모두 지우기'}</Btn>
        <Btn kind="ghost" onClick={() => setConfirm(null)}>취소</Btn></div>}
    </Panel>
  );
}

function ArrayCard({ a, recipes, onChange, onDelete }: { a: ArrayDef; recipes: Recipe[]; onChange: (a: ArrayDef) => void; onDelete: () => void }) {
  const plans = useMemo(() => plansOf(a), [a]);
  const [showDev, setShowDev] = useState(false), [confirm, setConfirm] = useState(false);
  const rids = recipes.map(r => r.id);
  const rebuild = (ps: SubstratePlan[], id = a.id) => onChange({ ...a, id, ...buildArray(id, ps, id === a.id ? a.devices : []) });
  const setPlan = (i: number, p: Partial<SubstratePlan>) => rebuild(plans.map((x, k) => k === i ? { ...x, ...p } : x));
  const N = a.devices.length, inc = a.devices.filter(d => d.included).length, G = new Set(a.substrates.map(s => s.recipeId)).size;
  return (
    <Panel title={<span data-testid={`array-${a.id}`}>{a.name}</span>} right={<span>기판 {a.substrates.length}장 · 레시피 {G}종 · 소자 {N}개{inc < N ? ` (측정 ${inc})` : ''}</span>}>
      <div className="grid gap-x-5 gap-y-2 md:grid-cols-2 xl:grid-cols-4">
        <Field label="이름"><input className={inputCls} value={a.name} onChange={e => onChange({ ...a, name: e.target.value })} /></Field>
        <Field label="ID"><input className={inputCls} value={a.id} onChange={e => rebuild(plans, e.target.value.trim())} /></Field>
        <Field label="제작 배치"><input className={inputCls} value={a.batch} onChange={e => onChange({ ...a, batch: e.target.value })} /></Field>
        <Field label="제작일"><input type="date" className={inputCls} value={a.fabDate} onChange={e => onChange({ ...a, fabDate: e.target.value })} /></Field>
      </div>
      <h3 className="mb-1 mt-4 text-sm font-semibold">기판 (레시피 하나에 기판 하나, 기판마다 소자 수가 다를 수 있다)</h3>
      <div className="overflow-x-auto"><table className="w-full text-sm" data-testid={`subs-${a.id}`}>
        <thead className="text-left text-xs text-ink-500"><tr><th className="py-1">기판</th><th>배치</th><th>레시피</th><th>소자 수</th><th>측정 제외</th><th>메모</th><th></th></tr></thead>
        <tbody>{plans.map((p, i) => { const sid = a.substrates[i].id, ex = a.devices.filter(d => d.substrateId === sid && !d.included).length; return (
          <tr key={i} className="border-t border-ink-100">
            <td className="py-1.5 pr-2 font-medium">{sid}</td>
            <td className="w-20 pr-2"><NumInput value={p.batch ?? 1} min={1} max={99} step={1} onChange={v => setPlan(i, { batch: Math.max(1, Math.round(v) || 1) })} /></td>
            <td className="pr-2"><select className={`${inputCls} w-auto`} value={p.recipeId} onChange={e => setPlan(i, { recipeId: e.target.value })}>{recipes.map(r => <option key={r.id} value={r.id}>{r.id} {r.name}</option>)}</select></td>
            <td className="w-32 pr-2"><NumInput value={p.n} min={1} max={500} step={1} onChange={v => setPlan(i, { n: Math.max(0, Math.round(v) || 0) })} suffix="개" /></td>
            <td className="pr-2 text-ink-600">{ex ? `${ex}개` : '—'}</td>
            <td className="pr-2"><input className={inputCls} value={p.memo ?? ''} placeholder="선택" onChange={e => setPlan(i, { memo: e.target.value })} /></td>
            <td><Btn kind="ghost" disabled={plans.length <= 1} onClick={() => rebuild(plans.filter((_, k) => k !== i))}>삭제</Btn></td></tr>); })}</tbody>
        <tfoot><tr className="border-t border-ink-200 text-ink-700"><td className="py-1.5 font-semibold">합계</td><td>{new Set(plans.map(p => p.batch ?? 1)).size}개</td><td>{G}종</td><td className="font-semibold" data-testid={`total-${a.id}`}>{N}개</td><td>{N - inc ? `${N - inc}개` : '—'}</td><td colSpan={2} /></tr></tfoot>
      </table></div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Btn testId={`add-sub-${a.id}`} onClick={() => rebuild([...plans, { recipeId: rids.find(id => !plans.some(p => p.recipeId === id)) ?? rids[0], n: 10, batch: Math.max(1, ...plans.map(p => p.batch ?? 1)) }])}>+ 기판 추가</Btn>
        <Btn kind="ghost" onClick={() => setShowDev(!showDev)}>{showDev ? '소자 목록 접기' : '소자 목록 · 측정 제외 지정'}</Btn>
        <span className="flex-1" />
        {confirm ? <><Btn kind="danger" onClick={onDelete}>어레이 삭제</Btn><Btn kind="ghost" onClick={() => setConfirm(false)}>취소</Btn></> : <Btn kind="ghost" onClick={() => setConfirm(true)}>어레이 삭제</Btn>}
      </div>
      {showDev && <div className="mt-3 space-y-3">{a.substrates.map(s => (
        <div key={s.id}><div className="mb-1 flex items-center gap-2 text-xs font-semibold text-ink-600"><span className="h-2.5 w-2.5 rounded-full" style={{ background: recipeColor(rids, s.recipeId) }} />기판 {s.id} · {s.recipeId}</div>
          <div className="grid gap-1.5 sm:grid-cols-2 xl:grid-cols-4">{a.devices.filter(d => d.substrateId === s.id).map(d => (
            <label key={d.id} className={`flex items-center gap-2 rounded border px-2 py-1 text-xs ${d.included ? 'border-ink-200' : 'border-dashed border-red-300 bg-red-50'}`}>
              <input type="checkbox" checked={d.included} onChange={e => onChange({ ...a, devices: a.devices.map(x => x.id === d.id ? { ...x, included: e.target.checked } : x) })} />
              <span className="w-12 font-medium">{d.id}</span>
              <input className="min-w-0 flex-1 border-0 bg-transparent p-0 text-xs focus:ring-0" placeholder={d.included ? '메모' : '제외 이유'} value={d.memo} onChange={e => onChange({ ...a, devices: a.devices.map(x => x.id === d.id ? { ...x, memo: e.target.value } : x) })} />
            </label>))}</div></div>))}
        <p className="text-xs text-ink-500">체크를 끄면 측정에서 뺀다 (불량 소자 등). 제외한 소자는 결과에 "제외"로 남는다.</p></div>}
    </Panel>
  );
}

// 레시피끼리 주로 바꾼 공정 변수 (선택). 적어 두면 ④에서 '어떤 조건으로 만들면 τ가 대략 얼마일지' 짐작해 준다.
function ProcessAxisRow({ draft, setDraft }: { draft: Experiment; setDraft: (e: Experiment) => void }) {
  const ax = draft.processAxis, sug = !ax ? suggestAxis(draft.recipes) : null;
  const apply = (s: NonNullable<ReturnType<typeof suggestAxis>>) => setDraft({ ...draft, processAxis: { name: s.name, unit: s.unit }, recipes: draft.recipes.map(r => ({ ...r, processValue: s.values[r.id] ?? r.processValue ?? null })) });
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-ink-100 bg-ink-50/60 px-3 py-2 text-sm" data-testid="process-axis">
      {ax ? <>
        <span className="font-medium">레시피끼리 바꾼 공정 변수</span>
        <span className="w-48"><input aria-label="공정 변수 이름" data-testid="axis-name" className={inputCls} value={ax.name} placeholder="예: 어닐링 온도" onChange={e => setDraft({ ...draft, processAxis: { ...ax, name: e.target.value } })} /></span>
        <span className="w-20"><input aria-label="단위" data-testid="axis-unit" className={inputCls} value={ax.unit} placeholder="단위" onChange={e => setDraft({ ...draft, processAxis: { ...ax, unit: e.target.value } })} /></span>
        <span className="text-xs text-ink-500">표의 값과 측정한 τ를 이어서, ④에서 새 조건의 τ를 대략 짐작한다.</span>
        <Btn kind="ghost" onClick={() => setDraft({ ...draft, processAxis: null })}>지우기</Btn>
      </> : <>
        <span className="text-ink-600">레시피끼리 주로 바꾼 공정 변수(예: 어닐링 온도)가 있으면 숫자로 적어 둔다. ④에서 새 레시피 조건을 정할 때 도움이 된다.</span>
        {sug ? <Btn kind="primary" testId="axis-suggest" onClick={() => apply(sug)}>메모에서 찾은 값 쓰기: {sug.name} {Object.values(sug.values).join(' / ')} {sug.unit}</Btn>
          : <Btn testId="axis-add" onClick={() => setDraft({ ...draft, processAxis: { name: '', unit: '' } })}>공정 변수 추가</Btn>}
      </>}
    </div>);
}

function DemoBench({ draft, setDraft }: { draft: Experiment; setDraft: (e: Experiment) => void }) {
  return (
    <details className="rounded-lg border border-dashed border-orange-300 bg-orange-50/50" data-testid="demo-bench">
      <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold text-orange-900">데모 전용 · 모의 장비 설정 <Tag tone="orange">실제 서비스에는 없음</Tag></summary>
      <div className="border-t border-orange-200 px-4 py-3 text-sm">
        <p className="mb-2 text-xs text-orange-900">실제 장비가 없어서, 모의 장비가 각 레시피 소자를 흉내 낼 때 쓰는 값이다. 실제 소자는 측정해야 τ를 알 수 있으므로 실제 서비스에서는 이 칸이 없다. 화면의 τ는 모두 측정 파형에서 적합한 값이다.</p>
        <table className="text-sm"><thead className="text-left text-xs text-ink-500"><tr><th className="pr-3">레시피</th><th className="pr-3">모의 소자 τ 중심</th><th>모의 소자 간 편차</th></tr></thead>
          <tbody>{draft.recipes.map((r, i) => <tr key={r.id}><td className="py-1 pr-3">{r.id} {r.name}</td>
            <td className="w-40 pr-3"><NumInput value={+(r.demoTauS * 1e3).toPrecision(4)} min={0.1} step={1} suffix="ms" onChange={v => setDraft({ ...draft, recipes: draft.recipes.map((x, k) => k === i ? { ...x, demoTauS: v / 1e3 } : x) })} /></td>
            <td className="w-36"><NumInput value={+(r.demoCv * 100).toFixed(1)} min={0} step={1} suffix="%" onChange={v => setDraft({ ...draft, recipes: draft.recipes.map((x, k) => k === i ? { ...x, demoCv: v / 100 } : x) })} /></td></tr>)}</tbody></table>
        <p className="mt-2 flex flex-wrap items-center gap-2"><Btn testId="spread-tau" onClick={() => setDraft({ ...draft, recipes: spreadDemoTaus(draft.recipes) })}>레시피마다 τ를 고르게 벌리기</Btn><span className="text-xs text-orange-900">8 ms부터 2.5배씩(레시피가 많으면 80 ms 안에서 고르게). 저장한 뒤 ② τ 측정을 다시 해야 반영된다.</span></p>
        <Field className="mt-2 max-w-sm" label="모의 제작 시드" hint="소자마다 τ를 정하는 난수. 같은 시드면 같은 소자"><NumInput value={draft.seed} min={0} step={1} onChange={v => setDraft({ ...draft, seed: v })} /></Field>
      </div>
    </details>
  );
}
export { Empty };
