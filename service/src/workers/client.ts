// Worker 호출 래퍼. Worker를 쓸 수 없는 환경(단위 테스트 등)에서는 같은 함수를 바로 실행한다.
import type { FitResult, PulseSettings } from '../domain/types';
import { measuredResponse, pulseOffS } from '../core/generate';
import { fitRelaxation } from '../core/fit';
import MeasureWorker from './measure.worker.ts?worker&inline';

let worker: Worker | null = null, seq = 1, broken = false;   // broken: Worker를 띄울 수 없는 환경 → 화면 스레드에서 계산
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

function getWorker(): Worker | null {
  if (broken || typeof Worker === 'undefined') return null;
  if (!worker) {
    try { worker = new MeasureWorker(); } catch { broken = true; return null; }
    worker.onmessage = (ev: MessageEvent) => {
      const p = pending.get(ev.data.id); if (!p) return; pending.delete(ev.data.id);
      ev.data.ok ? p.resolve(ev.data) : p.reject(new Error(ev.data.error));
    };
    worker.onerror = e => { e.preventDefault?.(); broken = true; for (const p of pending.values()) p.reject(new WorkerUnavailable(e.message)); pending.clear(); worker?.terminate(); worker = null; };
  }
  return worker;
}
class WorkerUnavailable extends Error {}

function call<T>(msg: any, transfer: Transferable[] = []): Promise<T> {
  const w = getWorker();
  if (!w) return Promise.reject(new Error('no worker'));
  const id = seq++;
  return new Promise<T>((resolve, reject) => { pending.set(id, { resolve, reject }); w.postMessage({ ...msg, id }, transfer); });
}

export async function synthesize(a: { trueTauS: number; pulse: PulseSettings; noisePct: number; runSeed: number; arrayId: string; deviceId: string; repeatIndex: number }) {
  const local = () => ({ y: measuredResponse(a.trueTauS, a.pulse, a.noisePct, a), dtS: a.pulse.dtS, t0S: pulseOffS(a.pulse) });
  if (!getWorker()) return local();
  try { const r = await call<{ y: Float32Array; dtS: number; t0S: number }>({ type: 'measure', ...a }); return { y: r.y, dtS: r.dtS, t0S: r.t0S }; }
  catch (e) { if (e instanceof WorkerUnavailable) return local(); throw e; }
}

export async function fitInWorker(y: Float32Array, dtS: number, t0S: number): Promise<FitResult> {
  if (!getWorker()) return fitRelaxation(y, dtS, t0S);
  const copy = new Float32Array(y);           // 원본은 화면·저장용으로 남긴다
  try { const r = await call<{ fit: FitResult }>({ type: 'fit', y: copy, dtS, t0S }, [copy.buffer]); return r.fit; }
  catch (e) { if (e instanceof WorkerUnavailable) return fitRelaxation(y, dtS, t0S); throw e; }
}
