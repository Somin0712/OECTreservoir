// RC 계산 Worker 호출. Worker가 없으면(테스트 등) 같은 함수를 바로 실행한다.
import RcWorker from './rc.worker.ts?worker&inline';
import { PYTHON, py } from '../backend/python';
import { evaluateMeasured, evaluateDesign, evaluateAddition, sweep, type RcPoint, type SweepRequest, type SweepResult, type Design, type AdditionOption, type AdditionResult } from './rc';

let w: Worker | null = null, seq = 1, broken = false;
class WorkerUnavailable extends Error {}
const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; prog?: (f: number) => void }>();
function worker() {
  if (broken || typeof Worker === 'undefined') return null;
  if (!w) {
    try { w = new RcWorker(); } catch { broken = true; return null; }
    w.onmessage = ev => {
      const p = pending.get(ev.data.id); if (!p) return;
      if ('progress' in ev.data) { p.prog?.(ev.data.progress); return; }
      pending.delete(ev.data.id); ev.data.ok ? p.res(ev.data.result) : p.rej(new Error(ev.data.error));
    };
    w.onerror = e => { e.preventDefault?.(); broken = true; for (const p of pending.values()) p.rej(new WorkerUnavailable(e.message)); pending.clear(); w?.terminate(); w = null; };
  }
  return w;
}
function call<T>(msg: object, prog?: (f: number) => void): Promise<T> {
  const ww = worker(); const id = seq++;
  if (!ww) return Promise.reject(new Error('no worker'));
  return new Promise<T>((res, rej) => { pending.set(id, { res, rej, prog }); ww.postMessage({ ...msg, id }); });
}
// Worker를 못 띄우면 화면 스레드에서 계산한다 (계산 중 화면이 잠깐 멈출 수 있음)
const fallback = <T,>(p: Promise<T>, local: () => T) => p.catch(e => { if (e instanceof WorkerUnavailable) return local(); throw e; });
// Python 버전: 같은 계산을 서버가 한다 (끝나면 진행률 100%)
const viaPy = <T,>(path: string, body: unknown, prog?: (f: number) => void) => py<T>(path, body).then(r => { prog?.(1); return r; });
export const rcMeasured = (tauS: number[], noisePct: number, seeds: number, salt: number, prog?: (f: number) => void): Promise<RcPoint> =>
  PYTHON ? viaPy('rc/measured', { tauS, noisePct, seeds, salt }, prog) : worker() ? fallback(call<RcPoint>({ type: 'measured', tauS, noisePct, seeds, salt }, prog), () => evaluateMeasured(tauS, noisePct, seeds, salt)) : Promise.resolve(evaluateMeasured(tauS, noisePct, seeds, salt));
export const rcDesign = (design: Design, noisePct: number, seeds: number, prog?: (f: number) => void): Promise<RcPoint> =>
  PYTHON ? viaPy('rc/design', { design, noisePct, seeds }, prog) : worker() ? fallback(call<RcPoint>({ type: 'design', design, noisePct, seeds }, prog), () => evaluateDesign(design, noisePct, seeds)) : Promise.resolve(evaluateDesign(design, noisePct, seeds));
export const rcSweep = (req: SweepRequest, prog?: (f: number) => void): Promise<SweepResult> =>
  PYTHON ? viaPy('rc/sweep', req, prog) : worker() ? fallback(call<SweepResult>({ type: 'sweep', req }, prog), () => sweep(req, prog)) : Promise.resolve(sweep(req, prog));
export const rcAddition = (tauS: number[], options: AdditionOption[], cv: number, noisePct: number, seeds: number, salt: number, prog?: (f: number) => void): Promise<AdditionResult[]> =>
  PYTHON ? viaPy('rc/addition', { tauS, options, cv, noisePct, seeds, salt }, prog) : worker() ? fallback(call<AdditionResult[]>({ type: 'addition', tauS, options, cv, noisePct, seeds, salt }, prog), () => evaluateAddition(tauS, options, cv, noisePct, seeds, salt)) : Promise.resolve(evaluateAddition(tauS, options, cv, noisePct, seeds, salt));
