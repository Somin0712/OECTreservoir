// 기본값, 샘플 실험, 소자 배정, 입력 검증
import type { ArrayDef, Device, Experiment, MeasureSettings, Recipe, Substrate } from './types';

export const uid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
export const pad2 = (i: number) => String(i).padStart(2, '0');

export const DEFAULT_SETTINGS: MeasureSettings = {
  arrayIds: [],
  repeats: 3,
  pulse: { shape: 'square', preS: 0.02, widthS: 0.4, relaxS: 0.6, dtS: 0.001, ampV: 0.2, vdV: -0.5 },
  noisePct: 2,
  seed: 42,
  failRatePct: 0,
};

// 기판 계획: 기판마다 레시피 하나와 소자 수 (소자 수는 기판마다 다르게 정할 수 있다)
export interface SubstratePlan { recipeId: string; n: number; memo?: string; batch?: number }

export function plansOf(a: ArrayDef): SubstratePlan[] {
  return a.substrates.map(s => ({ recipeId: s.recipeId, n: a.devices.filter(d => d.substrateId === s.id).length, memo: s.memo, batch: s.batch ?? 1 }));
}

// 기판 계획으로 어레이의 기판·소자 목록을 만든다. 기판 ID는 A1, A2…, 소자 ID는 A1-01…
// 같은 ID·같은 레시피였던 소자는 측정 포함 여부와 메모를 이어받는다.
export function buildArray(arrayId: string, plans: SubstratePlan[], prev: Device[] = []): Pick<ArrayDef, 'substrates' | 'devices'> {
  const substrates: Substrate[] = [], devices: Device[] = [];
  plans.forEach((p, i) => {
    const sid = `${arrayId}${i + 1}`;
    substrates.push({ id: sid, recipeId: p.recipeId, memo: p.memo ?? '', batch: p.batch ?? 1 });
    for (let k = 1; k <= p.n; k++) {
      const id = `${sid}-${pad2(k)}`, old = prev.find(d => d.id === id && d.recipeId === p.recipeId);
      devices.push({ id, substrateId: sid, recipeId: p.recipeId, included: old?.included ?? true, memo: old?.memo ?? '' });
    }
  });
  return { substrates, devices };
}

// 계획용: 소자 n개를 레시피 G종의 기판에 가능한 한 고르게 (다음 실험 설계안에서만 쓴다. 준비 화면에서 고칠 수 있다)
export function evenPlans(n: number, recipeIds: string[]): SubstratePlan[] {
  const G = recipeIds.length;
  return recipeIds.map((recipeId, g) => ({ recipeId, n: Math.floor(n / G) + (g < n % G ? 1 : 0) }));
}

// 예전 형식 레시피(targetTauS·cv) → 모의 장비 값(demoTauS·demoCv)
export function migrateRecipe(r: Recipe): Recipe {
  const o = r as Recipe & { targetTauS?: number; cv?: number };
  const { targetTauS, cv, ...rest } = o;
  return { ...rest, demoTauS: o.demoTauS ?? targetTauS ?? 0.0242, demoCv: o.demoCv ?? cv ?? 0.1, processNote: o.processNote ?? '' };
}

// 예전 형식(기판 없음)으로 저장된 어레이: 레시피마다 기판 하나로 본다. 소자 ID는 그대로 둔다.
export function migrateArray(a: ArrayDef): ArrayDef {
  if (Array.isArray(a.substrates) && a.devices.every(d => d.substrateId)) return a;
  const order: string[] = []; for (const d of a.devices) if (!order.includes(d.recipeId)) order.push(d.recipeId);
  const substrates = order.map((rid, i) => ({ id: `${a.id}${i + 1}`, recipeId: rid, memo: '' }));
  return { ...a, substrates, devices: a.devices.map(d => ({ ...d, substrateId: substrates.find(s => s.recipeId === d.recipeId)!.id })) };
}

