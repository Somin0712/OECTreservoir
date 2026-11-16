// 규칙 기반 실험 설계 추천. 모든 문장에 근거 종류를 붙인다.
//   측정 데이터: 이 앱에서 측정·적합한 값으로 계산한 것
//   시뮬레이션: RC 성능 시뮬레이션(측정 τ 또는 가상 설계) 결과
//   문헌: 사용자가 '문헌 메모'에 채운 근거 (비어 있으면 '문헌 미입력')
//   AI 추정: 규칙을 만든 쪽의 일반적인 판단. 확인 전까지는 가설이다.
import type { Experiment, MeasurementJob, Run, ArraySummary } from '../domain/types';
import { summarize } from '../core/analysis';
import { diffInterval, type SweepResult } from '../rc/rc';
import type { MeasuredEval } from '../store/rc';
import type { Change } from './nextExp';

export type EvidenceKind = 'measured' | 'sim' | 'lit' | 'ai';
export interface Line { kind: EvidenceKind; text: string; lit?: string }
export type Action =
  | { kind: 'next'; label: string; change: Change; rationale: string }
  | { kind: 'goto'; label: string; page: 'measure' | 'results' | 'next' }
  | { kind: 'settings'; label: string; patch: { relaxS?: number; repeats?: number; noisePct?: number } }
  | { kind: 'apply'; label: string; change: SimChange; rationale: string };      // 시뮬레이터: 지금 설계에 적용
export interface Card { id: string; title: string; tone: 'do' | 'check' | 'info'; lines: Line[]; actions: Action[] }

const pct = (x: number | null | undefined, d = 0) => x == null ? '—' : `${(x * 100).toFixed(d)}%`;
const ms = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;
const x2 = (r: number | null | undefined) => r == null ? '—' : `${r.toFixed(2)}배`;
const sig = (d: { diff: number; half: number | null }) => d.half != null && Math.abs(d.diff) > d.half;

export interface Ctx { exp: Experiment; runs: Run[]; jobsByRun: Record<string, MeasurementJob[]>; evals: MeasuredEval[]; sweep: SweepResult | null }

export function latestRun(c: Ctx): Run | null {
  return [...c.runs].reverse().find(r => r.status === 'completed') ?? c.runs[c.runs.length - 1] ?? null;
}
export function summaries(c: Ctx): { run: Run; s: ArraySummary }[] {
  const r = latestRun(c); if (!r) return [];
  return r.snapshot.settings.arrayIds.map(a => ({ run: r, s: summarize(r, c.jobsByRun[r.id] ?? [], a) }));
}

