// 대안 계산(시뮬레이터, 보조 도구): 설계안(레시피별 τ 가정값·소자 수·소자 간 편차) → MC·NARMA10 → 설계 탐색 → 추천·AI
import { useEffect, useMemo, useState } from 'react';
import { useApp, upsertExperiment, selectExperiment } from '../../store/app';
import { useSim, setDesign, setSimSettings, saveDesign, deleteDesign, calculate, runSweep, resultKey } from '../../store/sim';
import { useRc } from '../../store/rc';
import { defaultDesign, designToExperiment, fromMeasured, logRows, rowId, toEngine, validateDesign, applyChange, describeSimChange, validateSimChange, type SimDesign, type SimRow } from '../../sim/design';
import { designTaus } from '../../rc/rc';
import { maxGap } from '../../core/analysis';
import { sweepCards, type Card, type Action, type SimChange } from '../../assistant/rules';
import { Panel, Btn, Field, NumInput, Issues, Tag, Stat, inputCls, Empty } from '../components/ui';
import { TauStrip } from '../charts/charts';
import { SweepView, pm } from '../sections/Performance';
import { CardGrid, AiChat, LitNotes, Badge } from '../sections/Assistant';
import { fmtMs, fmtPct, fmtX, recipeColor, RUN_LABEL } from '../format';

const parseList = (s: string, scale = 1) => [...new Set(s.split(/[,\s]+/).map(Number).filter(v => isFinite(v) && v >= 0).map(v => +(v * scale).toFixed(6)))].sort((a, b) => a - b);
const ms = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;

