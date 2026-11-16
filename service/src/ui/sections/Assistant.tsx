import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp, upsertExperiment, selectExperiment, updateSettings, settingsFor, currentExp } from '../../store/app';
import { useRc, saveLit, litFilled, type LitNote } from '../../store/rc';
import { recommend, contextForAi, type Card, type Action, type EvidenceKind } from '../../assistant/rules';
import { buildNextExperiment, describeChange, validateChange, type Change } from '../../assistant/nextExp';
import { AI_MODEL_SUGGESTIONS, DEFAULT_MODEL, INSTRUCTIONS, askAI, extractDesign, stripDesign, type ChatMsg } from '../../assistant/ai';
import { useExperiment, useRunsOf } from '../hooks';
import { latestRun, summaries } from '../../assistant/rules';
import { Btn, inputCls } from '../components/ui';

const EV: Record<EvidenceKind, { label: string; cls: string }> = {
  measured: { label: '측정 데이터', cls: 'bg-lab-100 text-lab-900 border-lab-300' },
  sim: { label: '계산', cls: 'bg-blue-100 text-blue-900 border-blue-300' },
  lit: { label: '문헌', cls: 'bg-violet-100 text-violet-900 border-violet-300' },
  ai: { label: 'AI 추정', cls: 'bg-orange-100 text-orange-900 border-orange-300' },
};
export const Badge = ({ k, children }: { k: EvidenceKind; children?: ReactNode }) =>
  <span className={`mr-1.5 inline-flex shrink-0 items-center whitespace-nowrap rounded border px-1.5 py-px text-[10.5px] font-semibold ${EV[k].cls}`}>{children ?? EV[k].label}</span>;

export function useCtx() {
  const exp = useExperiment()!;
  const runs = useRunsOf(exp.id);
  const jobsByRun = useApp(s => s.jobsByRun);
  const evals = useRc(s => s.evals[exp.id]) ?? [];
  const sweep = useRc(s => s.sweeps[exp.id]) ?? null;
  const ctx = useMemo(() => ({ exp, runs, jobsByRun, evals, sweep }), [exp, runs, jobsByRun, evals, sweep]);
  const cards = useMemo(() => recommend(ctx), [ctx]);
  return { ctx, cards };
}

function createNext(change: Change, rationale: string) {
  const exp = currentExp();
  if (!exp || !validateChange(change, exp)) { useApp.getState().set({ toast: '이 제안은 지금 실험에 적용할 수 없다 (어레이 ID나 값 확인).' }); return; }
  if (change.kind === 'addRecipe') {          // 빈틈 메우기 = 같은 어레이에 다음 배치 추가
    useApp.getState().set({ mode: 'lab', page: 'next', batchPrefill: { arrayId: change.arrayId, tauS: change.tauS }, toast: '새 레시피 계획에 목표 τ를 채웠다. 기판 수·소자 수를 확인하고 추가한다.' });
    setTimeout(() => window.scrollTo({ top: 0, behavior: 'smooth' }), 50);
    return;
  }
  const st = useApp.getState();
  const run = latestRun({ exp, runs: st.runs.filter(r => r.experimentId === exp.id), jobsByRun: st.jobsByRun, evals: [], sweep: null });
  const means: Record<string, number> = {};
  if (run) for (const { s } of summaries({ exp, runs: [run], jobsByRun: st.jobsByRun, evals: [], sweep: null }))
    for (const r of s.recipes) if (r.meanS != null && r.n > 0) means[r.recipeId] = means[r.recipeId] ? Math.sqrt(means[r.recipeId] * r.meanS) : r.meanS;
  const next = buildNextExperiment(exp, change, rationale, means);
  upsertExperiment(next); selectExperiment(next.id);
  useApp.getState().set({ page: 'prepare', toast: `다음 실험을 만들었다: 대조 C + 처리 T (${describeChange(change, exp)}). 기판별 소자 수를 확인하고 측정한다.` });
}

function doAction(a: Action) {
  const s = useApp.getState();
  if (a.kind === 'goto') s.set({ page: a.page });
  else if (a.kind === 'next') createNext(a.change, a.rationale);
  else if (a.kind === 'settings') {
    const exp = currentExp(); if (!exp) return;
    const st = settingsFor(exp.id);
    updateSettings(exp.id, { ...st, repeats: a.patch.repeats ?? st.repeats, noisePct: a.patch.noisePct ?? st.noisePct, pulse: { ...st.pulse, relaxS: a.patch.relaxS ?? st.pulse.relaxS } });
    s.set({ page: 'measure', toast: '측정 조건을 바꿨다. 다음 측정에 쓰인다.' });
  }
}

export function Recommendations({ goLit, limit }: { goLit: () => void; limit?: number }) {
  const { cards } = useCtx();
  return <CardGrid cards={limit ? cards.slice(0, limit) : cards} goLit={goLit} onAction={doAction} />;
}