export function recommend(c: Ctx): Card[] {
  const cards: Card[] = [];
  const run = latestRun(c);
  if (!run) {
    cards.push({ id: 'no-run', title: '먼저 측정한다', tone: 'do', lines: [{ kind: 'ai', text: '측정 결과가 없어서 데이터에 근거한 추천을 할 수 없다. 샘플 실험으로 한 번 측정하면 추천이 생긴다.' }],
      actions: [{ kind: 'goto', label: '측정 실행으로', page: 'measure' }] });
    return cards;
  }
  const sums = summaries(c);
  const st = run.snapshot.settings;

  // 1) 측정 품질: 적합 실패 → 측정 조건부터
  const failed = sums.reduce((n, x) => n + x.s.counts.fitFailed, 0);
  if (failed > 0) {
    const validTaus = sums.flatMap(x => x.s.devices.filter(d => d.state === 'valid').map(d => d.tauS!));
    const slow = validTaus.length ? Math.max(...validTaus) : 0;
    const relax = Math.ceil(Math.max(2 * st.pulse.relaxS, 5 * slow) * 10) / 10;
    cards.push({ id: 'fit-fail', title: '측정 조건부터 고친다', tone: 'do', lines: [
      { kind: 'measured', text: `실행 #${run.index}에서 적합 실패 소자 ${failed}개. 실패 소자가 빠진 채로 계산한 공백과 성능은 작게 또는 다르게 나온다.` },
      { kind: 'measured', text: `적합 실패는 완화 기록 시간(${ms(st.pulse.relaxS)})이 τ의 3배보다 짧을 때 주로 난다. 실패한 소자는 τ가 그보다 긴 소자일 가능성이 크다${slow ? ` (성공한 소자 중 가장 느린 τ ${ms(slow)})` : ''}.` },
      { kind: 'ai', text: '설계를 바꾸기 전에 측정 조건을 고쳐 다시 측정하는 편이 낫다. 지금 결과로 설계를 바꾸면 측정 문제를 설계 문제로 오해할 수 있다.' },
    ], actions: relax > st.pulse.relaxS ? [{ kind: 'settings', label: `완화 기록 ${(relax * 1e3).toFixed(0)} ms로 바꾸기`, patch: { relaxS: relax } }] : [] });
  }

  // 2) 반복 측정 변동이 소자 간 편차를 가림
  for (const { s } of sums) {
    if (s.repeatCvMedian != null && s.betweenDeviceCv != null && s.repeatCvMedian > 0.5 * s.betweenDeviceCv) {
      cards.push({ id: `rep-${s.arrayId}`, title: `${s.arrayId}: 반복 측정 변동이 커서 소자 간 편차가 흐려진다`, tone: 'check', lines: [
        { kind: 'measured', text: `반복 측정 변동 ${pct(s.repeatCvMedian, 1)} vs 소자 간 편차 ${pct(s.betweenDeviceCv, 1)}. 반복 변동이 편차의 절반을 넘는다.` },
        { kind: 'ai', text: '반복 횟수를 늘리거나 측정 노이즈를 줄이면 소자별 대표 τ가 안정된다. 그 전에는 편차 추정값을 설계 근거로 쓰기 어렵다.' },
      ], actions: [{ kind: 'settings', label: `반복 ${st.repeats + 2}회로 바꾸기`, patch: { repeats: st.repeats + 2 } }] });
    }
  }

  // 3) 최대 공백 → 레시피 하나 추가
  for (const { run: r, s } of sums) {
    const g = s.gap;
    if (!g.computable || !g.lo || !g.hi || g.ratio == null || g.ratio < 1.6) continue;
    const t = Math.sqrt(g.lo.tauS * g.hi.tauS);
    cards.push({ id: `gap-${s.arrayId}`, title: `${r.snapshot.arrays.find(a => a.id === s.arrayId)?.name}: 가장 큰 공백 사이에 레시피 추가`, tone: 'do', lines: [
      { kind: 'measured', text: `최대 공백 ${x2(g.ratio)}: ${g.lo.deviceId} ${ms(g.lo.tauS)} ↔ ${g.hi.deviceId} ${ms(g.hi.tauS)}.${s.partial ? ' (부분 결과)' : ''}` },
      { kind: 'measured', text: `τ가 두 값의 기하평균 ${ms(t)} 근처로 나오는 레시피를 더하면 이 공백은 약 ${x2(Math.sqrt(g.ratio))} 두 개로 나뉜다 (편차가 없다고 볼 때). 그 τ가 나오는 공정 조건은 따로 찾아야 한다.` },
      { kind: 'lit', lit: 'oect-tau-control', text: 'OECT τ를 원하는 대역으로 옮기는 공정·구조 변수' },
      { kind: 'ai', text: '공백이 줄면 성능이 오를 것이라는 건 아직 가설이다. RC 성능 시뮬레이션의 설계 탐색(레시피 수 축)으로 먼저 확인한다.' },
      { kind: 'lit', lit: 'gap-coverage', text: '시간상수 분포의 공백과 성능의 관계' },
    ], actions: [{ kind: 'next', label: '이 빈 곳을 메울 새 레시피 계획', change: { kind: 'addRecipe', arrayId: s.arrayId, tauS: +t.toPrecision(4) },
      rationale: `실행 #${r.index} ${s.arrayId}의 최대 공백 ${x2(g.ratio)} (${ms(g.lo.tauS)}–${ms(g.hi.tauS)}) 사이에 목표 τ ${ms(t)} 레시피를 추가한다.` }] });
  }

  // 4) 성능 시뮬레이션 결과
  const evs = c.evals.filter(e => e.runId === run.id);
  if (!evs.length) {
    cards.push({ id: 'no-eval', title: '성능 시뮬레이션을 기다리는 중', tone: 'info', lines: [
      { kind: 'ai', text: '③ 결과 화면에서 측정 τ로 MC·NARMA10을 자동 계산한다. 계산이 끝나면 어레이 비교 추천이 생긴다.' }],
      actions: [{ kind: 'goto', label: '③ 결과로', page: 'results' }] });
  } else {
    const byNoise = new Map<number, MeasuredEval[]>(); for (const e of evs) byNoise.set(e.noisePct, [...(byNoise.get(e.noisePct) ?? []), e]);
    for (const [noise, list] of byNoise) {
      if (list.length < 2) continue;
      const [a, b] = [...list].sort((x, y) => x.recipes.length - y.recipes.length);
      const d = diffInterval(b.point.mc, a.point.mc);
      cards.push({ id: `cmp-${noise}`, title: `${a.arrayName}(레시피 ${a.recipes.length}종) vs ${b.arrayName}(${b.recipes.length}종)`, tone: 'info', lines: [
        { kind: 'sim', text: `판독 노이즈 ${noise}%에서 MC ${a.point.mc.mean.toFixed(2)} vs ${b.point.mc.mean.toFixed(2)}, 차이 ${d.diff >= 0 ? '+' : ''}${d.diff.toFixed(2)}${d.half != null ? ` ± ${d.half.toFixed(2)}` : ''}. ${sig(d) ? '시드 간 변동보다 큰 차이다.' : '시드 간 변동 안의 차이다.'}` },
        { kind: 'sim', text: `같은 범위 로그 등간격 대비 비율 ${a.point.ratio.mean.toFixed(3)} vs ${b.point.ratio.mean.toFixed(3)}. 실제 τ 범위 ${x2(a.point.spanRatio)} vs ${x2(b.point.spanRatio)}.` },
        { kind: 'ai', text: sig(d) && d.diff > 0 ? `레시피를 ${b.recipes.length}종으로 늘린 쪽이 시뮬레이션상 낫다. 다만 두 어레이는 τ 범위도 다르므로 범위 차이 효과가 섞여 있을 수 있다.` : '이 차이만으로 레시피 수를 늘릴 근거는 약하다. 공정 비용을 고려하면 적은 쪽을 유지하는 편이 낫다.' },
      ], actions: [] });
    }
  }

  // 5) 설계 탐색: 편차 축
  const sw = c.sweep;
  if (!sw && evs.length) {
    cards.push({ id: 'no-sweep', title: '편차·레시피 수를 바꾼 시뮬레이션이 아직 없다', tone: 'info', lines: [
      { kind: 'ai', text: '④ 다음 실험 화면을 열면 지금 어레이를 기준으로 편차와 레시피 수를 바꾼 시뮬레이션을 자동으로 돌린다. 끝나면 편차·레시피 수 추천이 생긴다.' }],
      actions: [{ kind: 'goto', label: '④ 다음 실험으로', page: 'next' }] });
  }
  if (sw) {
    const arrId = c.exp.arrays.find(a => a.id === sw.request.sourceArrayId)?.id ?? c.exp.arrays[0]?.id;
    // 측정 실험에서는 편차를 일부러 바꾸는 제안(=공정 조절)은 버튼으로 만들지 않는다. 편차는 측정으로 아는 값이다.
    cards.push(...sweepCards(sw, (ch, what, rationale) => !arrId || ch.kind === 'cv' ? null : ch.kind === 'addRecipe' ? { kind: 'next', label: '이 빈 곳을 메울 새 레시피 계획', change: { ...ch, arrayId: arrId } as Change, rationale } : { kind: 'next', label: `${what} 처리 어레이로 새 실험 만들기`, change: { ...ch, arrayId: arrId } as Change, rationale }));
  }

  // 7) 실험 설계 원칙 (항상)
  cards.push({ id: 'principle', title: '빈틈은 배치로 메우고, 큰 변경은 대조와 함께', tone: 'info', lines: [
    { kind: 'ai', text: '빈틈을 메울 레시피는 같은 어레이에 기판을 추가하는 "새 레시피 계획"으로 넣는다. 기존 소자 측정값은 이어 쓰고 새 기판만 측정한다.' },
    { kind: 'ai', text: '레시피 구성을 통째로 바꾸는 "새 실험"은 현재 설계(대조 C)와 바꾼 설계(처리 T)를 함께 넣는다. 제작 배치·측정일 차이를 처리 효과와 구분하기 위해서다.' },
    { kind: 'ai', text: '편차는 공정에서 직접 정하는 값이 아니라 측정으로 아는 값이다. 일부러 키우는 것은 공정 조절이므로 여기서는 제안하지 않는다.' },
  ], actions: [] });
  return cards;
}


