import { describe, it, expect } from 'vitest';
import { sampleExperiment } from '../src/domain/model';
import { buildNextExperiment, validateChange } from '../src/assistant/nextExp';
import { recommend } from '../src/assistant/rules';
import { extractDesign } from '../src/assistant/ai';
import type { SweepResult, RcPoint } from '../src/rc/rc';

const pt = (mc: number, ideal: number, span = 10, ci = 0.05): RcPoint => ({ n: 30, spanRatio: span, maxGap: 2,
  mc: { mean: mc, ci, values: [] }, mcIdeal: { mean: ideal, ci: null, values: [] }, ratio: { mean: mc / ideal, ci: null, values: [] },
  narma: { mean: 0.65, ci: 0.01, values: [] }, narmaIdeal: { mean: 0.64, ci: null, values: [] } });
const base = { N: 30, G: 3, cv: 0.1, loS: 0.00765, hiS: 0.0765 };
const sweepWith = (best: RcPoint, g95: number | null): SweepResult => ({
  request: { base, cvs: [0.1, 0.3], Gs: [3, 5], noisePct: 1, seeds: 5, sourceArrayId: 'A' }, base: pt(2.6, 2.8), ref: pt(2.8, 2.8), g95, version: 'x', createdAt: 0,
  rows: [{ axis: 'cv', value: 0.1, design: base, point: pt(2.6, 2.8) }, { axis: 'cv', value: 0.3, design: { ...base, cv: 0.3 }, point: best },
    { axis: 'G', value: 3, design: base, point: pt(2.6, 2.8) }, { axis: 'G', value: 5, design: { ...base, G: 5 }, point: pt(2.75, 2.8) }] });

describe('다음 실험 만들기', () => {
  const e = sampleExperiment();
  it('대조 C와 처리 T를 같은 소자 수로 만든다', () => {
    const n = buildNextExperiment(e, { kind: 'addRecipe', arrayId: 'A', tauS: 0.0136 }, '이유');
    expect(n.arrays.map(a => a.id)).toEqual(['C', 'T']);
    // 샘플 A는 측정 포함 29개 (A3-04 제외), 기판별 11·10·8
    expect(n.arrays[0].devices.length).toBe(29); expect(n.arrays[1].devices.length).toBe(29);
    expect(n.arrays[0].substrates.map(s => s.recipeId)).toEqual(['R1', 'R3', 'R5']);
    expect(n.arrays[0].substrates.map(s => n.arrays[0].devices.filter(d => d.substrateId === s.id).length)).toEqual([11, 10, 8]);
    expect(n.arrays[1].substrates.length).toBe(4);
    expect(n.recipes.find(r => r.id === 'R6')!.name).toContain('τ ≈');
    expect(n.id).not.toBe(e.id);
  });
  it('편차 변경은 같은 목표 τ의 새 레시피로 만든다 (대조 레시피는 그대로)', () => {
    const n = buildNextExperiment(e, { kind: 'cv', arrayId: 'A', cv: 0.3 }, '');
    const t = new Set(n.arrays[1].devices.map(d => d.recipeId));
    const rs = n.recipes.filter(r => t.has(r.id));
    expect(rs.every(r => r.demoCv === 0.3)).toBe(true);
    expect(n.recipes.find(r => r.id === 'R1')!.demoCv).toBe(0.1);
    expect(n.arrays[1].substrates.map(s => n.arrays[1].devices.filter(d => d.substrateId === s.id).length)).toEqual([11, 10, 8]);
  });
  it('G 변경은 측정 τ 범위를 로그 등간격으로 나누고, 같은 τ 대역 레시피는 재사용한다', () => {
    const n = buildNextExperiment(e, { kind: 'setG', arrayId: 'A', G: 5 }, '', { R1: 0.0080, R3: 0.0250, R5: 0.0760 });
    expect(n.arrays[1].substrates.length).toBe(5);
    expect(n.arrays[1].substrates.map(s => s.recipeId)).toContain('R1');
    expect(n.arrays[1].devices.length).toBe(29);
  });
  it('잘못된 제안은 거른다', () => {
    expect(validateChange({ kind: 'setG', arrayId: 'Z', G: 3 }, e)).toBe(false);
    expect(validateChange({ kind: 'cv', arrayId: 'A', cv: 3 }, e)).toBe(false);
    expect(validateChange({ kind: 'rm -rf', arrayId: 'A' }, e)).toBe(false);
  });
});

describe('규칙 기반 추천', () => {
  const e = sampleExperiment();
  it('측정 전에는 측정부터 권한다', () => {
    expect(recommend({ exp: e, runs: [], jobsByRun: {}, evals: [], sweep: null }).map(c => c.id)).toEqual(['no-run']);
  });
});

describe('설계 탐색 해석: 범위 효과 vs 공백 메우기', () => {
  const e = sampleExperiment();
  const run: any = { id: 'r', index: 1, status: 'completed', createdAt: 0, snapshot: { experimentSeed: 42, recipes: e.recipes, arrays: e.arrays,
    settings: { arrayIds: ['A'], repeats: 3, pulse: { shape: 'square', preS: 0.02, widthS: 0.4, relaxS: 0.6, dtS: 0.001 }, noisePct: 2, seed: 42, failRatePct: 0 } }, log: [] };
  const ctx = (sw: SweepResult) => ({ exp: e, runs: [run], jobsByRun: { r: [] }, evals: [], sweep: sw });
  it('같은 범위 MC도 같이 오르면 "범위 확대 효과"로 본다', () => {
    const c = recommend(ctx(sweepWith(pt(3.2, 3.25, 24), 5))).find(x => x.id === 'sw-cv')!;
    expect(c.title).toContain('범위 확대');
    expect(c.lines.some(l => l.kind === 'ai' && l.text.includes('직접 정하는 값이 아니다'))).toBe(true);
    expect(c.actions.length).toBe(0);
  });
  it('같은 범위 MC는 그대로인데 MC만 오르면 편차 효과로 보되, 측정 실험에서는 편차 바꾸기 버튼을 만들지 않는다', () => {
    const c = recommend(ctx(sweepWith(pt(2.78, 2.8, 11), 5))).find(x => x.id === 'sw-cv')!;
    expect(c.title).toBe('편차를 키운 설계를 시험한다');
    expect(c.actions).toHaveLength(0);      // 편차는 측정으로 아는 값: 일부러 키우는 것은 공정 조절이라 버튼으로 제안하지 않는다
  });
  it('차이가 시드 변동 안이면 단정하지 않는다', () => {
    const c = recommend(ctx(sweepWith(pt(2.62, 2.8, 11, 0.2), null))).find(x => x.id === 'sw-cv')!;
    expect(c.title).toContain('불분명'); expect(c.actions.length).toBe(0);
  });
  it('G95가 지금 G보다 크면 레시피 늘리기를 권한다', () => {
    const c = recommend(ctx(sweepWith(pt(2.62, 2.8), 5))).find(x => x.id === 'sw-g')!;
    expect(c.actions[0]).toMatchObject({ change: { kind: 'setG', G: 5 } });
  });
});

describe('AI 답의 설계 블록', () => {
  it('design 블록을 꺼낸다', () => {
    const d = extractDesign('설명\n```design\n{"kind":"setG","arrayId":"A","G":5,"rationale":"r"}\n```');
    expect(d).toEqual({ change: { kind: 'setG', arrayId: 'A', G: 5 }, rationale: 'r' });
    expect(extractDesign('```design\n{깨진}\n```')).toBeNull();
  });
});
