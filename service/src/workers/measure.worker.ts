/// <reference lib="webworker" />
// 합성 파형 생성과 τ 적합을 화면 밖에서 처리한다.
import { measuredResponse, pulseOffS } from '../core/generate';
import { fitRelaxation } from '../core/fit';
import type { PulseSettings } from '../domain/types';

export type WorkerRequest =
  | { id: number; type: 'measure'; trueTauS: number; pulse: PulseSettings; noisePct: number; runSeed: number; arrayId: string; deviceId: string; repeatIndex: number }
  | { id: number; type: 'fit'; y: Float32Array; dtS: number; t0S: number };

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data;
  try {
    if (m.type === 'measure') {
      const y = measuredResponse(m.trueTauS, m.pulse, m.noisePct, { runSeed: m.runSeed, arrayId: m.arrayId, deviceId: m.deviceId, repeatIndex: m.repeatIndex });
      (self as unknown as Worker).postMessage({ id: m.id, ok: true, y, dtS: m.pulse.dtS, t0S: pulseOffS(m.pulse) }, [y.buffer]);
    } else {
      const fit = fitRelaxation(m.y, m.dtS, m.t0S);
      (self as unknown as Worker).postMessage({ id: m.id, ok: true, fit });
    }
  } catch (e) {
    (self as unknown as Worker).postMessage({ id: m.id, ok: false, error: String((e as Error)?.message ?? e) });
  }
};
