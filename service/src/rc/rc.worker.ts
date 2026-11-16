/// <reference lib="webworker" />
// Reservoir Computing 시뮬레이션을 화면 밖에서 계산한다.
import { evaluateMeasured, evaluateDesign, evaluateAddition, sweep, type SweepRequest, type Design, type AdditionOption } from './rc';

type Req = { id: number; type: 'measured'; tauS: number[]; noisePct: number; seeds: number; salt: number } | { id: number; type: 'sweep'; req: SweepRequest }
  | { id: number; type: 'design'; design: Design; noisePct: number; seeds: number }
  | { id: number; type: 'addition'; tauS: number[]; options: AdditionOption[]; cv: number; noisePct: number; seeds: number; salt: number };
const post = (m: unknown) => (self as unknown as Worker).postMessage(m);

self.onmessage = (ev: MessageEvent<Req>) => {
  const m = ev.data;
  try {
    if (m.type === 'measured') {
      let k = 0; const r = evaluateMeasured(m.tauS, m.noisePct, m.seeds, m.salt, () => post({ id: m.id, progress: ++k / m.seeds }));
      post({ id: m.id, ok: true, result: r });
    } else if (m.type === 'addition') {
      let k = 0; const n = m.options.length * m.seeds;
      const r = evaluateAddition(m.tauS, m.options, m.cv, m.noisePct, m.seeds, m.salt, () => post({ id: m.id, progress: ++k / n }));
      post({ id: m.id, ok: true, result: r });
    } else if (m.type === 'design') {
      let k = 0; const r = evaluateDesign(m.design, m.noisePct, m.seeds, true, () => post({ id: m.id, progress: ++k / m.seeds }));
      post({ id: m.id, ok: true, result: r });
    } else {
      const r = sweep(m.req, f => post({ id: m.id, progress: f }));
      post({ id: m.id, ok: true, result: r });
    }
  } catch (e) { post({ id: m.id, ok: false, error: String((e as Error)?.message ?? e) }); }
};