// 설계 탐색 결과 해석 (측정 장비의 ④와 시뮬레이터가 같이 쓴다). act: 제안을 화면 동작으로 바꾸는 함수
export type SimChange = { kind: 'cv'; cv: number } | { kind: 'setG'; G: number } | { kind: 'addRecipe'; tauS: number };
export function sweepCards(sw: SweepResult, act: (c: SimChange, what: string, rationale: string) => Action | null): Card[] {
  const cards: Card[] = [];
  {
    const b = sw.request.base;
    const cvRows = sw.rows.filter(r => r.axis === 'cv' && r.value > b.cv);
    const best = cvRows.reduce<typeof cvRows[number] | null>((m, r) => !m || r.point.mc.mean > m.point.mc.mean ? r : m, null);
    if (best) {
      const d = diffInterval(best.point.mc, sw.base.mc);
      const dIdeal = best.point.mcIdeal.mean - sw.base.mcIdeal.mean;
      const dRatio = best.point.ratio.mean - sw.base.ratio.mean;
      const rangeShare = d.diff > 0 ? Math.max(0, Math.min(1, dIdeal / d.diff)) : 0;
      const lines: Line[] = [
        { kind: 'sim', text: `편차 ${pct(b.cv)} → ${pct(best.value)}: MC ${sw.base.mc.mean.toFixed(2)} → ${best.point.mc.mean.toFixed(2)} (${d.diff >= 0 ? '+' : ''}${d.diff.toFixed(2)}${d.half != null ? ` ± ${d.half.toFixed(2)}` : ''}). ${sig(d) ? '시드 간 변동보다 크다.' : '시드 간 변동 안이다.'}` },
        { kind: 'sim', text: `같은 범위 로그 등간격 MC도 ${dIdeal >= 0 ? '+' : ''}${dIdeal.toFixed(2)} 변했다 (실제 τ 범위 ${x2(sw.base.spanRatio)} → ${x2(best.point.spanRatio)}). 비율은 ${sw.base.ratio.mean.toFixed(3)} → ${best.point.ratio.mean.toFixed(3)}.` },
      ];
      if (sig(d) && d.diff > 0) {
        if (rangeShare >= 0.5) {
          lines.push({ kind: 'ai', text: `MC 증가의 약 ${(rangeShare * 100).toFixed(0)}%는 편차 때문에 τ 범위가 넓어진 효과로 설명된다. "편차가 다양성을 높였다"고 해석하기 어렵다. 범위를 넓히는 레시피(양 끝 목표 τ 조정)를 따로 시험해 두 효과를 가르는 편이 낫다.` });
          lines.push({ kind: 'lit', lit: 'tau-diversity', text: '시간상수 범위·다양성과 MC의 관계' });
        } else {
          lines.push({ kind: 'ai', text: `범위 효과를 빼고도 비율이 ${dRatio >= 0 ? '+' : ''}${dRatio.toFixed(3)} 올랐다. 편차가 레시피 사이를 메우는 효과가 있어 보인다. 편차를 키운 처리 어레이를 대조와 함께 제작해 확인할 만하다.` });
          lines.push({ kind: 'lit', lit: 'd2d-variation', text: '소자 간 편차를 reservoir 다양성으로 쓰는 근거' });
        }
        lines.push({ kind: 'ai', text: '소자 간 편차는 공정에서 직접 정하는 값이 아니다. 실제로 키우려면 의도적인 공정 섭동(조건 미세 변경, 배치 혼합 등)이 필요하고, 그 방법과 수율 영향은 문헌 확인이 필요하다.' });
        lines.push({ kind: 'lit', lit: 'variation-control', text: '편차를 의도적으로 키우는 공정 방법' });
      } else {
        lines.push({ kind: 'ai', text: '편차를 키워도 시뮬레이션상 이득이 분명하지 않다. 편차보다 레시피 수나 τ 범위를 바꾸는 쪽을 먼저 본다.' });
      }
      cards.push({ id: 'sw-cv', title: sig(d) && d.diff > 0 ? (rangeShare >= 0.5 ? '편차 효과는 대부분 범위 확대 효과다' : '편차를 키운 설계를 시험한다') : '편차를 키워도 이득이 불분명하다', tone: sig(d) && d.diff > 0 && rangeShare < 0.5 ? 'do' : 'check', lines,
        actions: sig(d) && d.diff > 0 && rangeShare < 0.5 ? [act({ kind: 'cv', cv: best.value }, `편차 ${pct(best.value)}`,
          `설계 탐색에서 편차 ${pct(b.cv)} → ${pct(best.value)}일 때 MC ${sw.base.mc.mean.toFixed(2)} → ${best.point.mc.mean.toFixed(2)} (시뮬레이션). 범위 효과 비중 약 ${(rangeShare * 100).toFixed(0)}%.`)].filter((x): x is Action => !!x) : [] });
    }

    // 6) 설계 탐색: 레시피 수 축 / G95
    if (sw.g95 != null) {
      const lines: Line[] = [{ kind: 'sim', text: `기준 MC(N개 모두 다른 τ) ${sw.ref.mc.mean.toFixed(2)}의 95%에 처음 닿는 레시피 수는 G = ${sw.g95} (후보 안에서). 지금 설계는 G = ${b.G}.` }];
      let action: Action | null = null, title: string, tone: Card['tone'] = 'info';
      if (b.G < sw.g95) {
        title = `레시피를 ${sw.g95}종으로 늘리는 설계를 시험한다`; tone = 'do';
        lines.push({ kind: 'ai', text: '레시피 수를 늘리는 것은 공정 비용이 들지만, 편차와 달리 직접 정할 수 있는 변수라 재현하기 쉽다.' });
        action = act({ kind: 'setG', G: sw.g95 }, `레시피 ${sw.g95}종`, `설계 탐색에서 G = ${sw.g95}가 기준 MC의 95%에 처음 도달 (시뮬레이션, 편차 ${pct(b.cv)}).`);
      } else if (b.G > sw.g95) {
        title = `레시피를 ${sw.g95}종으로 줄여도 될 수 있다`; tone = 'check';
        lines.push({ kind: 'ai', text: `지금 편차에서는 레시피 ${sw.g95}종으로도 95%를 유지한다. 공정 레시피 수를 줄이면 제작이 쉬워진다. 줄인 설계를 대조와 함께 측정해 확인한다.` });
        action = act({ kind: 'setG', G: sw.g95 }, `레시피 ${sw.g95}종`, `설계 탐색에서 G = ${sw.g95}로도 기준 MC의 95% 유지 (시뮬레이션, 편차 ${pct(b.cv)}).`);
      } else {
        title = '지금 레시피 수가 G95와 같다';
        lines.push({ kind: 'ai', text: '레시피 수는 유지하고, 측정 품질이나 τ 범위 쪽을 먼저 본다.' });
      }
      lines.push({ kind: 'lit', lit: 'recipe-count', text: '공정 레시피 수와 제작 비용·수율' });
      cards.push({ id: 'sw-g', title, tone, lines, actions: action ? [action] : [] });
    }
  }
  return cards;
}

