// Python 버전이 웹 버전과 같은 숫자를 내는지 확인할 기준값을 만든다.
// 실행: npx vite-node scripts/python-reference.ts > ../service-python/tests/reference_js.json
import { measuredResponse, pulseOffS, trueTauS } from '../src/core/generate';
import { fitRelaxation } from '../src/core/fit';
import { evaluateMeasured, evaluateDesign, evaluateAddition, sweep } from '../src/rc/rc';
import { outputs, score, column } from '../src/bench/bench';

const pulse = { shape: 'square' as const, preS: 0.02, widthS: 0.4, relaxS: 0.6, dtS: 0.001, ampV: 0.2, vdV: -0.5 };
const synth = [
  { trueTauS: 0.0084, noisePct: 2, runSeed: 11, arrayId: 'A', deviceId: 'A1-03', repeatIndex: 0 },
  { trueTauS: 0.043, noisePct: 2, runSeed: 11, arrayId: 'A', deviceId: 'A3-07', repeatIndex: 2 },
  { trueTauS: 0.02, noisePct: 5, runSeed: 3, arrayId: 'B', deviceId: 'B2-10', repeatIndex: 1, pulse: { ...pulse, ampV: 0.4, vdV: -0.3 } },
].map(c => {
  const p = c.pulse ?? pulse, y = measuredResponse(c.trueTauS, p, c.noisePct, c);
  return { input: { ...c, pulse: p }, y: Array.from(y), fit: fitRelaxation(y, p.dtS, pulseOffS(p)) };
});
const fab = [[42, 'A', 'A1-01', 0.0083, 0.1], [7, 'B', 'B3-09', 0.05, 0.12]].map(([s, a, d, t, cv]) =>
  ({ input: [s, a, d, t, cv], tau: trueTauS(s as number, a as string, d as string, { id: 'R', name: 'R', demoTauS: t as number, demoCv: cv as number } as any) }));
const tau = [0.0071, 0.0079, 0.0085, 0.0093, 0.0168, 0.019, 0.0204, 0.0224, 0.0434, 0.0512, 0.0643];
const measured = { input: { tauS: tau, noisePct: 1, seeds: 3, salt: 165 }, out: evaluateMeasured(tau, 1, 3, 165) };
const design = { N: 12, G: 3, cv: 0.1, loS: 0.008, hiS: 0.06 };
const designOut = { input: { design, noisePct: 1, seeds: 2 }, out: evaluateDesign(design, 1, 2) };
const sw = { base: design, cvs: [0, 0.2], Gs: [1, 6], noisePct: 1, seeds: 2 };
const swOut = sweep(sw); (swOut as any).createdAt = 0;
const add = { input: { tauS: tau, options: [{ targetS: 0.0035, k: 4 }, { targetS: 0.031, k: 4 }], cv: 0.1, noisePct: 1, seeds: 2, salt: 1 } };
const addOut = evaluateAddition(tau, add.input.options, 0.1, 1, 2, 1);
const key = [8100, 1, tau.length, 100], trueT = tau.map(t => t * 1.03);
const mo = outputs(trueT, 1, key);
const bench = { input: { trueTauS: trueT, measuredTauS: tau, noisePct: 1, key }, measured: score(mo), predicted: score(outputs(tau, 1, key)),
  col0: Array.from(column(mo, 0), v => (Number.isNaN(v) ? null : v)) };
console.log(JSON.stringify({ synth, fab, measured, design: designOut, sweep: { input: sw, out: swOut }, addition: { ...add, out: addOut }, bench }));
