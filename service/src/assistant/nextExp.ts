// "다음 실험 만들기": 지금 실험을 복제해 대조 어레이(현재 설계)와 처리 어레이(바꾼 설계)를 같은 실험 안에 둔다.
// 대조를 같이 두면 제작 배치·측정일 차이를 처리 효과와 구분할 수 있다.
// τ는 목표로 입력하는 값이 아니라 측정으로 얻는 값이다. 새 레시피는 "τ ≈ X ms가 나오는 공정 조건을 찾아야 하는 레시피"로 만든다.
import type { ArrayDef, Experiment, Recipe } from '../domain/types';
import { plansOf, buildArray, evenPlans, uid, type SubstratePlan } from '../domain/model';

export type Change =
  | { kind: 'cv'; arrayId: string; cv: number }               // 같은 레시피, 소자 간 편차만 다른 공정
  | { kind: 'addRecipe'; arrayId: string; tauS: number }      // 측정 τ 분포의 빈 구간을 메울 레시피 하나 추가
  | { kind: 'setG'; arrayId: string; G: number };            // 같은 τ 범위를 레시피 G개로 나눔

const ms = (s: number) => `${(s * 1e3).toPrecision(3)} ms`;

export function describeChange(c: Change, e: Experiment): string {
  const a = e.arrays.find(x => x.id === c.arrayId)?.name ?? c.arrayId;
  if (c.kind === 'cv') return `${a} 기준, 소자 간 편차 ${(c.cv * 100).toFixed(0)}%`;
  if (c.kind === 'addRecipe') return `${a} 기준, τ ≈ ${ms(c.tauS)} 레시피 추가`;
  return `${a} 기준, 공정 레시피 ${c.G}종`;
}

export function validateChange(c: unknown, e: Experiment): c is Change {
  const x = c as Change; if (!x || typeof x !== 'object' || !e.arrays.some(a => a.id === x.arrayId)) return false;
  if (x.kind === 'cv') return typeof x.cv === 'number' && x.cv >= 0 && x.cv <= 1;
  if (x.kind === 'addRecipe') return typeof x.tauS === 'number' && x.tauS > 0 && x.tauS < 10;
  if (x.kind === 'setG') { const n = e.arrays.find(a => a.id === x.arrayId)!.devices.length; return Number.isInteger(x.G) && x.G >= 1 && x.G <= n; }
  return false;
}

// 소자 수 n을 유지하면서 새 레시피에 k개를 주고, 나머지는 기존 비율대로 줄인다 (최대 나머지 방식)
function makeRoom(counts: SubstratePlan[], newId: string, k: number): SubstratePlan[] {
  const n = counts.reduce((s, c) => s + c.n, 0), left = n - k;
  const raw = counts.map(c => c.n * left / n), base = raw.map(Math.floor);
  let rest = left - base.reduce((s, v) => s + v, 0);
  raw.map((v, i) => [v - base[i], i] as const).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (rest > 0) { base[i]++; rest--; } });
  return [...counts.map((c, i) => ({ recipeId: c.recipeId, n: base[i] })), { recipeId: newId, n: k }].filter(c => c.n > 0);
}