export function CardGrid({ cards, goLit, onAction }: { cards: Card[]; goLit: () => void; onAction: (a: Action) => void }) {
  const lit = useRc(s => s.lit);
  return (
    <div className="grid gap-3 lg:grid-cols-2" data-testid="as-recs">
      {cards.map(c => <CardView key={c.id} c={c} lit={lit} goLit={goLit} onAction={onAction} />)}
    </div>
  );
}

function CardView({ c, lit, goLit, onAction }: { c: Card; lit: LitNote[]; goLit: () => void; onAction: (a: Action) => void }) {
  const tone = { do: 'border-l-lab-600', check: 'border-l-amber-500', info: 'border-l-ink-300' }[c.tone];
  return (
    <article data-testid={`card-${c.id}`} className={`rounded-md border border-ink-200 border-l-4 ${tone} bg-white p-3 shadow-sm`}>
      <h3 className="mb-1.5 text-sm font-semibold text-ink-900">{c.title}</h3>
      <ul className="space-y-1.5 text-[13px] leading-snug text-ink-800">
        {c.lines.map((l, i) => {
          if (l.kind === 'lit') {
            const n = lit.find(x => x.key === l.lit);
            return <li key={i} className="flex items-start">{litFilled(n)
              ? <><Badge k="lit">문헌</Badge><span><span className="text-ink-600">{l.text}: </span>{n!.citation}{n!.stance && <span className="text-ink-500"> ({n!.stance})</span>}</span></>
              : <><span className="mr-1.5 inline-flex shrink-0 rounded border border-dashed border-violet-300 px-1.5 py-px text-[10.5px] font-semibold text-violet-700">문헌 미입력</span>
                  <span className="text-ink-600">{l.text}. <button className="text-violet-700 underline" onClick={goLit}>문헌 메모에 채우기</button></span></>}</li>;
          }
          return <li key={i} className="flex items-start"><Badge k={l.kind} /><span>{l.text}</span></li>;
        })}
      </ul>
      {c.actions.length > 0 && <div className="mt-2.5 flex flex-wrap gap-2">{c.actions.map((a, i) =>
        <Btn key={i} kind={a.kind === 'next' || a.kind === 'apply' ? 'primary' : 'secondary'} testId={`act-${c.id}-${i}`} className="text-xs" onClick={() => onAction(a)}>{a.label}</Btn>)}</div>}
    </article>
  );
}

// ── AI 대화 (OpenAI) ──
let sessionKey = '';                    // 기본: 이 탭 메모리에만
const LS = 'oect-lab-openai-key', LS_MODEL = 'oect-lab-openai-model';
const lsGet = (k: string) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const lsSet = (k: string, v: string | null) => { try { v ? localStorage.setItem(k, v) : localStorage.removeItem(k); } catch { /* 저장소 없음 */ } };

export interface ChatTarget {
  mode: 'lab' | 'sim';
  context: () => unknown;                                   // 보낼 요약
  describe: (change: unknown) => string | null;             // 제안 설명 (적용할 수 없으면 null)
  apply: (change: unknown, rationale: string) => void;
  applyLabel: string;
  quick: string[];
  sends: string;                                            // 보내는 내용 안내
}

export function LabAiChat({ draft, onDraftUsed }: { draft?: string | null; onDraftUsed?: () => void } = {}) {
  const { ctx, cards } = useCtx();
  const lit = useRc(s => s.lit);
  const exp = useExperiment();
  return <AiChat target={{ mode: 'lab', context: () => contextForAi(ctx, cards, lit),
    describe: c => exp && validateChange(c, exp) ? describeChange(c as Change, exp) : null,
    apply: (c, r) => createNext(c as Change, `[AI 대화 제안] ${r}`), applyLabel: '이 제안을 다음 단계로 적용',
    quick: ['지금 결과로 레시피를 더 만들어야 할까?', '제안된 τ 자리에 물질·공정을 더 만들 수 없다면 다른 방법은?', '새 레시피의 공정 조건을 어떻게 정하면 목표 τ에 가까워질까?', '지금 결과에서 조심해서 해석해야 할 점은?'],
    sends: '레시피·기판 구성, 측정 요약, 예상 성능 계산, 추천, 채운 문헌 메모 (원시 파형과 모의 장비 내부 값은 보내지 않는다)' }} draft={draft} onDraftUsed={onDraftUsed} />;
}

