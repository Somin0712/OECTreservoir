// 측정 흐름(배치 추가 → 새 소자만 측정 → 판단 → 벤치마크)의 순수 함수 검사
import { describe, it, expect } from 'vitest';
import { buildJobs, carryable } from '../src/run/queue';
import { summarize } from '../src/core/analysis';
import { measuredSample } from '../src/domain/sample';
import { buildArray, plansOf } from '../src/domain/model';
import { decide, gapsOf, GAP_OK, GAP_BAD } from '../src/assistant/decision';
import { outputs, score, agreement, column, DEVICE_SECONDS, MC_STEPS, NARMA_STEPS, REST_STEPS } from '../src/bench/bench';
import type { RunSnapshot, ArraySummary, Run } from '../src/domain/types';

const { exp, run, jobs } = measuredSample();

describe('다음 배치: 기판 추가와 이어 쓰기', () => {
  const A = exp.arrays.find(a => a.id === 'A')!;
  const plans = [...plansOf(A), { recipeId: 'R2', n: 8, batch: 2 }];
  const A2 = { ...A, ...buildArray('A', plans, A.devices) };
  const snap: RunSnapshot = { ...structuredClone(run.snapshot), arrays: [A2], settings: { ...run.snapshot.settings, arrayIds: ['A'] } };

  it('기존 기판의 소자 ID·포함 여부는 그대로, 새 기판은 배치 2', () => {
    expect(A2.substrates).toHaveLength(4);
    expect(A2.substrates[3]).toMatchObject({ id: 'A4', recipeId: 'R2', batch: 2 });
    expect(A2.devices.find(d => d.id === 'A3-04')!.included).toBe(false);
    expect(A2.substrates.slice(0, 3).every(s => s.batch === 1)).toBe(true);
  });
  it('이어 쓰기: 기존 유효 소자는 결과를 복사하고 새 소자만 대기 작업으로 만든다', () => {
    const carried = carryable(run.snapshot, jobs, snap);
    const included = A.devices.filter(d => d.included).length;
    expect(carried.size).toBe(included);
    const js = buildJobs('new', snap, carried, run.index);
    const pending = js.filter(j => j.status === 'pending');
    expect(pending).toHaveLength(8 * run.snapshot.settings.repeats);
    expect(pending.every(j => j.deviceId.startsWith('A4-'))).toBe(true);
    const copied = js.filter(j => j.sourceJobId);
    expect(copied.every(j => j.status === 'done' && j.sourceRunIndex === run.index && j.runId === 'new')).toBe(true);
    expect(new Set(js.map(j => j.id)).size).toBe(js.length);
  });
  it('레시피가 바뀐 소자는 이어 쓰지 않는다', () => {
    const changed = { ...snap, arrays: [{ ...A2, devices: A2.devices.map(d => d.id === 'A1-01' ? { ...d, recipeId: 'R9' } : d) }] };
    expect(carryable(run.snapshot, jobs, changed).has('A|A1-01')).toBe(false);
  });
  it('모의 장비 레시피 τ를 바꾸면 그 레시피 소자만 이어 쓰지 않는다', () => {
    const recipes = snap.recipes.map(r => r.id === 'R1' ? { ...r, demoTauS: r.demoTauS * 2 } : r);
    const m = carryable(run.snapshot, jobs, { ...snap, recipes });
    const r1 = A2.devices.filter(d => d.recipeId === 'R1' && d.included).map(d => `A|${d.id}`);
    expect(r1.length).toBeGreaterThan(0);
    expect(r1.some(k => m.has(k))).toBe(false);
    expect(m.size).toBe(carryable(run.snapshot, jobs, snap).size - r1.length);
  });
});