// 데모 샘플: 레시피 5종으로 만든 어레이 두 개를 "이미 측정했다"고 가정한다.
// 레시피별 소자 수는 실제 제작처럼 고르지 않고, 불량 소자 하나씩은 측정에서 뺐다.
// demoTauS·demoCv는 모의 장비가 소자를 흉내 내는 데만 쓴다 (화면의 τ는 모두 측정·적합 결과).
export function sampleExperiment(): Experiment {
  const now = Date.now();
  const demoMs = [7.65, 13.6, 24.2, 43.0, 76.5];
  const notes = ['', '', '', '', ''];
  const recipes: Recipe[] = demoMs.map((ms, i) => ({ id: `R${i + 1}`, name: `레시피 ${i + 1}`, processNote: notes[i], demoTauS: ms / 1000, demoCv: 0.1 }));
  const mk = (id: string, name: string, plans: SubstratePlan[], memo: string, excluded: Record<string, string>): ArrayDef => {
    const { substrates, devices } = buildArray(id, plans);
    return { id, name, batch: id === 'A' ? '배치 1' : '배치 2', fabDate: '', memo, substrates, devices: devices.map(d => excluded[d.id] ? { ...d, included: false, memo: excluded[d.id] } : d) };
  };
  return {
    id: uid('exp'), name: '샘플: 어레이 A·B 측정 결과', createdAt: now, updatedAt: now, seed: 42,
    description: '샘플: 레시피마다 기판을 따로 만들어, 기판 3장(어레이 A)과 기판 5장(어레이 B)의 소자를 측정했다고 가정한 데이터다. 기판별 소자 수는 서로 다르고, 불량 소자 하나씩은 측정에서 뺐다. 화면의 τ는 모두 측정 파형에서 적합한 값이다.',
    recipes,
    arrays: [
      mk('A', '어레이 A', [{ recipeId: 'R1', n: 11 }, { recipeId: 'R3', n: 10 }, { recipeId: 'R5', n: 9 }], '기판 3장 (레시피 3종)', { 'A3-04': '게이트 누설로 측정 제외' }),
      mk('B', '어레이 B', [{ recipeId: 'R1', n: 6 }, { recipeId: 'R2', n: 7 }, { recipeId: 'R3', n: 5 }, { recipeId: 'R4', n: 6 }, { recipeId: 'R5', n: 6 }], '기판 5장 (레시피 5종)', { 'B2-03': '접촉 불량으로 측정 제외' }),
    ],
  };
}

// 모의 장비: 레시피마다 τ가 뚜렷이 다르게 (8 ms에서 시작해 2.5배씩)
export const DEMO_TAU0_S = 0.008, DEMO_STEP = 2.5;
export const nextDemoTauS = (recipes: Recipe[]) => recipes.length ? +(Math.max(...recipes.map(r => r.demoTauS)) * DEMO_STEP).toPrecision(3) : DEMO_TAU0_S;
// 레시피마다 τ를 고르게 벌린다: 8 ms에서 2.5배씩, 단 가장 느린 레시피가 80 ms를 넘지 않게 (기본 완화 기록 600 ms 안에서 잴 수 있게)
export const spreadDemoTaus = (recipes: Recipe[]): Recipe[] => {
  const step = recipes.length > 1 ? Math.min(DEMO_STEP, 10 ** (1 / (recipes.length - 1))) : DEMO_STEP;
  return recipes.map((r, i) => ({ ...r, demoTauS: +(DEMO_TAU0_S * step ** i).toPrecision(3) }));
};

export function blankExperiment(): Experiment {
  const now = Date.now();
  return { id: uid('exp'), name: '새 실험', description: '', createdAt: now, updatedAt: now, seed: 1,
    recipes: [{ id: 'R1', name: '레시피 1', processNote: '', demoTauS: DEMO_TAU0_S, demoCv: 0.1 }], arrays: [] };
}

// ── 입력 검증 ──
export type Issues = string[];
const isInt = (x: number) => Number.isInteger(x);

export function validateExperiment(e: Experiment): Issues {
  const out: Issues = [];
  if (!e.name.trim()) out.push('실험 이름을 입력한다.');
  if (!isInt(e.seed) || e.seed < 0) out.push('기본 난수 시드는 0 이상의 정수여야 한다.');
  const ids = new Set<string>();
  for (const r of e.recipes) {
    if (!r.id.trim()) out.push('레시피 ID가 비어 있다.');
    if (ids.has(r.id)) out.push(`레시피 ID ${r.id}가 중복된다.`); ids.add(r.id);
    if (!r.name.trim()) out.push(`${r.id}: 레시피 이름을 입력한다.`);
    if (!(r.demoTauS > 0) || !isFinite(r.demoTauS)) out.push(`${r.id}: (모의 장비 설정) τ는 0보다 커야 한다.`);
    if (!(r.demoCv >= 0) || r.demoCv > 2) out.push(`${r.id}: (모의 장비 설정) 소자 간 편차는 0–200% 범위여야 한다.`);
  }
  const aids = new Set<string>();
  for (const a of e.arrays) {
    if (aids.has(a.id)) out.push(`어레이 ID ${a.id}가 중복된다.`); aids.add(a.id);
    out.push(...validateArray(a, e.recipes).map(m => `${a.name}: ${m}`));
  }
  return out;
}

