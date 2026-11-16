import { describe, it, expect } from 'vitest';
import { Rng, cvToSigma, lognormalMultiplier } from '../src/core/rng';
import { measuredResponse, trueTauS, pulseOffS, demoFailure, cleanResponse } from '../src/core/generate';
import { fitRelaxation } from '../src/core/fit';
import { maxGap, summarize } from '../src/core/analysis';
import { buildJobs, nextPending, abortJobs, requeueAborted, requeueFailed, recoverJobs, countJobs } from '../src/run/queue';
import { sampleExperiment, DEFAULT_SETTINGS, validateArray, validateSettings, buildArray, plansOf, migrateArray } from '../src/domain/model';
import type { Run, RunSnapshot, MeasurementJob } from '../src/domain/types';

const P = DEFAULT_SETTINGS.pulse;

describe('난수와 재현성', () => {
  it('같은 키는 같은 난수열, 다른 키는 다른 난수열', () => {
    const a = new Rng(['meas', 42, 'A', 'A-01', 1]), b = new Rng(['meas', 42, 'A', 'A-01', 1]), c = new Rng(['meas', 42, 'A', 'A-01', 2]);
    const xa = [a.normal(), a.normal(), a.next()], xb = [b.normal(), b.normal(), b.next()];
    expect(xa).toEqual(xb); expect(c.normal()).not.toBe(xa[0]);
  });
  it('로그정규 배율: 평균 1, CV 보존', () => {
    const rng = new Rng(['t']); const xs = Array.from({ length: 200000 }, () => lognormalMultiplier(rng, 0.2));
    const m = xs.reduce((s, x) => s + x, 0) / xs.length, sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / xs.length);
    expect(m).toBeCloseTo(1, 2); expect(sd / m).toBeCloseTo(0.2, 2);
    expect(cvToSigma(0)).toBe(0); expect(lognormalMultiplier(rng, 0)).toBe(1);
  });
  it('실제 τ는 반복과 무관, 측정 노이즈만 반복마다 다르다', () => {
    const r = sampleExperiment().recipes[2];
    expect(trueTauS(42, 'A', 'A-11', r)).toBe(trueTauS(42, 'A', 'A-11', r));
    const y1 = measuredResponse(0.0242, P, 2, { runSeed: 7, arrayId: 'A', deviceId: 'A-11', repeatIndex: 1 });
    const y1b = measuredResponse(0.0242, P, 2, { runSeed: 7, arrayId: 'A', deviceId: 'A-11', repeatIndex: 1 });
    const y2 = measuredResponse(0.0242, P, 2, { runSeed: 7, arrayId: 'A', deviceId: 'A-11', repeatIndex: 2 });
    expect(Array.from(y1)).toEqual(Array.from(y1b)); expect(Array.from(y1)).not.toEqual(Array.from(y2));
  });
  it('데모 실패율 0이면 실패 없음', () => {
    for (let i = 0; i < 100; i++) expect(demoFailure(0, { runSeed: 1, arrayId: 'A', deviceId: `d${i}`, repeatIndex: 1 }, 1)).toBe(false);
  });
});

describe('시간상수 적합', () => {
  it('노이즈 2%에서 τ를 몇 % 안으로 추정', () => {
    for (const tau of [0.0077, 0.0242, 0.0765]) {
      const y = measuredResponse(tau, P, 2, { runSeed: 3, arrayId: 'A', deviceId: 'x', repeatIndex: 1 });
      const f = fitRelaxation(y, P.dtS, pulseOffS(P));
      expect(f.valid).toBe(true); expect(Math.abs(f.estimatedTauS! / tau - 1)).toBeLessThan(0.07);   // 0.2 V 펄스의 비선형 치우침(~2%) 포함
    }
  });
  it('노이즈 없고 펄스가 작으면 거의 정확, 펄스가 클수록 겉보기 τ가 커진다', () => {
    const fitAt = (ampV: number) => { const p = { ...P, ampV }; return fitRelaxation(cleanResponse(0.03, p), p.dtS, pulseOffS(p)).estimatedTauS! / 0.03; };
    const r = [0.01, 0.1, 0.2, 0.3, 0.5].map(fitAt);
    expect(Math.abs(r[0] - 1)).toBeLessThan(0.02); expect(Math.abs(r[1] - 1)).toBeLessThan(0.02);
    for (let i = 2; i < r.length; i++) expect(r[i]).toBeGreaterThan(r[i - 1]);
    expect(r[4]).toBeGreaterThan(1.15);
    console.log('겉보기 τ / 실제 τ (0.01, 0.1, 0.2, 0.3, 0.5 V):', r.map(x => x.toFixed(3)).join(', '));
  });
  it('관측 시간이 짧으면 실패 (임의의 정상값으로 바꾸지 않음)', () => {
    const y = measuredResponse(0.4, P, 1, { runSeed: 3, arrayId: 'A', deviceId: 'x', repeatIndex: 1 });
    const f = fitRelaxation(y, P.dtS, pulseOffS(P));
    expect(f.valid).toBe(false); expect(f.failReason).toBeTruthy();
  });
  it('노이즈가 신호보다 크면 실패', () => {
    const y = measuredResponse(0.0242, P, 300, { runSeed: 3, arrayId: 'A', deviceId: 'x', repeatIndex: 1 });
    expect(fitRelaxation(y, P.dtS, pulseOffS(P)).valid).toBe(false);
  });
  it('평평한 신호는 실패', () => {
    const y = new Float32Array(1021).fill(0.5);
    expect(fitRelaxation(y, P.dtS, pulseOffS(P)).valid).toBe(false);
  });
});