export default function SimPage() {
  const sim = useSim();
  const d = sim.current;
  const set = useApp(s => s.set);
  const issues = validateDesign(d);
  const fresh = !!sim.result && sim.result.key === resultKey(d, sim.noisePct, sim.seeds);
  const edit = (p: Partial<SimDesign>) => setDesign({ ...d, ...p, edited: d.source ? true : d.edited, updatedAt: Date.now() });
  // 처음 열었는데 결과가 없으면 바로 계산
  useEffect(() => { if (!sim.result && !sim.busy && !issues.length) void calculate(); }, []);
  const [litOpen, setLitOpen] = useState(false);
  const goLit = () => { setLitOpen(true); setTimeout(() => document.getElementById('sim-lit')?.scrollIntoView({ behavior: 'smooth' }), 50); };
  const toLab = () => {
    const e = designToExperiment(d); upsertExperiment(e); selectExperiment(e.id);
    set({ mode: 'lab', page: 'prepare', toast: `측정 실험을 만들었다: 레시피 ${d.rows.length}종, 기판 ${d.rows.length}장. 기판별 소자 수를 확인하고 측정한다.` });
  };
  const applyCh = (c: SimChange) => { setDesign(applyChange(d, c)); set({ toast: `설계를 바꿨다: ${describeSimChange(c)}. 다시 계산한다.` }); setTimeout(() => void calculate(), 0); };

  return (
    <div className="space-y-4" data-testid="sim">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold"><span className="h-6 w-1.5 rounded bg-accent-blue" />가상 설계 계산기</h1>
        <p className="mt-1 max-w-4xl text-sm text-ink-600">측정 실험과 별개인 연구용 도구다. 레시피 수·τ 범위·편차를 가정으로 넣고, 연구와 같은 OECT 모델로 예상 성능(기억 용량 MC·예측 오차 NARMA10)을 계산해 설계안끼리 비교한다. 실제로 잰 성능이 아니다. 레시피 추가 판단은 측정 실험의 ③에서 한다.</p>
        {!d.source && <p className="mt-2 max-w-4xl rounded border border-amber-300 bg-amber-50 px-3 py-1.5 text-sm text-amber-900" data-testid="sim-assumed">지금 설계의 τ는 직접 넣은 가정값이다. 실제 공정에서 이 τ가 나오는지는 측정해야 안다. 측정한 실험이 있으면 아래 "측정 결과에서 불러오기"로 시작하는 편이 낫다.</p>}
      </div>
      {sim.busy && <div className="sticky top-[60px] z-20 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="sim-busy">{sim.busy.label} · {Math.round(sim.busy.progress * 100)}%
        <div className="mt-1 h-1.5 overflow-hidden rounded bg-blue-100"><div className="h-full bg-accent-blue" style={{ width: `${sim.busy.progress * 100}%` }} /></div></div>}

      <div className="grid gap-4 lg:grid-cols-[minmax(340px,440px)_minmax(0,1fr)]">
        <Panel title="설계안" right={d.source ? <Tag tone={d.edited ? 'amber' : 'green'}>{d.edited ? '측정 결과에서 고침' : '측정 결과에서 불러옴'}</Tag> : <Tag tone="gray">직접 입력</Tag>} bodyClass="space-y-3 p-4">
          <Field label="설계안 이름"><input data-testid="sim-name" className={inputCls} value={d.name} onChange={e => setDesign({ ...d, name: e.target.value })} /></Field>
          {d.source && <p className="rounded bg-ink-50 px-2 py-1.5 text-xs text-ink-600">출처: {d.source.expName} · {d.source.arrayName} · 측정 #{d.source.runIndex} (유효 소자 {d.source.tauS.length}개). 레시피 τ = 측정 평균, 편차 = 측정한 레시피 안 CV.</p>}
          <MeasuredPicker onPick={nd => { setDesign(nd); setTimeout(() => void calculate(), 0); }} />
          <RowsTable d={d} onRows={rows => edit({ rows })} />
          <details className="text-sm" data-testid="sim-fill"><summary className="cursor-pointer text-ink-600">빠르게 채우기 (같은 범위를 로그 등간격으로)</summary><QuickFill onFill={rows => edit({ rows })} N={d.rows.reduce((s, r) => s + r.n, 0)} /></details>
          <Field label="소자 간 편차" hint="같은 레시피 소자들의 τ 변동(CV)"><NumInput value={+(d.cv * 100).toFixed(2)} min={0} max={100} step={1} onChange={v => edit({ cv: v / 100 })} suffix="%" /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="판독 노이즈" className="!grid-cols-1"><NumInput value={sim.noisePct} min={0} step={0.5} onChange={v => setSimSettings({ noisePct: v })} suffix="%" /></Field>
            <Field label="시드 수" className="!grid-cols-1"><NumInput value={sim.seeds} min={2} max={20} step={1} onChange={v => setSimSettings({ seeds: Math.round(v) })} /></Field>
          </div>
          <Issues errors={issues} />
          <Btn kind="primary" testId="sim-calc" className="w-full py-2.5 text-base" disabled={!!issues.length || !!sim.busy} onClick={() => void calculate()}>성능 계산</Btn>
          <div className="flex flex-wrap gap-2 border-t border-ink-100 pt-3">
            <Btn testId="sim-save" onClick={() => { saveDesign(d); set({ toast: `설계안 "${d.name}"을 저장했다.` }); }}>설계안 저장</Btn>
            <Btn onClick={() => setDesign(defaultDesign())}>새 설계안</Btn>
            <Btn kind="primary" testId="sim-to-lab" disabled={!!issues.length} onClick={toLab}>이 설계로 측정 실험 만들기 →</Btn>
          </div>
          <SavedList />
        </Panel>

        <div className="flex min-w-0 flex-col gap-4">
          <Panel title="성능 (시뮬레이션)" right={sim.result && !fresh ? <Tag tone="amber" testId="sim-stale">설계가 바뀌었다 · 다시 계산</Tag> : undefined}>
            {sim.result ? <ResultView d={fresh ? d : sim.result.design} r={sim.result} /> : <Empty>"성능 계산"을 누른다.</Empty>}
          </Panel>
        </div>
      </div>

      <SweepBlock d={d} />
      <Panel title="추천" right={<span className="flex items-center gap-1">근거: <Badge k="sim" /><Badge k="lit" /><Badge k="ai" /></span>}>
        <SimRecs d={d} goLit={goLit} onApply={applyCh} toLab={toLab} />
      </Panel>
      <Panel title="AI에게 물어보기 (선택)" right={<Tag tone="gray">OpenAI API 키 필요</Tag>}><SimAiChat d={d} onApply={applyCh} /></Panel>
      <details id="sim-lit" open={litOpen} onToggle={e => setLitOpen((e.target as HTMLDetailsElement).open)} className="rounded-lg border border-ink-200 bg-white">
        <summary className="cursor-pointer px-4 py-2.5 text-sm font-semibold">문헌 메모 · 추천과 AI가 근거로 쓰는 문헌 (측정 장비와 같이 쓴다)</summary>
        <div className="border-t border-ink-100 p-4"><LitNotes /></div>
      </details>
    </div>
  );
}

function RowsTable({ d, onRows }: { d: SimDesign; onRows: (r: SimRow[]) => void }) {
  const ids = d.rows.map(r => r.id);
  const upd = (i: number, p: Partial<SimRow>) => onRows(d.rows.map((r, k) => k === i ? { ...r, ...p } : r));
  const N = d.rows.reduce((s, r) => s + (r.n || 0), 0);
  return (
    <div>
      <table className="w-full text-sm" data-testid="sim-rows">
        <thead className="text-left text-xs text-ink-500"><tr><th className="py-1">레시피</th><th>τ 가정값</th><th>소자 수</th><th></th></tr></thead>
        <tbody>{d.rows.map((r, i) => <tr key={r.id} className="border-t border-ink-100">
          <td className="py-1 pr-1.5"><span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: recipeColor(ids, r.id) }} /><input className={`${inputCls} py-1`} value={r.label} onChange={e => upd(i, { label: e.target.value })} /></span></td>
          <td className="w-28 pr-1.5"><NumInput value={+(r.tauS * 1e3).toPrecision(4)} min={0.1} step={1} onChange={v => upd(i, { tauS: v / 1e3 })} suffix="ms" /></td>
          <td className="w-20 pr-1.5"><NumInput value={r.n} min={1} step={1} onChange={v => upd(i, { n: Math.round(v) })} /></td>
          <td><button className="px-1 text-ink-400 hover:text-red-600" aria-label="삭제" disabled={d.rows.length <= 1} onClick={() => onRows(d.rows.filter((_, k) => k !== i))}>×</button></td></tr>)}</tbody>
        <tfoot><tr className="border-t border-ink-200 text-ink-700"><td className="py-1.5 font-semibold">레시피 {d.rows.length}종</td><td /><td className="font-semibold" data-testid="sim-N">{N}개</td><td /></tr></tfoot>
      </table>
      <Btn className="mt-1.5" testId="sim-add-row" onClick={() => { const t = d.rows.length ? Math.max(...d.rows.map(r => r.tauS)) * 1.5 : 0.0242; onRows([...d.rows, { id: rowId(), label: `레시피 ${d.rows.length + 1}`, tauS: +t.toPrecision(3), n: 10 }]); }}>+ 레시피 추가</Btn>
    </div>
  );
}