export function validateArray(a: ArrayDef, recipes: Recipe[]): Issues {
  const out: Issues = [];
  if (!a.id.trim() || !/^[A-Za-z0-9_-]+$/.test(a.id)) out.push('어레이 ID는 영문·숫자·-·_로 입력한다.');
  if (!a.name.trim()) out.push('어레이 이름을 입력한다.');
  if (!a.substrates.length) out.push('기판이 없다. 기판을 하나 이상 추가한다.');
  for (const s of a.substrates) {
    if (!recipes.some(r => r.id === s.recipeId)) out.push(`기판 ${s.id}: 레시피를 고른다.`);
    if (!a.devices.some(d => d.substrateId === s.id)) out.push(`기판 ${s.id}: 소자 수는 1개 이상이어야 한다.`);
  }
  const rids = new Set(recipes.map(r => r.id));
  const dids = new Set<string>();
  for (const d of a.devices) {
    if (!d.id.trim()) out.push('비어 있는 device ID가 있다.');
    if (dids.has(d.id)) out.push(`device ID ${d.id}가 중복된다.`); dids.add(d.id);
    if (!rids.has(d.recipeId)) out.push(`${d.id}: 없는 레시피 ${d.recipeId}가 배정됐다.`);
    const sub = a.substrates.find(s => s.id === d.substrateId);
    if (!sub) out.push(`${d.id}: 없는 기판 ${d.substrateId}에 속해 있다.`); else if (sub.recipeId !== d.recipeId) out.push(`${d.id}: 기판 ${sub.id}의 레시피와 다르다.`);
  }
  return out;
}

// knownTau: 이 실험에서 이미 측정한 τ 범위 (있으면 측정 조건 경고에 쓴다). 측정 전에는 τ를 모르므로 경고하지 않는다.
export function validateSettings(s: MeasureSettings, e: Experiment, knownTau?: { minS: number; maxS: number } | null): { errors: Issues; warnings: Issues } {
  const errors: Issues = [], warnings: Issues = [];
  const p = s.pulse;
  if (!s.arrayIds.length) errors.push('측정할 어레이를 하나 이상 고른다.');
  if (!isInt(s.repeats) || s.repeats < 1 || s.repeats > 20) errors.push('반복 횟수는 1–20회 정수여야 한다.');
  if (!(p.dtS > 0)) errors.push('기록 간격은 0보다 커야 한다.');
  if (!(p.widthS > 0)) errors.push('펄스 길이는 0보다 커야 한다.');
  const amp = p.ampV ?? 0.2;
  if (!(amp > 0)) errors.push('펄스 크기는 0보다 커야 한다.');
  else if (amp >= 0.6) errors.push('펄스 크기가 핀치오프 전압(0.6 V) 이상이면 소자가 꺼져 τ를 잴 수 없다.');
  else if (amp > 0.3) warnings.push(`펄스 크기 ${amp} V는 성능 계산의 입력 범위(0–0.2 V)보다 크다. 출력이 비선형이 돼 겉보기 τ가 실제보다 크게 나온다.`);
  else if (amp < 0.05) warnings.push(`펄스 크기 ${amp} V는 작아서 신호가 약하다. 노이즈 때문에 τ가 흔들리거나 적합이 실패할 수 있다.`);
  const vd = p.vdV ?? -0.5;
  if (!(vd < 0)) errors.push('드레인 전압은 0보다 작아야 한다 (이 모델은 음의 드레인 전압에서 동작하는 공핍형 OECT다).');
  else if (vd < -1.2) errors.push('드레인 전압이 −1.2 V보다 크면(절댓값) 이 모델의 범위를 벗어난다.');
  else if (Math.abs(vd - -0.5) > 1e-9) warnings.push(`드레인 전압 ${vd} V는 성능 계산(레저버 동작) 조건 −0.5 V와 다르다. τ는 실제로 레저버를 돌릴 조건에서 재야 판단에 쓸 수 있다.`);
  if (!(p.relaxS > 0)) errors.push('완화 기록 시간은 0보다 커야 한다.');
  if (!(p.preS >= 0)) errors.push('시작 지연(펄스 전)은 0 이상이어야 한다.');
  if (p.dtS > 0 && (p.preS + p.widthS + p.relaxS) / p.dtS > 200000) errors.push('파형 하나가 20만 점을 넘는다. 기록 간격을 늘리거나 측정 시간을 줄인다.');
  if (!(s.noisePct >= 0) || s.noisePct > 100) errors.push('측정 노이즈는 0–100% 범위여야 한다.');
  if (!isInt(s.seed) || s.seed < 0) errors.push('측정 난수 시드는 0 이상의 정수여야 한다.');
  if (!(s.failRatePct >= 0) || s.failRatePct > 100) errors.push('데모 실패율은 0–100% 범위여야 한다.');
  const arrays = e.arrays.filter(a => s.arrayIds.includes(a.id));
  if (arrays.length && arrays.every(a => !a.devices.some(d => d.included))) errors.push('측정에 포함된 소자가 없다.');
  if (knownTau) {
    if (p.relaxS < 5 * knownTau.maxS) warnings.push(`이전 측정에서 가장 느린 τ가 ${(knownTau.maxS * 1e3).toFixed(1)} ms였다. 완화 기록 시간(${(p.relaxS * 1e3).toFixed(0)} ms)이 그 5배보다 짧아 일부 소자는 적합 경고나 실패가 날 수 있다.`);
    if (p.dtS > knownTau.minS / 3) warnings.push(`이전 측정에서 가장 빠른 τ가 ${(knownTau.minS * 1e3).toFixed(1)} ms였다. 기록 간격이 그 1/3보다 커서 적합에 실패할 수 있다.`);
  }
  return { errors, warnings };
}
