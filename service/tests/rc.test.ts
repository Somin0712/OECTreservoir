import { describe, it, expect } from 'vitest';
import { evaluateMeasured, evaluateDesign, designTaus, centers, sweep } from '../src/rc/rc';
import { runSeed } from '../src/rc/engine/engine.js';

describe('Reservoir Computing 시뮬레이션', () => {
  it('엔진 일반화 후에도 oect-sim 결과와 같다 (N=30, 노이즈 1%)', () => {
    const r = runSeed(10, 3, 'log', 0.1, 0.01, 'tau', 0);
    expect(r.real.mc).toBeCloseTo(2.549, 2);
    expect(r.ideal.mc).toBeCloseTo(2.676, 2);
  });
  it('가상 설계: 레시피 중심은 로그 등간격, 소자 배정은 고르게', () => {
    expect(centers(3, 0.01, 0.1).map(x => +x.toFixed(5))).toEqual([0.01, +Math.sqrt(0.001).toFixed(5), 0.1]);
    const t = designTaus({ N: 30, G: 3, cv: 0, loS: 0.01, hiS: 0.1 }, 0);
    expect(new Set(Array.from(t)).size).toBe(3);
  });
  it('같은 입력이면 같은 결과 (결정적)', () => {
    const taus = Array.from(designTaus({ N: 12, G: 3, cv: 0.1, loS: 0.008, hiS: 0.08 }, 1));
    const a = evaluateMeasured(taus, 1, 2, 5), b = evaluateMeasured(taus, 1, 2, 5);
    expect(a.mc.values).toEqual(b.mc.values);
    expect(a.mc.mean).toBeGreaterThan(0); expect(a.narma.mean).toBeGreaterThan(0);
  });
  it('G = N, CV = 0이면 이상 집단과 같은 τ라서 비율 1', () => {
    const p = evaluateDesign({ N: 10, G: 10, cv: 0, loS: 0.008, hiS: 0.08 }, 1, 2, false);
    expect(p.ratio.mean).toBeCloseTo(1, 6);
  });
  it('설계 탐색은 기준·축별 행과 G95를 돌려준다', () => {
    const r = sweep({ base: { N: 12, G: 3, cv: 0.1, loS: 0.008, hiS: 0.08 }, cvs: [0, 0.2], Gs: [1, 6], noisePct: 1, seeds: 2 });
    expect(r.rows.filter(x => x.axis === 'cv').map(x => x.value)).toEqual([0, 0.1, 0.2]);
    expect(r.rows.filter(x => x.axis === 'G').map(x => x.value)).toEqual([1, 3, 6]);
    expect(r.ref.mc.mean).toBeGreaterThan(0);
  });
  it('유효 소자가 2개 미만이면 계산하지 않는다', () => {
    expect(() => evaluateMeasured([0.02], 1, 2, 0)).toThrow();
  });
});