export function AiChat({ target, draft, onDraftUsed }: { target: ChatTarget; draft?: string | null; onDraftUsed?: () => void }) {
  const [key, setKey] = useState(() => sessionKey || lsGet(LS));
  const [active, setActive] = useState(() => sessionKey || lsGet(LS));     // 사용 중인 키
  const [remember, setRemember] = useState(() => !!lsGet(LS));
  const [model, setModel] = useState(() => lsGet(LS_MODEL) || DEFAULT_MODEL);
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => { if (draft) { setInput(draft); onDraftUsed?.(); } }, [draft]);
  const saveKey = (k: string, rem: boolean) => { sessionKey = k; setActive(k); lsSet(LS, rem && k ? k : null); };
  const send = async (text: string) => {
    if (!text.trim() || !active) return;
    const hist = [...msgs, { role: 'user' as const, content: text.trim() }];
    setMsgs(hist); setInput(''); setBusy(true); setErr(null);
    abort.current = new AbortController();
    try { const ans = await askAI(active, model.trim(), INSTRUCTIONS[target.mode], target.context(), hist, abort.current.signal); setMsgs([...hist, { role: 'assistant', content: ans }]); }
    catch (e) { setErr((e as Error).name === 'AbortError' ? '중단했다.' : `요청 실패: ${(e as Error).message}. 인터넷 연결, API 키, 모델 이름을 확인한다.`); }
    finally { setBusy(false); }
  };
  return (
    <div className="flex flex-col rounded-md border border-ink-200" data-testid="ai-chat">
      <div className="space-y-2 border-b border-ink-100 p-3 text-sm">
        {!active ? <>
          <p className="text-xs text-ink-600">OpenAI API 키가 있으면 지금 화면의 결과를 바탕으로 자유롭게 물어볼 수 있다. 인터넷이 필요하고 사용량만큼 요금이 나간다. 키 없이도 위의 추천은 그대로 쓸 수 있다.</p>
          <input data-testid="ai-key" type="password" autoComplete="off" placeholder="sk-..." className={inputCls} value={key} onChange={e => setKey(e.target.value)} />
          <label className="flex items-center gap-1.5 text-xs text-ink-600"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />이 브라우저에 키 저장 (공용 PC에서는 끄기)</label>
          <Btn kind="primary" testId="ai-key-save" disabled={!key.trim()} onClick={() => { saveKey(key.trim(), remember); setKey(key.trim()); }}>키 사용</Btn>
        </> : <div className="flex flex-wrap items-center gap-2">
          <label className="flex flex-1 items-center gap-2 text-xs text-ink-600">모델
            <input data-testid="ai-model" list="ai-models" className={`${inputCls} py-1 text-xs`} value={model} onChange={e => { setModel(e.target.value); lsSet(LS_MODEL, e.target.value.trim()); }} />
            <datalist id="ai-models">{AI_MODEL_SUGGESTIONS.map(m => <option key={m} value={m} />)}</datalist></label>
          <Btn kind="ghost" className="text-xs" onClick={() => { saveKey('', false); setKey(''); setRemember(false); }}>키 지우기</Btn>
        </div>}
        <p className="text-[11px] text-ink-500">보내는 내용: {target.sends}. 모델 이름은 내 OpenAI 계정에서 쓸 수 있는 것으로 적는다.</p>
      </div>
      <div className="max-h-[480px] min-h-[80px] space-y-3 overflow-y-auto p-3" data-testid="ai-log">
        {!msgs.length && active && <div className="space-y-1.5">{target.quick.map(q => <button key={q} onClick={() => void send(q)} className="block w-full rounded-md border border-ink-200 px-2.5 py-1.5 text-left text-xs hover:bg-lab-50">{q}</button>)}</div>}
        {msgs.map((m, i) => m.role === 'user'
          ? <div key={i} className="ml-8 rounded-lg bg-lab-50 px-3 py-2 text-sm">{m.content}</div>
          : <AiAnswer key={i} text={m.content} target={target} />)}
        {busy && <div className="text-xs text-ink-500">답을 기다리는 중… <button className="underline" onClick={() => abort.current?.abort()}>중단</button></div>}
        {err && <div className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-800">{err}</div>}
      </div>
      <form className="flex gap-2 border-t border-ink-200 p-2" onSubmit={e => { e.preventDefault(); void send(input); }}>
        <textarea data-testid="ai-input" rows={2} className={`${inputCls} resize-none`} placeholder={active ? '질문 입력 (Enter 전송, Shift+Enter 줄바꿈)' : '먼저 API 키를 넣는다'} disabled={!active || busy}
          value={input} onChange={e => setInput(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(input); } }} />
        <Btn type="submit" kind="primary" className="shrink-0 whitespace-nowrap" testId="ai-send" disabled={!active || busy || !input.trim()}>전송</Btn>
      </form>
    </div>
  );
}