function QuickFill({ onFill, N }: { onFill: (r: SimRow[]) => void; N: number }) {
  const [G, setG] = useState(5), [lo, setLo] = useState(7.65), [hi, setHi] = useState(76.5), [n, setN] = useState(N || 30);
  return (
    <div className="mt-2 grid grid-cols-2 gap-2">
      <Field label="레시피 수" className="!grid-cols-1"><NumInput value={G} min={1} step={1} onChange={v => setG(Math.round(v))} /></Field>
      <Field label="소자 수 합계" className="!grid-cols-1"><NumInput value={n} min={2} step={1} onChange={v => setN(Math.round(v))} /></Field>
      <Field label="τ 최소" className="!grid-cols-1"><NumInput value={lo} min={0.1} step={1} onChange={setLo} suffix="ms" /></Field>
      <Field label="τ 최대" className="!grid-cols-1"><NumInput value={hi} min={0.1} step={1} onChange={setHi} suffix="ms" /></Field>
      <Btn className="col-span-2" testId="sim-fill-go" disabled={!(G >= 1) || !(hi > lo) || !(n >= G)} onClick={() => onFill(logRows(G, lo / 1e3, hi / 1e3, n))}>채우기</Btn>
    </div>
  );
}

function MeasuredPicker({ onPick }: { onPick: (d: SimDesign) => void }) {
  const { experiments, runs, jobsByRun } = useApp();
  const done = runs.filter(r => r.status === 'completed');
  const [open, setOpen] = useState(false);
  const [runId, setRunId] = useState(''), [arr, setArr] = useState('');
  const run = done.find(r => r.id === runId) ?? done[done.length - 1];
  if (!done.length) return null;
  const arrayId = run && run.snapshot.settings.arrayIds.includes(arr) ? arr : run?.snapshot.settings.arrayIds[0];
  return open ? (
    <div className="space-y-2 rounded-md border border-lab-200 bg-lab-50 p-2.5 text-sm" data-testid="sim-picker">
      <div className="font-semibold text-lab-900">측정 결과 불러오기</div>
      <select data-testid="sim-pick-run" className={inputCls} value={run.id} onChange={e => setRunId(e.target.value)}>
        {[...done].reverse().map(r => <option key={r.id} value={r.id}>{experiments.find(e => e.id === r.experimentId)?.name} · 측정 #{r.index} {RUN_LABEL[r.status]}</option>)}</select>
      <select data-testid="sim-pick-array" className={inputCls} value={arrayId} onChange={e => setArr(e.target.value)}>
        {run.snapshot.settings.arrayIds.map(a => <option key={a} value={a}>{run.snapshot.arrays.find(x => x.id === a)?.name}</option>)}</select>
      <div className="flex gap-2"><Btn kind="primary" testId="sim-pick-go" onClick={() => { const e = experiments.find(x => x.id === run.experimentId)!; onPick(fromMeasured(e, run, jobsByRun[run.id] ?? [], arrayId)); setOpen(false); }}>불러오기</Btn>
        <Btn kind="ghost" onClick={() => setOpen(false)}>취소</Btn></div>
    </div>
  ) : <Btn kind="ghost" testId="sim-pick" onClick={() => setOpen(true)}>측정 결과에서 불러오기</Btn>;
}

function SavedList() {
  const { saved, current } = useSim();
  if (!saved.length) return null;
  return (
    <div className="text-sm"><div className="mb-1 text-xs text-ink-500">저장한 설계안</div>
      <ul className="divide-y divide-ink-100 rounded border border-ink-200" data-testid="sim-saved">{[...saved].sort((a, b) => b.updatedAt - a.updatedAt).map(s => (
        <li key={s.id} className={`flex items-center gap-2 px-2 py-1.5 ${s.id === current.id ? 'bg-blue-50' : ''}`}>
          <button className="min-w-0 flex-1 truncate text-left hover:underline" onClick={() => { setDesign(structuredClone(s)); setTimeout(() => void calculate(), 0); }}>{s.name} <span className="text-xs text-ink-500">· {s.rows.length}종 · {s.rows.reduce((a, r) => a + r.n, 0)}개 · {(s.cv * 100).toFixed(0)}%</span></button>
          <button className="text-xs text-ink-400 hover:text-red-600" onClick={() => deleteDesign(s.id)}>삭제</button></li>))}</ul></div>
  );
}

function ResultView({ d, r }: { d: SimDesign; r: NonNullable<ReturnType<typeof useSim.getState>['result']> }) {
  // 소자 τ 한 번 뽑은 예 (시드 0). 레시피별 색
  const strip = useMemo(() => {
    const e = toEngine(d), t = designTaus(e, 0), rows = [...d.rows].sort((a, b) => a.tauS - b.tauS), ids = d.rows.map(x => x.id);
    const pts: { row: number; tauS: number; deviceId: string; group: string; color: string }[] = []; let p = 0;
    rows.forEach(rw => { for (let k = 0; k < rw.n; k++) { pts.push({ row: 0, tauS: t[p], deviceId: `${rw.label} #${k + 1}`, group: rw.id, color: recipeColor(ids, rw.id) }); p++; } });
    const rowsOut = ['설계 (한 번 뽑은 예)'], gaps = [];
    const g = maxGap(pts.map(x => ({ deviceId: x.deviceId, tauS: x.tauS })));
    if (g.computable) gaps.push({ row: 0, loS: g.lo!.tauS, hiS: g.hi!.tauS, ratio: g.ratio!, loId: g.lo!.deviceId, hiId: g.hi!.deviceId });
    if (d.source && !d.edited) {
      rowsOut.push('측정 τ'); const mp = d.source.tauS.map((tau, i) => ({ row: 1, tauS: tau, deviceId: `측정 ${i + 1}`, group: 'measured', color: '#4f595c' }));
      pts.push(...mp); const g2 = maxGap(mp); if (g2.computable) gaps.push({ row: 1, loS: g2.lo!.tauS, hiS: g2.hi!.tauS, ratio: g2.ratio!, loId: g2.lo!.deviceId, hiId: g2.hi!.deviceId });
    }
    const groups = [...rows.map(rw => ({ id: rw.id, label: `${rw.label} (${ms(rw.tauS)})`, color: recipeColor(ids, rw.id) })), ...(d.source && !d.edited ? [{ id: 'measured', label: '측정 소자', color: '#4f595c' }] : [])];
    return { rows: rowsOut, points: pts, gaps, groups };
  }, [d]);
  const p = r.point;
  return (
    <div className="space-y-3" data-testid="sim-result">
      <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
        <Stat label="MC ↑" value={<span data-testid="sim-mc">{pm(p.mc.mean, p.mc.ci)}</span>} sub={`시드 ${r.seeds}회 95% 구간`} />
        <Stat label="NARMA10 NRMSE ↓" value={pm(p.narma.mean, p.narma.ci, 3)} />
        <Stat label="같은 범위 등간격 MC" value={p.mcIdeal.mean.toFixed(2)} sub={`비율 ${p.ratio.mean.toFixed(3)} (1에 가까울수록 범위를 고르게 씀)`} />
        <Stat label="τ 범위 · 최대 공백" value={`${fmtX(p.spanRatio)} · ${fmtX(p.maxGap)}`} sub="시드 평균" />
      </div>
      <TauStrip {...strip} height={strip.rows.length > 1 ? 210 : 160} testId="sim-strip" />
      {r.measured && <table className="w-full text-sm" data-testid="sim-compare"><thead className="text-left text-xs text-ink-500"><tr><th>계산 대상</th><th>소자</th><th>MC</th><th>NARMA10</th><th>비율</th></tr></thead>
        <tbody><tr className="border-t border-ink-100"><td className="py-1">측정 τ 그대로</td><td>{r.measured.n}</td><td>{pm(r.measured.mc.mean, r.measured.mc.ci)}</td><td>{r.measured.narma.mean.toFixed(3)}</td><td>{r.measured.ratio.mean.toFixed(3)}</td></tr>
          <tr className="border-t border-ink-100"><td className="py-1">같은 구성으로 새로 뽑은 소자</td><td>{p.n}</td><td>{pm(p.mc.mean, p.mc.ci)}</td><td>{p.narma.mean.toFixed(3)}</td><td>{p.ratio.mean.toFixed(3)}</td></tr></tbody></table>}
      <p className="text-xs text-ink-500">설계의 τ는 가정값이다. 소자 τ는 레시피 τ × 편차(로그정규)로 시드마다 새로 뽑는다. 판독 노이즈 {r.noisePct}%.</p>
    </div>
  );
}

function SweepBlock({ d }: { d: SimDesign }) {
  const sim = useSim();
  const [cvText, setCv] = useState('0, 5, 10, 20, 30'), [gText, setG] = useState('1, 2, 3, 5, 10');
  const N = d.rows.reduce((s, r) => s + r.n, 0);
  const sw = sim.sweep && sim.sweep.request.sourceArrayId === d.id ? sim.sweep : null;
  const stale = sw && JSON.stringify(sw.request.base) !== JSON.stringify(toEngine(d));
  return (
    <Panel title="설계 탐색: 편차를 키우면? 레시피를 늘리면?" right={stale ? <Tag tone="amber">바뀌기 전 설계 기준</Tag> : undefined}>
      <div className="mb-3 flex flex-wrap items-end gap-3 text-sm">
        <div className="w-56"><Field label="편차 후보 (%)" className="!grid-cols-1"><input data-testid="sim-cvs" className={inputCls} value={cvText} onChange={e => setCv(e.target.value)} /></Field></div>
        <div className="w-56"><Field label="레시피 수 후보" className="!grid-cols-1"><input data-testid="sim-gs" className={inputCls} value={gText} onChange={e => setG(e.target.value)} /></Field></div>
        <Btn kind="primary" testId="sim-sweep" disabled={!!sim.busy || !!validateDesign(d).length} onClick={() => void runSweep(parseList(cvText, 0.01), parseList(gText).map(Math.round).filter(g => g <= N))}>설계 탐색 실행</Btn>
        <span className="text-xs text-ink-500">지금 설계를 기준으로 한 가지씩 바꾼다. 10–20초 걸린다.</span>
      </div>
      {sw ? <SweepView r={sw} /> : <Empty>"설계 탐색 실행"을 누르면 편차·레시피 수를 바꾼 성능을 비교하고, 아래 추천이 생긴다.</Empty>}
    </Panel>
  );
}

function SimRecs({ d, goLit, onApply, toLab }: { d: SimDesign; goLit: () => void; onApply: (c: SimChange) => void; toLab: () => void }) {
  const sim = useSim();
  const sw = sim.sweep && sim.sweep.request.sourceArrayId === d.id ? sim.sweep : null;
  const cards = useMemo(() => simCards(d, sw), [d, sw]);
  const act = (a: Action) => { if (a.kind === 'apply') onApply(a.change); else if (a.kind === 'goto' && a.page === 'measure') toLab(); };
  return <CardGrid cards={cards} goLit={goLit} onAction={act} />;
}

export function simCards(d: SimDesign, sw: ReturnType<typeof useSim.getState>['sweep']): Card[] {
  const cards: Card[] = [];
  const rows = [...d.rows].sort((a, b) => a.tauS - b.tauS);
  let gi = -1, gr = 1; for (let i = 0; i + 1 < rows.length; i++) { const q = rows[i + 1].tauS / rows[i].tauS; if (q > gr) { gr = q; gi = i; } }
  if (gi >= 0 && gr >= 1.6) {
    const t = Math.sqrt(rows[gi].tauS * rows[gi + 1].tauS);
    cards.push({ id: 'sim-gap', title: '레시피 τ 사이 가장 큰 간격에 레시피 추가', tone: 'do', lines: [
      { kind: 'sim', text: `설계의 레시피 τ 중 ${rows[gi].label} ${ms(rows[gi].tauS)}와 ${rows[gi + 1].label} ${ms(rows[gi + 1].tauS)} 사이가 ${fmtX(gr)}로 가장 멀다.` },
      { kind: 'ai', text: `그 사이(약 ${ms(t)})에 레시피를 하나 넣고 다시 계산해 MC가 오르는지 본다. 편차가 크면 이미 메워져 있을 수 있다.` },
      { kind: 'lit', lit: 'gap-coverage', text: '시간상수 분포의 공백과 성능의 관계' },
    ], actions: [{ kind: 'apply', label: `τ ≈ ${ms(t)} 레시피를 넣어 다시 계산`, change: { kind: 'addRecipe', tauS: +t.toPrecision(4) }, rationale: '' }] });
  }
  if (!sw) cards.push({ id: 'sim-nosweep', title: '설계 탐색을 돌리면 편차·레시피 수 추천이 생긴다', tone: 'info', lines: [{ kind: 'ai', text: '위의 "설계 탐색 실행"을 누른다. 지금 설계에서 편차와 레시피 수를 한 가지씩 바꿔 비교한다.' }], actions: [] });
  else cards.push(...sweepCards(sw, (c, what) => ({ kind: 'apply', label: `${what}로 설계 바꾸고 다시 계산`, change: c, rationale: '' })));
  cards.push({ id: 'sim-measure', title: '좋아 보이는 설계는 측정으로 확인한다', tone: 'info', lines: [
    { kind: 'ai', text: '시뮬레이션은 τ만 반영한다. 설계안을 "측정 실험으로 만들기"로 넘겨, 실제로 그 τ가 나오는 공정 조건을 찾고 측정해 확인한다.' },
    { kind: 'lit', lit: 'oect-tau-control', text: 'OECT τ를 원하는 대역으로 옮기는 공정·구조 변수' }],
    actions: [{ kind: 'goto', label: '이 설계로 측정 실험 만들기', page: 'measure' }] });
  return cards;
}

function SimAiChat({ d, onApply }: { d: SimDesign; onApply: (c: SimChange) => void }) {
  const sim = useSim(), lit = useRc(s => s.lit);
  const sw = sim.sweep && sim.sweep.request.sourceArrayId === d.id ? sim.sweep : null;
  const context = () => ({
    note: '대안 계산(시뮬레이터). 설계의 τ는 측정값 또는 가정값이고, 성능은 공핍형 OECT 시뮬레이션 값이다 (실측 아님).',
    design: { name: d.name, recipes: [...d.rows].sort((a, b) => a.tauS - b.tauS).map(r => ({ label: r.label, tau_ms: +(r.tauS * 1e3).toPrecision(4), devices: r.n })), device_to_device_cv: d.cv,
      from_measurement: d.source ? { experiment: d.source.expName, array: d.source.arrayName, run: d.source.runIndex, edited: d.edited } : null },
    result: sim.result && { up_to_date: sim.result.key === resultKey(d, sim.noisePct, sim.seeds), readout_noise_pct: sim.result.noisePct, seeds: sim.result.seeds,
      mc: [sim.result.point.mc.mean, sim.result.point.mc.ci], narma10_nrmse: [sim.result.point.narma.mean, sim.result.point.narma.ci], mc_same_range: sim.result.point.mcIdeal.mean, ratio: sim.result.point.ratio.mean,
      tau_span: sim.result.point.spanRatio, max_gap: sim.result.point.maxGap, measured_tau_as_is: sim.result.measured && { mc: sim.result.measured.mc.mean, narma10: sim.result.measured.narma.mean } },
    design_sweep: sw && { ref_mc_all_distinct: sw.ref.mc.mean, g95: sw.g95, rows: sw.rows.map(r => ({ axis: r.axis, value: r.value, mc: [r.point.mc.mean, r.point.mc.ci], mc_same_range: r.point.mcIdeal.mean, ratio: r.point.ratio.mean, span: r.point.spanRatio, narma10: r.point.narma.mean })) },
    rule_based_recommendations: simCards(d, sw).map(k => ({ title: k.title, lines: k.lines.map(l => `[${l.kind}] ${l.text}`) })),
    literature_notes: lit.filter(n => n.citation.trim()).map(n => ({ key: n.key, topic: n.topic, citation: n.citation, summary: n.summary, stance: n.stance })),
    literature_topics_without_notes: lit.filter(n => !n.citation.trim()).map(n => n.key),
  });
  return <AiChat target={{ mode: 'sim', context, describe: c => validateSimChange(c) ? describeSimChange(c) : null, apply: c => onApply(c as SimChange), applyLabel: '이 제안을 설계에 적용하고 다시 계산',
    quick: ['이 설계에서 MC를 올리려면 무엇을 먼저 바꿔 볼까?', '편차를 키운 효과가 범위 효과인지 어떻게 확인할까?', '레시피 수를 줄여도 될까?'],
    sends: '설계안(레시피 τ 가정값·소자 수·편차), 시뮬레이션 결과, 설계 탐색, 추천, 채운 문헌 메모' }} />;
}

export { fmtMs, fmtPct };
