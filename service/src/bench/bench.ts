// 벤치마크 측정: MC·NARMA10 입력 수열을 소자에 직접 넣고 출력을 기록해 성능을 잰다 (τ를 거치지 않는 실측 성능).
// 소자끼리 연결되지 않은 병렬 레저보어라, 같은 수열을 소자마다 차례로 넣고 기록을 합쳐 상태 행렬을 만든다.
// 모의 장비: 소자의 "실제" τ(모의 제작값)로 같은 모델을 돌린 응답에 출력 노이즈를 더한다. 실제 장비라면 여기가 계측 데이터다.
import { runOect, addNoise, scoreMc, scoreNarma, REF_SD_BIN, REF_SD_NARMA } from '../rc/engine/engine.js';
import { BIN, NARMA_U } from '../rc/engine/constants.js';

export const SYMBOL_S = 0.005;                                   // 입력 한 칸 5 ms
export const MC_STEPS = BIN.length, NARMA_STEPS = NARMA_U.length;
export const REST_STEPS = 200;                 // 두 시험 사이 쉬는 구간 (1초). 소자가 쉬는 상태로 돌아간 뒤 NARMA10 시험을 따로 시작한다
export const DEVICE_SECONDS = (MC_STEPS + REST_STEPS + NARMA_STEPS) * SYMBOL_S; // 소자 하나에 걸리는 시간

export interface BenchOutputs { n: number; bin: Float64Array; narma: Float64Array }   // T×n, 행 = 시간, 열 = 소자
export interface BenchScore { mc: number; narma: number }

// τ 집단의 출력 (노이즈 포함). key가 같으면 같은 노이즈.
export function outputs(tauS: number[], noisePct: number, key: number[]): BenchOutputs {
  const t = Float64Array.from(tauS), lvl = noisePct / 100;
  return { n: t.length, bin: addNoise(runOect(BIN, t, null, null, 0.2), lvl, REF_SD_BIN, [...key, 1]), narma: addNoise(runOect(NARMA_U, t, null, null, 0.4), lvl, REF_SD_NARMA, [...key, 2]) };
}
export const score = (o: BenchOutputs): BenchScore => ({ mc: scoreMc(o.bin, o.n).sum, narma: scoreNarma(o.narma, o.n).nrmse });

// 소자 k의 기록 (화면 표시용): ① MC 시험 → 쉬는 구간(NaN, 그래프에서 끊김) → ② NARMA10 시험.
// 두 시험은 각각 쉬는 상태에서 시작하고(runOect를 따로 돌림) 채점도 따로 한다. 이어 붙이는 건 표시뿐이다.
export function column(o: BenchOutputs, k: number): Float64Array {
  const T1 = o.bin.length / o.n, T2 = o.narma.length / o.n, y = new Float64Array(T1 + REST_STEPS + T2).fill(NaN);
  for (let t = 0; t < T1; t++) y[t] = o.bin[t * o.n + k];
  for (let t = 0; t < T2; t++) y[T1 + REST_STEPS + t] = o.narma[t * o.n + k];
  return y;
}

export interface BenchResult {
  expId: string; arrayId: string; runIndex: number; deviceIds: string[]; noisePct: number; at: number; mock: true;
  measured: BenchScore;            // 수열을 직접 넣어 잰 성능
  predicted: BenchScore;           // 측정한 τ로 계산한 성능 (같은 노이즈 키)
}
export function agreement(r: BenchResult): { mcRel: number; narmaRel: number; ok: boolean } {
  const mcRel = (r.measured.mc - r.predicted.mc) / r.predicted.mc, narmaRel = (r.measured.narma - r.predicted.narma) / r.predicted.narma;
  return { mcRel, narmaRel, ok: Math.abs(mcRel) <= 0.05 && Math.abs(narmaRel) <= 0.1 };
}
