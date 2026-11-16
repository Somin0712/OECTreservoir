// 계산용 시뮬레이터 상태 (IndexedDB meta 'sim'에 저장)
import { create } from 'zustand';
import * as DB from './db';
import { defaultDesign, toEngine, type SimDesign } from '../sim/design';
import type { RcPoint, SweepResult } from '../rc/rc';
import { rcMeasured, rcSweep, rcDesign } from '../rc/client';

export interface SimResult { key: string; design: SimDesign; noisePct: number; seeds: number; point: RcPoint; measured: RcPoint | null; at: number }
interface SimState {
  current: SimDesign;
  saved: SimDesign[];
  result: SimResult | null;
  sweep: SweepResult | null;
  noisePct: number; seeds: number;
  busy: { label: string; progress: number } | null;
  set: (p: Partial<SimState>) => void;
}
export const useSim = create<SimState>(set => ({ current: defaultDesign(), saved: [], result: null, sweep: null, noisePct: 1, seeds: 5, busy: null, set: p => set(p) }));

const persistSim = () => { const s = useSim.getState(); void DB.setMeta('sim', { current: s.current, saved: s.saved, result: s.result, sweep: s.sweep, noisePct: s.noisePct, seeds: s.seeds }); };
export async function loadSimStore() {
  const v = await DB.getMeta<Partial<SimState>>('sim');
  if (v) useSim.getState().set({ current: v.current ?? defaultDesign(), saved: v.saved ?? [], result: v.result ?? null, sweep: v.sweep ?? null, noisePct: v.noisePct ?? 1, seeds: v.seeds ?? 5 });
}
export function setDesign(d: SimDesign) { useSim.getState().set({ current: d }); persistSim(); }
export function setSimSettings(p: { noisePct?: number; seeds?: number }) { useSim.getState().set(p); persistSim(); }
export function saveDesign(d: SimDesign) {
  const s = useSim.getState(); const saved = [...s.saved.filter(x => x.id !== d.id), { ...d, updatedAt: Date.now() }];
  s.set({ saved, current: d }); persistSim();
}
export function deleteDesign(id: string) { const s = useSim.getState(); s.set({ saved: s.saved.filter(x => x.id !== id) }); persistSim(); }

export const resultKey = (d: SimDesign, noise: number, seeds: number) => JSON.stringify([d.rows.map(r => [r.tauS, r.n]), d.cv, noise, seeds, d.source && !d.edited ? d.source.runIndex + d.source.arrayId : null]);

export async function calculate() {
  const s = useSim.getState(), d = s.current, prog = (label: string) => (f: number) => useSim.getState().set({ busy: { label, progress: f } });
  try {
    useSim.getState().set({ busy: { label: '성능 계산', progress: 0 } });
    const point = await rcDesign(toEngine(d), s.noisePct, s.seeds, prog('성능 계산'));
    let measured: RcPoint | null = null;
    if (d.source && !d.edited && d.source.tauS.length >= 2) measured = await rcMeasured(d.source.tauS, s.noisePct, s.seeds, 777, prog('측정 τ 그대로 계산'));
    useSim.getState().set({ result: { key: resultKey(d, s.noisePct, s.seeds), design: structuredClone(d), noisePct: s.noisePct, seeds: s.seeds, point, measured, at: Date.now() } });
    persistSim();
  } finally { useSim.getState().set({ busy: null }); }
}

export async function runSweep(cvs: number[], Gs: number[]) {
  const s = useSim.getState(), d = s.current;
  try {
    useSim.getState().set({ busy: { label: '설계 탐색', progress: 0 } });
    const r = await rcSweep({ base: toEngine(d), cvs, Gs, noisePct: s.noisePct, seeds: s.seeds, sourceArrayId: d.id }, f => useSim.getState().set({ busy: { label: '설계 탐색', progress: f } }));
    useSim.getState().set({ sweep: r }); persistSim();
  } finally { useSim.getState().set({ busy: null }); }
}
