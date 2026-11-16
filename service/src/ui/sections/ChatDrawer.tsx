// 설계 상의 창: 측정 실험 어디서든 열 수 있는 AI 대화. 사이트는 규칙과 시뮬레이션으로 제안하고,
// 그 제안을 실제로 할 수 있는지(물질·공정 제약, 대안)는 실험자가 여기서 상의한다. 대화는 창을 닫아도 남는다.
import { useApp } from '../../store/app';
import { useExperiment } from '../hooks';
import { LabAiChat } from './Assistant';

export function ChatDrawer() {
  const { chatOpen, chatDraft, mode, set } = useApp();
  const exp = useExperiment();
  if (mode !== 'lab' || !exp) return null;
  return <>
    {!chatOpen && <button data-testid="chat-open" onClick={() => set({ chatOpen: true })}
      className="fixed bottom-5 right-5 z-40 flex items-center gap-2 rounded-full bg-lab-700 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-lab-800">
      <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>설계 상의</button>}
    <aside data-testid="chat-drawer" aria-hidden={!chatOpen} className={`fixed inset-y-0 right-0 z-40 flex w-full max-w-[460px] flex-col border-l border-ink-200 bg-white shadow-2xl transition-transform ${chatOpen ? 'translate-x-0' : 'translate-x-full'}`}>
      <header className="flex items-center gap-2 bg-lab-800 px-4 py-2.5 text-white">
        <h2 className="flex-1 text-base font-semibold">설계 상의 <span className="text-xs font-normal text-lab-100">· {exp.name}</span></h2>
        <button data-testid="chat-close" aria-label="닫기" className="rounded px-2 text-2xl leading-none hover:bg-lab-700" onClick={() => set({ chatOpen: false })}>×</button>
      </header>
      <p className="border-b border-ink-100 px-4 py-2 text-xs text-ink-600">사이트가 제안한 레시피(τ)를 실제로 만들 수 있는지, 못 만들면 무엇을 대신할지 AI와 상의한다. 답마다 근거(측정 데이터 / 계산 / AI 추정 / 문헌)가 표시된다.</p>
      <div className="min-h-0 flex-1 overflow-y-auto p-3"><LabAiChat draft={chatDraft} onDraftUsed={() => set({ chatDraft: null })} /></div>
    </aside>
  </>;
}