// measuredMeanS: 최근 측정에서 레시피별 평균 τ (없으면 모의 장비 값으로 대신한다 — 데모 전용)
export function buildNextExperiment(e: Experiment, c: Change, rationale: string, measuredMeanS: Record<string, number> = {}): Experiment {
  const base = e.arrays.find(a => a.id === c.arrayId)!;
  // 측정에 쓴(포함된) 소자 기준의 기판 계획. 다음 실험에서는 같은 수만큼 새로 만든다고 본다
  const baseCounts = plansOf({ ...base, devices: base.devices.filter(d => d.included) }).filter(p => p.n > 0).map(p => ({ recipeId: p.recipeId, n: p.n }));
  const N = baseCounts.reduce((s, x) => s + x.n, 0);
  const tauOf = (r: Recipe) => measuredMeanS[r.id] ?? r.demoTauS;
  const used = [...new Set(baseCounts.map(x => x.recipeId))].map(id => e.recipes.find(r => r.id === id)!).sort((a, b) => tauOf(a) - tauOf(b));
  const meanCv = used.reduce((s, r) => s + r.demoCv, 0) / Math.max(1, used.length);
  const lo = used.length ? tauOf(used[0]) : 0.0242, hi = used.length ? tauOf(used[used.length - 1]) : 0.0242;
  let recipes: Recipe[] = e.recipes.map(r => ({ ...r }));
  let next = 1 + Math.max(0, ...recipes.map(r => Number(r.id.replace(/\D/g, '')) || 0));
  const newRecipe = (tauS: number, why: string, cv = meanCv): Recipe =>
    ({ id: `R${next++}`, name: `새 레시피 (τ ≈ ${ms(tauS)})`, processNote: `${why} 측정에서 τ ≈ ${ms(tauS)}가 나오는 공정 조건을 찾아 적는다. (데모에서는 모의 장비가 이 값으로 소자를 흉내 낸다)`, demoTauS: +tauS.toPrecision(4), demoCv: cv });
  let treatCounts: SubstratePlan[];
  if (c.kind === 'cv') {
    const added = used.map(r => ({ ...r, id: `R${next++}`, name: `${r.name} · 편차 키운 공정`, demoCv: c.cv,
      processNote: `${r.id}와 같은 τ 대역, 소자 간 편차만 키운 공정 (편차 ≈ ${(c.cv * 100).toFixed(0)}%). 편차를 키우는 공정 방법은 문헌 확인 필요.` }));
    recipes = [...recipes, ...added];
    treatCounts = baseCounts.map(x => ({ recipeId: added[used.findIndex(r => r.id === x.recipeId)].id, n: x.n }));
  } else if (c.kind === 'addRecipe') {
    const r = newRecipe(c.tauS, '측정 τ 분포의 가장 큰 공백을 메우려는 레시피다.'); recipes = [...recipes, r];
    treatCounts = makeRoom(baseCounts, r.id, Math.max(1, Math.round(N / (baseCounts.length + 1))));
  } else {
    const G = c.G;
    const targets = G === 1 ? [Math.sqrt(lo * hi)] : Array.from({ length: G }, (_, k) => Math.exp(Math.log(lo) + (Math.log(hi) - Math.log(lo)) * k / (G - 1)));
    const ids = targets.map(t => {
      const ex = used.find(r => Math.abs(tauOf(r) / t - 1) < 0.08); if (ex) return ex.id;    // 이미 그 τ 대역의 레시피가 있으면 그대로 쓴다
      const r = newRecipe(t, `τ 범위 ${ms(lo)}–${ms(hi)}를 레시피 ${G}종으로 나누려는 레시피다.`); recipes.push(r); return r.id;
    });
    treatCounts = evenPlans(N, [...new Set(ids)]);
  }
  const control: ArrayDef = { id: 'C', name: '대조 (현재 설계)', batch: '', fabDate: '', memo: `${base.name}과 같은 레시피·같은 기판별 소자 수`, ...buildArray('C', baseCounts) };
  const treat: ArrayDef = { id: 'T', name: '처리 (바꾼 설계)', batch: '', fabDate: '', memo: describeChange(c, e), ...buildArray('T', treatCounts) };
  const now = Date.now();
  return {
    id: uid('exp'), name: `다음 실험: ${describeChange(c, e)}`.slice(0, 80), createdAt: now, updatedAt: now, seed: e.seed + 1,
    description: `[${e.name}의 결과로 만든 다음 실험] ${rationale}\n대조 어레이 C는 지금 설계, 처리 어레이 T는 바꾼 설계다. 같은 배치에서 만들고 같은 조건으로 함께 측정해 비교한다. 기판별 소자 수는 준비 화면에서 실제 제작 계획에 맞게 고친다.`,
    recipes, arrays: [control, treat],
  };
}
