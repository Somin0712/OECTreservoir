// Reservoir Computing 시뮬레이션 결과와 문헌 메모 저장 (IndexedDB meta 저장소)
import { create } from 'zustand';
import * as DB from './db';
import type { RcPoint, SweepResult } from '../rc/rc';

export interface MeasuredEval {
  key: string;                       // runId|arrayId|noise|seeds
  experimentId: string; runId: string; runIndex: number; arrayId: string; arrayName: string;
  noisePct: number; seeds: number;
  nValid: number; nIncluded: number; recipes: string[];
  partial: boolean; failedExcluded: number;
  betweenDeviceCv: number | null; loTargetS: number; hiTargetS: number;
  point: RcPoint; version: string; createdAt: number;
}
export interface LitNote { key: string; topic: string; citation: string; summary: string; stance: '' | '지지' | '반대' | '조건부'; updatedAt: number | null }

// 추천 카드가 근거로 가리키는 문헌 주제. 인용은 비워 두고 사용자가 채운다 (AI가 문헌을 지어내지 않도록).
export const DEFAULT_LIT: LitNote[] = [
  { key: 'tau-diversity', topic: '시간상수 다양성과 Reservoir Computing 기억 성능(MC)', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'gap-coverage', topic: '시간상수 분포의 공백·고른 정도와 성능', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'd2d-variation', topic: '소자 간 편차를 reservoir 다양성으로 쓰는 연구', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'variation-control', topic: '소자 간 편차를 의도적으로 키우거나 줄이는 공정 방법', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'recipe-count', topic: '공정 레시피 수와 제작 비용·수율', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'oect-tau-control', topic: 'OECT 시간상수를 조절하는 공정·구조 변수', citation: '', summary: '', stance: '', updatedAt: null },
  { key: 'device-model', topic: '시뮬레이션 소자 모델 (공핍형 OECT)', citation: 'Landry et al. (2024) — 프로젝트 노트북·oect-sim 엔진이 쓰는 식과 파라미터의 출처. 서지 정보 확인 후 보완', summary: '', stance: '', updatedAt: null },
];

interface RcState {
  evals: Record<string, MeasuredEval[]>;      // 실험 ID → 측정 어레이 평가 목록
  sweeps: Record<string, SweepResult | null>; // 실험 ID → 마지막 설계 탐색
  lit: LitNote[];
  busy: { label: string; progress: number } | null;
  set: (p: Partial<RcState>) => void;
}
export const useRc = create<RcState>(set => ({ evals: {}, sweeps: {}, lit: DEFAULT_LIT, busy: null, set: p => set(p) }));

export async function loadRcStore() {
  const evals = (await DB.getMeta<Record<string, MeasuredEval[]>>('rcEvals')) ?? {};
  const sweeps = (await DB.getMeta<Record<string, SweepResult | null>>('rcSweeps')) ?? {};
  const saved = (await DB.getMeta<LitNote[]>('litNotes')) ?? [];
  const lit = [...DEFAULT_LIT.map(d => saved.find(s => s.key === d.key) ?? d), ...saved.filter(s => !DEFAULT_LIT.some(d => d.key === s.key))];
  useRc.getState().set({ evals, sweeps, lit });
}
export function addEval(e: MeasuredEval) {
  const s = useRc.getState(); const list = (s.evals[e.experimentId] ?? []).filter(x => x.key !== e.key);
  const evals = { ...s.evals, [e.experimentId]: [...list, e] }; s.set({ evals }); void DB.setMeta('rcEvals', evals);
}
export function clearEvals(expId: string) {
  const s = useRc.getState(); const evals = { ...s.evals, [expId]: [] }; s.set({ evals }); void DB.setMeta('rcEvals', evals);
}
export function setSweep(expId: string, r: SweepResult | null) {
  const s = useRc.getState(); const sweeps = { ...s.sweeps, [expId]: r }; s.set({ sweeps }); void DB.setMeta('rcSweeps', sweeps);
}
export function saveLit(lit: LitNote[]) { useRc.getState().set({ lit }); void DB.setMeta('litNotes', lit); }
export const litFilled = (n: LitNote | undefined) => !!n && n.citation.trim().length > 0;