describe('최대 공백', () => {
  it('유효 소자 2개 미만이면 계산 불가', () => {
    expect(maxGap([]).computable).toBe(false); expect(maxGap([{ deviceId: 'a', tauS: 0.01 }]).computable).toBe(false);
  });
  it('같은 τ끼리 비율은 1', () => {
    const g = maxGap([{ deviceId: 'a', tauS: 0.02 }, { deviceId: 'b', tauS: 0.02 }]);
    expect(g.ratio).toBe(1); expect(g.rangeRatio).toBe(1);
  });
  it('최대 비율을 이루는 두 τ와 범위를 구분', () => {
    const g = maxGap([{ deviceId: 'a', tauS: 1 }, { deviceId: 'b', tauS: 2 }, { deviceId: 'c', tauS: 10 }, { deviceId: 'd', tauS: 12 }]);
    expect(g.ratio).toBe(5); expect(g.lo!.deviceId).toBe('b'); expect(g.hi!.deviceId).toBe('c'); expect(g.rangeRatio).toBe(12);
  });
  it('동률이면 τ가 작은 구간', () => {
    const g = maxGap([{ deviceId: 'a', tauS: 1 }, { deviceId: 'b', tauS: 2 }, { deviceId: 'c', tauS: 4 }]);
    expect(g.lo!.deviceId).toBe('a');
  });
});

// 사양의 검증 시나리오(30소자 × 2어레이 × 반복 3회 = 180)는 모든 소자를 측정에 포함한 경우다
const allIncluded = () => { const e = sampleExperiment(); e.arrays.forEach(a => a.devices.forEach(d => { d.included = true; })); return e; };
describe('측정 큐', () => {
  const e = allIncluded();
  const snap: RunSnapshot = { experimentSeed: e.seed, recipes: e.recipes, arrays: e.arrays, settings: { ...DEFAULT_SETTINGS, arrayIds: ['A', 'B'] }, generatorVersion: '', fitVersion: '', instrument: { adapter: '', switch: '', note: '' } };
  it('어레이 A·B 각 30소자 × 반복 3회 = 180 작업, 순서는 어레이 → 소자 → 반복', () => {
    const jobs = buildJobs('r1', snap);
    expect(jobs.length).toBe(180); expect(new Set(jobs.map(j => j.id)).size).toBe(180);
    expect(jobs.slice(0, 4).map(j => `${j.deviceId}#${j.repeatIndex}`)).toEqual(['A1-01#1', 'A1-01#2', 'A1-01#3', 'A1-02#1']);
    expect(jobs[33].deviceId).toBe('A2-01');   // 기판 A1(11개) 다음은 기판 A2
    expect(jobs[90].arrayId).toBe('B');
  });
  it('중단 → 이어서, 실패 재시도, 새로고침 복구', () => {
    let jobs = buildJobs('r1', snap);
    jobs = jobs.map((j, i) => i < 5 ? { ...j, status: 'done' } : i === 5 ? { ...j, status: 'running' } : i === 6 ? { ...j, status: 'failed' } : j);
    const ab = abortJobs(jobs, 1);
    expect(ab[5].status).toBe('aborted'); expect(countJobs(ab).pending).toBe(173);
    const re = requeueAborted(ab);
    expect(re[5].status).toBe('pending'); expect(re[5].attempt).toBe(2);
    expect(nextPending(re)!.order).toBe(5);
    const rf = requeueFailed(re); expect(rf[6].status).toBe('pending'); expect(rf[6].attempt).toBe(2);
    expect(recoverJobs(jobs, 1)[5].status).toBe('aborted');
  });
  it('측정 제외 소자는 큐에 넣지 않음', () => {
    const s2 = structuredClone(snap); s2.arrays[0].devices[0].included = false; s2.settings.arrayIds = ['A'];
    expect(buildJobs('r', s2).length).toBe(87);
    expect(buildJobs('r', { ...snap, arrays: sampleExperiment().arrays }).length).toBe(174);   // 샘플: 불량 소자 1개씩 제외
  });
});

