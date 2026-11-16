// 공정 변수 ↔ τ 짐작: 이미 측정한 레시피들의 (공정 변수 값, 측정 τ 중앙값)을 이은 선으로 새 조건의 τ를 짐작한다.
// log τ를 공정 변수에 대해 구간별 직선으로 잇는다. 범위 밖은 양 끝 구간을 그대로 연장한다(더 불확실).
// 정확한 예측이 아니다. 실제 τ는 만든 뒤 측정해야 안다.
import type { ArraySummary, Experiment, Recipe } from '../domain/types';

export interface ProcPoint { recipeId: string; value: number; tauS: number; n: number }
const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// 이 어레이에서 공정 변수 값이 있는 레시피마다 측정 τ의 중앙값
export function procPoints(exp: Experiment, s: ArraySummary): ProcPoint[] {
  const out: ProcPoint[] = [];
  for (const r of exp.recipes) {
    if (r.processValue == null || !isFinite(r.processValue)) continue;
    const t = s.devices.filter(d => d.recipeId === r.id && d.state === 'valid').map(d => d.tauS!);
    if (t.length) out.push({ recipeId: r.id, value: r.processValue, tauS: median(t), n: t.length });
  }
  return out.sort((a, b) => a.value - b.value);
}

// 공정 값이 커질 때 τ가 한 방향으로만 움직이는가 (아니면 짐작하지 않는다)
export function trend(p: ProcPoint[]): 'up' | 'down' | null {
  if (p.length < 2) return null;
  let up = true, down = true;
  for (let i = 1; i < p.length; i++) { if (!(p[i].value > p[i - 1].value)) return null; if (p[i].tauS <= p[i - 1].tauS) up = false; if (p[i].tauS >= p[i - 1].tauS) down = false; }
  return up ? 'up' : down ? 'down' : null;
}

// 공정 값 v에서의 τ 짐작
export function tauAt(p: ProcPoint[], v: number): { tauS: number; extrap: boolean } | null {
  if (!trend(p)) return null;
  let i = p.findIndex(x => x.value >= v); const extrap = v < p[0].value || v > p[p.length - 1].value;
  if (i <= 0) i = 1; if (i === -1 || i >= p.length) i = p.length - 1;
  const a = p[i - 1], b = p[i], f = (v - a.value) / (b.value - a.value);
  return { tauS: Math.exp(Math.log(a.tauS) + f * (Math.log(b.tauS) - Math.log(a.tauS))), extrap };
}

// τ를 얻으려면 공정 값을 대략 얼마로 하면 되나 (역으로)
export function valueFor(p: ProcPoint[], tauS: number): { value: number; extrap: boolean } | null {
  const tr = trend(p); if (!tr) return null;
  const q = tr === 'up' ? p : [...p].reverse();            // τ가 커지는 순서
  const L = Math.log(tauS);
  let i = q.findIndex(x => Math.log(x.tauS) >= L); const extrap = L < Math.log(q[0].tauS) || L > Math.log(q[q.length - 1].tauS);
  if (i <= 0) i = 1; if (i === -1 || i >= q.length) i = q.length - 1;
  const a = q[i - 1], b = q[i], f = (L - Math.log(a.tauS)) / (Math.log(b.tauS) - Math.log(a.tauS));
  return { value: a.value + f * (b.value - a.value), extrap };
}

// 보기 좋은 값으로 반올림 (공정 조건으로 적을 수 있게)
export const niceValue = (v: number) => { const a = Math.abs(v); return a >= 100 ? Math.round(v / 5) * 5 : a >= 10 ? Math.round(v) : +v.toPrecision(2); };

// 레시피 이름·메모에서 "이름 숫자 단위"를 찾는다 (예: "Annealing Temp 90°C" → Annealing Temp, 90, °C)
export function parseProcess(text: string): { name: string; value: number; unit: string } | null {
  const m = text.match(/([A-Za-z가-힣][A-Za-z가-힣 _\-./]*?)\s*[:=]?\s*(-?\d+(?:\.\d+)?)\s*([°A-Za-zµμ%/]+)?\s*$/);
  if (!m) return null;
  return { name: m[1].trim(), value: +m[2], unit: (m[3] ?? '').trim() };
}
// 모든(2개 이상) 레시피에서 같은 이름·단위로 찾히면 제안
export function suggestAxis(recipes: Recipe[]): { name: string; unit: string; values: Record<string, number> } | null {
  const found = recipes.map(r => ({ r, p: parseProcess(r.processNote || '') ?? (/^레시피\s*\d+$/.test(r.name.trim()) ? null : parseProcess(r.name)) })).filter(x => x.p);
  if (found.length < 2) return null;
  const key = (p: { name: string; unit: string }) => `${p.name.toLowerCase()}|${p.unit}`;
  const k0 = key(found[0].p!);
  if (!found.every(x => key(x.p!) === k0)) return null;
  return { name: found[0].p!.name, unit: found[0].p!.unit, values: Object.fromEntries(found.map(x => [x.r.id, x.p!.value])) };
}