// AI 대화에 넘길 요약 (숫자만, 원시 파형 없음)
export function contextForAi(c: Ctx, cards: Card[], lit: { key: string; topic: string; citation: string; summary: string; stance: string }[]) {
  const run = latestRun(c);
  return {
    note: '데모 모드. 측정 데이터는 합성 데이터이고, 성능은 τ를 넣은 시뮬레이션 값이다.',
    experiment: { name: c.exp.name, process_variable: c.exp.processAxis ?? null, recipes: c.exp.recipes.map(r => ({ id: r.id, name: r.name, process_note: r.processNote, process_value: r.processValue ?? null })),
      arrays: c.exp.arrays.map(a => ({ id: a.id, name: a.name, devices: a.devices.length, excluded: a.devices.filter(d => !d.included).length,
        devices_per_recipe: Object.fromEntries(a.devices.reduce((m, d) => m.set(d.recipeId, (m.get(d.recipeId) ?? 0) + 1), new Map<string, number>())) })) },
    latest_run: run && { index: run.index, status: run.status, repeats: run.snapshot.settings.repeats, tau_noise_pct: run.snapshot.settings.noisePct, relax_ms: run.snapshot.settings.pulse.relaxS * 1e3 },
    measured: summaries(c).map(({ s }) => ({ array: s.arrayId, partial: s.partial, counts: s.counts, max_gap_ratio: s.gap.ratio, gap_ms: s.gap.lo && s.gap.hi ? [s.gap.lo.tauS * 1e3, s.gap.hi.tauS * 1e3] : null,
      recipe_tau_ms: s.recipes.map(r => ({ recipe: r.recipeId, n: r.n, mean: r.meanS && r.meanS * 1e3, cv: r.cv })),
      tau_range_ratio: s.gap.rangeRatio, between_device_cv: s.betweenDeviceCv, repeat_cv_median: s.repeatCvMedian })),
    simulation_measured_tau: c.evals.filter(e => e.runId === run?.id).map(e => ({ array: e.arrayId, readout_noise_pct: e.noisePct, seeds: e.seeds, n_valid: e.nValid,
      mc: [e.point.mc.mean, e.point.mc.ci], mc_same_range_log_uniform: e.point.mcIdeal.mean, ratio: e.point.ratio.mean, narma10_nrmse: [e.point.narma.mean, e.point.narma.ci] })),
    simulation_design_sweep: c.sweep && { base: c.sweep.request.base, readout_noise_pct: c.sweep.request.noisePct, seeds: c.sweep.request.seeds, ref_mc_all_distinct: c.sweep.ref.mc.mean, g95: c.sweep.g95,
      rows: c.sweep.rows.map(r => ({ axis: r.axis, value: r.value, mc: [r.point.mc.mean, r.point.mc.ci], mc_same_range: r.point.mcIdeal.mean, ratio: r.point.ratio.mean, span: r.point.spanRatio, max_gap: r.point.maxGap, narma10: r.point.narma.mean })) },
    rule_based_recommendations: cards.map(k => ({ title: k.title, lines: k.lines.map(l => `[${l.kind}] ${l.text}`) })),
    literature_notes: lit.filter(n => n.citation.trim()).map(n => ({ key: n.key, topic: n.topic, citation: n.citation, summary: n.summary, stance: n.stance })),
    literature_topics_without_notes: lit.filter(n => !n.citation.trim()).map(n => n.key),
  };
}