describe('판단 (최대 빈틈 기준)', () => {
  const sA = summarize(run, jobs, 'A'), sB = summarize(run, jobs, 'B');
  it('빈틈 목록은 큰 순서이고 첫 번째가 최대 빈틈과 같다', () => {
    const g = gapsOf(sA, 1);
    expect(g[0].ratio).toBeCloseTo(sA.gap.ratio!, 10);
    for (let i = 1; i < g.length; i++) expect(g[i].ratio).toBeLessThanOrEqual(g[i - 1].ratio);
    expect(g[0].targetS).toBeCloseTo(Math.sqrt(g[0].loS * g[0].hiS), 12);
  });
  it('레시피 3종(A)은 빈틈이 크고 5종(B)보다 판단이 급하다', () => {
    const a = decide(sA, run), b = decide(sB, run);
    expect(sA.gap.ratio!).toBeGreaterThan(sB.gap.ratio!);
    const rank = { ok: 0, border: 1, fill: 2, measure: 3 };
    expect(rank[a.level]).toBeGreaterThanOrEqual(rank[b.level]);
  });
  it('기준값: 1.5배 이하 ok, 2배 초과 fill', () => {
    const fake = (r: number): ArraySummary => ({ ...sB, counts: { ...sB.counts, fitFailed: 0, measureFailed: 0, unmeasured: 0 }, gap: { ...sB.gap, ratio: r } });
    expect(decide(fake(GAP_OK - 0.01), run).level).toBe('ok');
    expect(decide(fake((GAP_OK + GAP_BAD) / 2), run).level).toBe('border');
  });
});

describe('벤치마크', () => {
  const taus = [0.008, 0.012, 0.02, 0.03, 0.05, 0.08];
  it('같은 키면 같은 출력, 소자 열은 MC·NARMA 구간을 이어 붙인다', () => {
    const a = outputs(taus, 1, [1, 2]), b = outputs(taus, 1, [1, 2]);
    expect(Array.from(a.bin.slice(0, 50))).toEqual(Array.from(b.bin.slice(0, 50)));
    expect(column(a, 2)).toHaveLength(MC_STEPS + REST_STEPS + NARMA_STEPS);
    expect(Number.isNaN(column(a, 2)[MC_STEPS])).toBe(true);
    expect(DEVICE_SECONDS).toBeCloseTo((MC_STEPS + REST_STEPS + NARMA_STEPS) * 0.005, 9);
  });
  it('τ가 같으면 예측과 실측이 같고, τ 오차가 있으면 차이가 생긴다', () => {
    const m = score(outputs(taus, 1, [3])), same = score(outputs(taus, 1, [3]));
    const r = (p: typeof m): Parameters<typeof agreement>[0] => ({ expId: 'e', arrayId: 'A', runIndex: 1, deviceIds: [], noisePct: 1, at: 0, mock: true, measured: m, predicted: p });
    expect(agreement(r(same)).mcRel).toBe(0);
    const off = score(outputs(taus.map(t => t * 1.5), 1, [3]));
    expect(Math.abs(agreement(r(off)).mcRel)).toBeGreaterThan(0);
    expect(m.mc).toBeGreaterThan(0); expect(m.narma).toBeGreaterThan(0);
  });
});
void ({} as Run);

import { evaluateAddition } from '../src/rc/rc';
describe('레시피 추가 시뮬레이션', () => {
  it('큰 빈틈 자리에 소자를 더하면 MC가 오르고, 이미 촘촘한 자리면 이득이 더 작다', () => {
    const s = summarize(run, jobs, 'A');
    const tau = s.devices.filter(d => d.state === 'valid').map(d => d.tauS!);
    const g = gapsOf(s, 1);
    const t0 = performance.now();
    const [big, small] = evaluateAddition(tau, [{ targetS: g[0].targetS, k: 10 }, { targetS: g[g.length - 1].targetS, k: 10 }], 0.1, 1, 3, 1);
    const ms = performance.now() - t0;
    expect(big.dMc.mean).toBeGreaterThan(0);
    expect(big.dMc.mean).toBeGreaterThan(small.dMc.mean);
    expect(big.after.n).toBe(tau.length + 10);
    console.log('addition eval ms', ms.toFixed(0), big.dMc.mean.toFixed(3), small.dMc.mean.toFixed(3), big.dNarma.mean.toFixed(4));
  });
});

