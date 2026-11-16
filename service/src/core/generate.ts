// 합성 데이터 생성 (데모 전용).
// 관측량은 "출력 감소량"(mV)이다: 게이트에 사각 펄스(크기 ampV)를 넣었을 때 출력 전압이 쉬는 상태에서 얼마나 내려갔는지.
// 소자 모델은 연구와 같은 공핍형 OECT 식이다 (Landry et al. 2024, V_p = +0.6 V, 겹치지 않는 영역 판정).
//   이온 이완: dV1/dt = (Vg − V1)/τ  → τ 자체는 펄스 크기와 무관하다.
//   출력: V1의 비선형 함수(포화·선형 영역) → 펄스가 크면 출력 파형이 지수에서 벗어나고, 지수로 맞춘 "겉보기 τ"가 커진다.
// 소자의 실제 τ는 제작 단계에서 한 번 정해지고(실험 시드), 반복 측정 동안 바뀌지 않는다.
// 반복마다 달라지는 것은 측정 노이즈뿐이다(측정 시드 + 반복 번호). 노이즈는 절대 크기(mV)라서 펄스가 작으면 신호 대 잡음비가 나빠진다.
import { Rng, lognormalMultiplier } from './rng';
import type { PulseSettings, Recipe } from '../domain/types';
const KP0 = 0.582e-3, VP0 = 0.6;   // 연구 엔진의 기준값 (Landry Table III, 공핍형 Vp)

export const DEFAULT_AMP_V = 0.2;        // 기본 펄스 크기. 연구의 MC 입력 크기(게이트 0–0.2 V)와 같다
export const ampOf = (p: PulseSettings) => p.ampV ?? DEFAULT_AMP_V;

export function trueTauS(experimentSeed: number, arrayId: string, deviceId: string, recipe: Recipe): number {
  const rng = new Rng(['fab', experimentSeed, arrayId, deviceId]);
  return recipe.demoTauS * lognormalMultiplier(rng, recipe.demoCv);
}

export function traceLength(p: PulseSettings): number {
  return Math.round((p.preS + p.widthS + p.relaxS) / p.dtS) + 1;
}
export const pulseOffS = (p: PulseSettings) => p.preS + p.widthS;

// 공핍형 OECT 한 개의 출력 (연구 엔진 simulate()와 같은 식). 드레인 전압 vd는 측정 조건에서 받는다(기본 −0.5 V). 게이트 입력 vg(t)에 대해 출력 전압 vd(t)를 dtS마다 낸다.
const VBIAS = -0.5 /* 기본 드레인 전압 */, W_CH = 101e-6, L_CH = 200e-6, R_OUT = 500, RG = 2.7e4, FEED = R_OUT / (2 * RG), MAX_INNER_DT = 2e-4;
function outputOf(v1: number, vg: number, kp: number, vp: number, vd = VBIAS) {
  const b = kp * W_CH * R_OUT / L_CH, base = vd + FEED * (vg - v1), x = v1 - vp;
  if (x >= 0) return base;                                  // 차단
  const sat = base + (b / 2) * x * x;
  if (sat <= x) return sat;                                 // 포화
  const u = b * x - 1; let delta = 2 * b * base + u * u; if (delta < 0) delta = 0;
  return -1 / b + x + Math.sqrt(delta) / b;                 // 선형
}
// 펄스 하나에 대한 출력 감소량 (mV, 노이즈 없음)
export function cleanResponse(tauS: number, p: PulseSettings, kp = KP0, vp = VP0): Float64Array {
  const n = traceLength(p), y = new Float64Array(n), amp = ampOf(p);
  const tOn = p.preS, tOff = pulseOffS(p), k = Math.max(1, Math.ceil(p.dtS / MAX_INNER_DT)), h = p.dtS / k;
  const vd = p.vdV ?? VBIAS, rest = outputOf(0, 0, kp, vp, vd);
  let v1 = 0;
  for (let i = 0; i < n; i++) {
    const t = i * p.dtS, vg = t >= tOn && t < tOff ? amp : 0;
    if (i > 0) for (let s = 0; s < k; s++) v1 += h * (vg - v1) / tauS;
    y[i] = (rest - outputOf(v1, vg, kp, vp, vd)) * 1e3;
  }
  return y;
}
// 노이즈 기준: 기본 펄스(0.2 V)에서 다 차오른 출력 감소량. 노이즈 %는 이 값에 대한 비율이다.
let refMv = 0;
export function refResponseMv() {
  if (!refMv) { const p: PulseSettings = { shape: 'square', preS: 0, widthS: 0.05, relaxS: 0, dtS: 1e-4, ampV: DEFAULT_AMP_V }; const y = cleanResponse(1e-4, p); refMv = Math.abs(y[y.length - 2]); }
  return refMv;
}

export interface GenKey { runSeed: number; arrayId: string; deviceId: string; repeatIndex: number }

export function measuredResponse(tauS: number, p: PulseSettings, noisePct: number, k: GenKey): Float32Array {
  const clean = cleanResponse(tauS, p);
  const rng = new Rng(['meas', k.runSeed, k.arrayId, k.deviceId, k.repeatIndex]);
  const sd = noisePct / 100 * refResponseMv();
  const y = new Float32Array(clean.length);
  for (let i = 0; i < clean.length; i++) y[i] = clean[i] + sd * rng.normal();
  return y;
}

// 데모용 측정 실패 (기본 확률 0). 재시도 번호가 키에 들어가므로 재시도하면 결과가 달라질 수 있다.
export function demoFailure(failRatePct: number, k: GenKey, attempt: number): boolean {
  if (failRatePct <= 0) return false;
  return new Rng(['fail', k.runSeed, k.arrayId, k.deviceId, k.repeatIndex, attempt]).next() < failRatePct / 100;
}