describe('분석 요약과 부분 결과', () => {
  it('측정 중에는 부분 결과, 반복값은 중앙값으로 대표', () => {
    const e = allIncluded();
    const snap: RunSnapshot = { experimentSeed: 42, recipes: e.recipes, arrays: e.arrays, settings: { ...DEFAULT_SETTINGS, arrayIds: ['A'] }, generatorVersion: '', fitVersion: '', instrument: { adapter: '', switch: '', note: '' } };
    const run: Run = { id: 'r', experimentId: e.id, index: 1, createdAt: 0, startedAt: 0, endedAt: null, status: 'running', snapshot: snap, log: [] };
    const fit = (t: number) => ({ valid: true, warning: null, failReason: null, estimatedTauS: t, baseline: 0, amplitude: 1, t0S: 0, windowStartS: 0, windowEndS: 1, r2: 1, rmse: 0, snr: 99, method: '' });
    let jobs: MeasurementJob[] = buildJobs('r', snap);
    jobs = jobs.map((j, i) => i < 3 ? { ...j, status: 'done', fit: fit([0.01, 0.03, 0.02][i]) } : i < 6 ? { ...j, status: 'done', fit: fit(0.05) } : j);
    const s = summarize(run, jobs, 'A');
    expect(s.partial).toBe(true); expect(s.counts.valid).toBe(2); expect(s.counts.unmeasured).toBe(28);
    expect(s.devices[0].tauS).toBe(0.02); expect(s.gap.ratio).toBeCloseTo(2.5);
  });
});

describe('입력 검증과 배정', () => {
  it('N ≥ 1, G ≤ N, τ > 0', () => {
    const e = sampleExperiment();
    expect(validateArray({ ...e.arrays[0], devices: [] }, e.recipes).length).toBeGreaterThan(0);
    expect(validateArray(e.arrays[0], e.recipes)).toEqual([]);
    const bad = { ...e, recipes: [{ ...e.recipes[0], targetTauS: 0 }] };
    expect(validateSettings({ ...DEFAULT_SETTINGS, arrayIds: [] }, bad).errors.length).toBeGreaterThan(0);
  });
  it('기판별 소자 수로 어레이를 만들고, 소자 ID는 기판을 따른다', () => {
    const a = buildArray('A', [{ recipeId: 'R1', n: 3 }, { recipeId: 'R3', n: 2 }]);
    expect(a.substrates.map(s => s.id)).toEqual(['A1', 'A2']);
    expect(a.devices.map(d => d.id)).toEqual(['A1-01', 'A1-02', 'A1-03', 'A2-01', 'A2-02']);
    expect(plansOf({ id: 'A', name: '', batch: '', fabDate: '', memo: '', ...a }).map(p => p.n)).toEqual([3, 2]);
    const old: any = { id: 'X', name: 'x', batch: '', fabDate: '', memo: '', devices: [{ id: 'X-01', recipeId: 'R2', included: true, memo: '' }, { id: 'X-02', recipeId: 'R4', included: false, memo: 'm' }] };
    const m = migrateArray(old);
    expect(m.substrates.map(s => s.recipeId)).toEqual(['R2', 'R4']); expect(m.devices[1].substrateId).toBe('X2');
  });

});

// 회귀 테스트: 품질 지표가 τ 길이에 따라 편향되지 않아야 한다 (빠른 소자만 적합 실패하던 문제)
import { measuredResponse as _mr } from '../src/core/generate';
import { fitRelaxation as _fr } from '../src/core/fit';
import { DEFAULT_SETTINGS as _DS } from '../src/domain/model';
describe('fit quality is not biased by τ', () => {
  it('3% 노이즈에서 빠른·중간·느린 레시피 모두 적합 성공', () => {
    const p = _DS.pulse;
    for (const tau of [0.00765, 0.0242, 0.0765]) for (let k = 0; k < 20; k++) {
      const f = _fr(_mr(tau, p, 3, { runSeed: 7, arrayId: 'Q', deviceId: 'D' + k, repeatIndex: 1 }), p.dtS, p.preS + p.widthS);
      expect(f.valid).toBe(true);
      expect(Math.abs(f.estimatedTauS! / tau - 1)).toBeLessThan(0.15);
    }
  });
});

describe('측정이 끝난 샘플', () => {
  it('측정 화면과 같은 계산으로 완료된 실행을 만든다', async () => {
    const { measuredSample } = await import('../src/domain/sample');
    const { exp, run, jobs, traces } = measuredSample();
    expect(run.status).toBe('completed'); expect(jobs.length).toBe(174); expect(traces.length).toBe(174);
    expect(jobs.every(j => j.status === 'done' && j.fit?.valid)).toBe(true);
    expect(exp.arrays[0].substrates.length).toBe(3); expect(exp.arrays[1].substrates.length).toBe(5);
    const s = summarize(run, jobs, 'A');
    expect(s.counts.valid).toBe(29); expect(s.devices.find(d => d.deviceId === 'A3-04')!.state).toBe('excluded');
  });
});

describe('예전 버전 데이터', () => {
  it('목표 τ 형식 레시피를 모의 장비 값으로 옮긴다', async () => {
    const { migrateRecipe } = await import('../src/domain/model');
    const r = migrateRecipe({ id: 'R1', name: 'x', processNote: '', targetTauS: 0.01, cv: 0.2 } as any);
    expect(r.demoTauS).toBe(0.01); expect(r.demoCv).toBe(0.2); expect((r as any).targetTauS).toBeUndefined();
  });
});
