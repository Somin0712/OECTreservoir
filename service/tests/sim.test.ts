import { describe, it, expect } from 'vitest';
import { applyChange, defaultDesign, designToExperiment, fromMeasured, logRows, toEngine, validateDesign, validateSimChange } from '../src/sim/design';
import { measuredSample } from '../src/domain/sample';
import { outputText, extractDesign } from '../src/assistant/ai';
import { validateExperiment } from '../src/domain/model';

const N = (d: { rows: { n: number }[] }) => d.rows.reduce((s, r) => s + r.n, 0);

describe('계산용 시뮬레이터 설계안', () => {
  it('로그 등간격 채우기와 엔진 입력', () => {
    const rows = logRows(3, 0.01, 0.1, 31);
    expect(rows.map(r => r.n)).toEqual([11, 10, 10]);
    const e = toEngine({ ...defaultDesign(), rows });
    expect(e.N).toBe(31); expect(e.G).toBe(3); expect(e.counts).toEqual([11, 10, 10]); expect(e.loS).toBe(0.01);
  });
  it('추천 적용은 소자 수 합계를 유지한다', () => {
    const d = defaultDesign();
    const a = applyChange(d, { kind: 'addRecipe', tauS: 0.0136 });
    expect(a.rows.length).toBe(4); expect(N(a)).toBe(N(d));
    const g = applyChange(d, { kind: 'setG', G: 5 }); expect(g.rows.length).toBe(5); expect(N(g)).toBe(N(d));
    expect(applyChange(d, { kind: 'cv', cv: 0.3 }).cv).toBe(0.3);
  });
  it('잘못된 설계·제안은 거른다', () => {
    expect(validateDesign({ ...defaultDesign(), rows: [{ id: 'x', label: 'a', tauS: 0.01, n: 1 }] }).length).toBeGreaterThan(0);
    expect(validateSimChange({ kind: 'setG', G: 2.5 })).toBe(false); expect(validateSimChange({ kind: 'cv', cv: 0.2 })).toBe(true);
  });
  it('측정 결과에서 불러오면 레시피 평균 τ·유효 소자 수·측정 편차를 쓴다', () => {
    const { exp, run, jobs } = measuredSample();
    const d = fromMeasured(exp, run, jobs, 'A');
    expect(d.rows.map(r => r.n)).toEqual([11, 10, 8]); expect(d.source!.tauS.length).toBe(29);
    expect(d.rows[0].tauS).toBeLessThan(d.rows[1].tauS); expect(d.cv).toBeGreaterThan(0.05);
  });
  it('설계안을 측정 실험으로 만들면 레시피마다 기판 하나', () => {
    const e = designToExperiment(defaultDesign());
    expect(e.arrays[0].substrates.length).toBe(3); expect(e.arrays[0].devices.length).toBe(30);
    expect(e.recipes[0].name).toContain('τ ≈'); expect(validateExperiment(e)).toEqual([]);
  });
});

describe('OpenAI 응답', () => {
  it('Responses API의 output에서 글자를 꺼낸다', () => {
    expect(outputText({ output: [{ type: 'reasoning' }, { type: 'message', content: [{ type: 'output_text', text: '안녕' }] }] })).toBe('안녕');
    expect(outputText({ output_text: '바로' })).toBe('바로');
    expect(() => outputText({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' }, output: [] })).toThrow(/잘렸다/);
    expect(extractDesign('```design\n{"kind":"cv","cv":0.2,"rationale":"r"}\n```')).toEqual({ change: { kind: 'cv', cv: 0.2 }, rationale: 'r' });
  });
});