const TAG_RE = /\[(측정 데이터|시뮬레이션|AI 추정|문헌 필요[^\]]*|문헌[^\]]*)\]/g;
function AiAnswer({ text, target }: { text: string; target: ChatTarget }) {
  const design = extractDesign(text);
  const desc = design ? target.describe(design.change) : null;
  const body = stripDesign(text);
  const render = (line: string) => {
    const out: ReactNode[] = []; let last = 0; let m: RegExpExecArray | null; TAG_RE.lastIndex = 0;
    while ((m = TAG_RE.exec(line))) {
      out.push(line.slice(last, m.index));
      const t = m[1], k: EvidenceKind = t === '측정 데이터' ? 'measured' : t === '시뮬레이션' ? 'sim' : t === 'AI 추정' ? 'ai' : 'lit';
      out.push(t.startsWith('문헌 필요') ? <span key={m.index} className="mr-1 inline-flex rounded border border-dashed border-violet-300 px-1.5 py-px text-[10.5px] font-semibold text-violet-700">{t}</span> : <Badge key={m.index} k={k}>{k === 'lit' ? t : undefined}</Badge>);
      last = m.index + m[0].length;
    }
    out.push(line.slice(last)); return out;
  };
  return (
    <div className="rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13px] leading-relaxed" data-testid="ai-answer">
      {body.split('\n').map((l, i) => <p key={i} className={l.trim() ? '' : 'h-2'}>{render(l)}</p>)}
      {design && <div className="mt-2 rounded border border-lab-200 bg-lab-50 p-2 text-xs">
        <div className="font-semibold">제안{desc ? `: ${desc}` : ''}</div>
        {design.rationale && <div className="text-ink-600">{design.rationale}</div>}
        {desc ? <Btn kind="primary" className="mt-1.5 text-xs" testId="ai-apply" onClick={() => target.apply(design.change, design.rationale)}>{target.applyLabel}</Btn>
          : <div className="mt-1 text-red-700">지금 화면에 적용할 수 없는 제안이다 (ID나 값 확인).</div>}
      </div>}
    </div>
  );
}

// ── 문헌 메모 ──
export function LitNotes() {
  const lit = useRc(s => s.lit);
  const [draft, setDraft] = useState<LitNote[]>(lit);
  const dirty = JSON.stringify(draft) !== JSON.stringify(lit);
  const upd = (i: number, p: Partial<LitNote>) => setDraft(draft.map((n, k) => k === i ? { ...n, ...p, updatedAt: Date.now() } : n));
  return (
    <div className="space-y-3" data-testid="as-lit">
      <p className="text-xs text-ink-600">추천 카드가 근거로 가리키는 주제다. 읽은 문헌을 여기에 적으면 카드와 AI 대화가 그 문헌만 인용한다. 비워 둔 주제는 '문헌 미입력'으로 표시되고, AI는 문헌을 지어내지 않고 '문헌 필요'로 표시한다.</p>
      <div className="grid gap-3 lg:grid-cols-2">{draft.map((n, i) => (
        <div key={n.key} className="rounded-md border border-ink-200 p-2.5">
          <div className="mb-1 flex items-center gap-2">{n.key.startsWith('custom-') ? <input className={`${inputCls} py-1 text-sm font-semibold`} value={n.topic} onChange={e => upd(i, { topic: e.target.value })} /> : <span className="text-sm font-semibold">{n.topic}</span>}{litFilled(n) ? <Badge k="lit">입력됨</Badge> : <span className="text-[11px] text-ink-400">미입력</span>}</div>
          <textarea data-testid={`lit-cite-${n.key}`} rows={2} className={`${inputCls} text-xs`} placeholder="인용 (저자, 연도, 제목, 학술지, DOI)" value={n.citation} onChange={e => upd(i, { citation: e.target.value })} />
          <textarea rows={2} className={`${inputCls} mt-1 text-xs`} placeholder="핵심 내용 한두 줄 (조건·수치 포함)" value={n.summary} onChange={e => upd(i, { summary: e.target.value })} />
          <select className={`${inputCls} mt-1 w-auto py-1 text-xs`} value={n.stance} onChange={e => upd(i, { stance: e.target.value as LitNote['stance'] })}>
            <option value="">우리 가설과의 관계</option><option>지지</option><option>반대</option><option>조건부</option></select>
        </div>))}</div>
      <Btn kind="secondary" className="w-full" onClick={() => setDraft([...draft, { key: `custom-${Date.now().toString(36)}`, topic: '새 주제', citation: '', summary: '', stance: '', updatedAt: Date.now() }])}>+ 주제 추가</Btn>
      <div className="sticky bottom-0 flex gap-2 bg-white py-2"><Btn kind="primary" testId="lit-save" disabled={!dirty} onClick={() => saveLit(draft)}>저장</Btn>{dirty && <Btn kind="ghost" onClick={() => setDraft(lit)}>되돌리기</Btn>}</div>
    </div>
  );
}
