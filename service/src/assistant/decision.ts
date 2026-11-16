// 결과 화면의 "판단": 레시피를 더 만들지 정한다.
// 기준은 시뮬레이션 연구(실험 1·2) 결과다: 최대 빈틈 1.5배 이하면 이상적 수준에 가깝고(82%가 동등), 2배를 넘으면 동등한 조건이 없었다.
// 편차는 측정 노이즈보다 클 때만 빈틈을 메우는 데 도움이 됐다.
import type { ArraySummary, Run } from '../domain/types';

export const GAP_OK = 1.5;      // 이하: 레시피 추가 불필요
export const GAP_BAD = 2.0;     // 초과: 빈틈을 메울 레시피 추가 권장
export const SPAN_NARROW = 3;   // τ 범위(최대/최소)가 이보다 좁으면: 빈틈은 없어도 다루는 시간 척도가 좁다

export interface Gap { ratio: number; loS: number; hiS: number; loId: string; hiId: string; loRecipe: string; hiRecipe: string; targetS: number }
export type Level = 'measure' | 'ok' | 'border' | 'fill';
export interface Decision { level: Level; title: string; reasons: string[]; gaps: Gap[]; cv: number | null; noisePct: number }

const ms = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;
const x = (r: number) => `${r.toFixed(2)}배`;

// 이웃한 두 소자 τ의 비율이 min보다 큰 구간을 모두 찾는다 (큰 순서)
export function gapsOf(s: ArraySummary, min = GAP_OK): Gap[] {
  const v = s.devices.filter(d => d.state === 'valid' && d.tauS != null).sort((a, b) => a.tauS! - b.tauS!);
  const out: Gap[] = [];
  for (let i = 0; i < v.length - 1; i++) {
    const r = v[i + 1].tauS! / v[i].tauS!;
    if (r > min) out.push({ ratio: r, loS: v[i].tauS!, hiS: v[i + 1].tauS!, loId: v[i].deviceId, hiId: v[i + 1].deviceId,
      loRecipe: v[i].recipeId, hiRecipe: v[i + 1].recipeId, targetS: Math.sqrt(v[i].tauS! * v[i + 1].tauS!) });
  }
  return out.sort((a, b) => b.ratio - a.ratio);
}

export function decide(s: ArraySummary, run: Run): Decision {
  const noisePct = run.snapshot.settings.noisePct, cv = s.betweenDeviceCv;
  const gaps = gapsOf(s);
  const bad = s.counts.fitFailed + s.counts.measureFailed + s.counts.unmeasured;
  const reasons: string[] = [];
  if (s.counts.valid < 2) return { level: 'measure', title: '소자를 더 측정해야 판단할 수 있다', reasons: ['제대로 측정된 소자가 2개 미만이다.'], gaps, cv, noisePct };
  if (bad > 0) reasons.push(`측정에 실패했거나 아직 안 잰 소자 ${bad}개를 빼고 계산했다. 그 소자들이 빈 곳을 채우고 있었을 수 있으니 다시 재 보는 편이 낫다.`);
  const r = s.gap.ratio!;
  if (cv != null) reasons.push(cv * 100 > noisePct
    ? `같은 레시피 소자끼리도 τ가 ${(cv * 100).toFixed(1)}% 정도 다르다. 측정 노이즈(${noisePct}%)보다 커서, 이 차이가 레시피 사이의 빈 곳을 일부 메워 준다.`
    : `같은 레시피 소자끼리의 τ 차이(${(cv * 100).toFixed(1)}%)가 측정 노이즈(${noisePct}%)보다 작아, 빈 곳을 메우는 데 도움이 안 된다. 레시피 τ 간격으로 메워야 한다.`);
  if (r <= GAP_OK) {
    reasons.unshift(`τ를 작은 것부터 늘어놓았을 때 이웃한 두 소자의 τ 비율(빈틈)이 가장 큰 곳도 ${x(r)}다. 연구(시뮬레이션)에서는 ${GAP_OK}배 이하면 τ를 촘촘히 고르게 채운 경우와 성능이 거의 같았다.`);
    const span = s.gap.rangeRatio;
    if (!bad && span != null && span < SPAN_NARROW) {
      reasons.push(`다만 가장 느린 τ가 가장 빠른 τ의 ${x(span)}밖에 안 돼서, 소자들이 비슷한 길이의 시간만 기억한다. 더 짧거나 긴 기억이 필요하면 τ가 더 빠르거나 느린 레시피를 추가해 볼 만하다.`);
      return { level: 'border', title: '추가는 선택: 소자들의 τ가 비슷하다', reasons, gaps, cv, noisePct };
    }
    return { level: bad ? 'measure' : 'ok', title: bad ? '실패한 소자를 다시 잰 뒤 판단한다' : '레시피를 더 만들 필요가 없다', reasons, gaps, cv, noisePct };
  }
  const lo = s.gap.lo!, hi = s.gap.hi!, target = Math.sqrt(lo.tauS * hi.tauS);
  if (r <= GAP_BAD) {
    reasons.unshift(`가장 큰 빈틈이 ${x(r)}다 (${ms(lo.tauS)}와 ${ms(hi.tauS)} 사이에 소자가 없다). 연구에서 ${GAP_OK}–${GAP_BAD}배는 손해가 있기도 하고 없기도 했던 구간이다.`);
    return { level: bad ? 'measure' : 'border', title: '추가는 선택: 빈 곳이 조금 있다', reasons, gaps, cv, noisePct };
  }
  reasons.unshift(`가장 큰 빈틈이 ${x(r)}다 (${ms(lo.tauS)}와 ${ms(hi.tauS)} 사이에 소자가 없다). 연구에서는 ${GAP_BAD}배를 넘으면 τ를 촘촘히 채운 경우보다 성능이 늘 낮았다.`);
  reasons.push(`τ ≈ ${ms(target)}(두 τ의 중간)인 레시피를 하나 더하면 이 빈틈이 약 ${x(Math.sqrt(r))} 두 개로 나뉜다.`);
  return { level: bad ? 'measure' : 'fill', title: `레시피를 하나 더 만드는 것을 권한다 (τ ≈ ${ms(target)})`, reasons, gaps, cv, noisePct };
}

// 여러 어레이 중 가장 급한 판단 (홈 화면의 "다음 할 일"용)
const RANK: Record<Level, number> = { measure: 3, fill: 2, border: 1, ok: 0 };
export const worst = (ds: Decision[]) => ds.reduce<Decision | null>((w, d) => !w || RANK[d.level] > RANK[w.level] ? d : w, null);