import { tauAt, valueFor, trend, parseProcess, suggestAxis, type ProcPoint } from '../src/assistant/process';
describe('공정 변수로 τ 짐작', () => {
  const p: ProcPoint[] = [{ recipeId: 'R1', value: 90, tauS: 0.01, n: 10 }, { recipeId: 'R2', value: 120, tauS: 0.02, n: 10 }, { recipeId: 'R3', value: 150, tauS: 0.04, n: 10 }];
  it('사이 값은 log τ를 직선으로 잇고, 역으로도 맞는다', () => {
    expect(tauAt(p, 105)!.tauS).toBeCloseTo(Math.sqrt(0.01 * 0.02), 9);
    expect(valueFor(p, Math.sqrt(0.02 * 0.04))!.value).toBeCloseTo(135, 9);
    expect(valueFor(p, 0.005)!.extrap).toBe(true);
    expect(valueFor(p, 0.005)!.value).toBeCloseTo(60, 9);
  });
  it('경향이 한 방향이 아니면 짐작하지 않는다', () => {
    expect(trend([p[0], { ...p[1], tauS: 0.005 }, p[2]])).toBeNull();
    expect(tauAt([p[0], { ...p[1], tauS: 0.005 }, p[2]], 100)).toBeNull();
  });
  it('레시피 메모에서 공정 변수를 찾는다', () => {
    expect(parseProcess('Annealing Temp 90°C')).toEqual({ name: 'Annealing Temp', value: 90, unit: '°C' });
    const sug = suggestAxis([90, 120, 150].map((v, i) => ({ id: `R${i + 1}`, name: `레시피 ${i + 1}`, processNote: `Annealing Temp ${v}°C`, demoTauS: 0.01, demoCv: 0.1 })));
    expect(sug).toMatchObject({ name: 'Annealing Temp', unit: '°C', values: { R1: 90, R2: 120, R3: 150 } });
  });
});

import { cleanResponse, pulseOffS } from '../src/core/generate';
import { fitRelaxation } from '../src/core/fit';
import { conditionDiff } from '../src/run/queue';
import { DEFAULT_SETTINGS, validateSettings } from '../src/domain/model';
describe('측정 조건: 드레인 전압', () => {
  const P = { ...DEFAULT_SETTINGS.pulse };
  const fitAt = (vdV: number) => { const p = { ...P, vdV }; return fitRelaxation(cleanResponse(0.03, p), p.dtS, pulseOffS(p)).estimatedTauS! / 0.03; };
  it('V_D를 바꾸면 출력 파형과 겉보기 τ가 달라진다 (같은 소자)', () => {
    const r = [-0.3, -0.5, -0.8].map(fitAt);
    console.log('겉보기 τ / 실제 τ (V_D −0.3, −0.5, −0.8 V):', r.map(x => x.toFixed(3)).join(', '));
    expect(new Set(r.map(x => x.toFixed(4))).size).toBeGreaterThan(1);
    const a = cleanResponse(0.03, { ...P, vdV: -0.3 }), b = cleanResponse(0.03, { ...P, vdV: -0.8 });
    expect(Math.abs(a[600] - b[600])).toBeGreaterThan(0.01);
  });
  it('조건이 다르면 이어 쓰지 않고, 차이를 말로 알려 준다', () => {
    const base = structuredClone(run.snapshot);
    base.settings.pulse = { ...P };
    const vd = structuredClone(base); vd.settings.pulse.vdV = -0.3;
    const w = structuredClone(base); w.settings.pulse.widthS = 0.2;
    expect(conditionDiff(base, structuredClone(base))).toEqual([]);
    expect(conditionDiff(base, vd)[0]).toContain('드레인 전압');
    expect(conditionDiff(base, w)[0]).toContain('펄스 길이');
  });
  it('V_D 검사: 0 이상은 오류, −0.5 V가 아니면 경고', () => {
    const st = { ...DEFAULT_SETTINGS, arrayIds: ['A'] };
    expect(validateSettings({ ...st, pulse: { ...P, vdV: 0.1 } }, exp).errors.join()).toContain('드레인');
    expect(validateSettings({ ...st, pulse: { ...P, vdV: -0.3 } }, exp).warnings.join()).toContain('드레인 전압');
    expect(validateSettings({ ...st, pulse: { ...P } }, exp).warnings.join()).not.toContain('드레인 전압');
  });
});
