// oect-sim 엔진(engine.js)의 타입 선언. 이 앱에서 쓰는 함수만 적었다.
export const N: number;
export const TAU0: number;
export const MAX_DELAY: number;
export const REF_SD_BIN: number;
export const REF_SD_NARMA: number;
export function runOect(sym: Float64Array, tau: Float64Array, kp: Float64Array | null, vp: Float64Array | null, gateScale: number): Float64Array;
export function addNoise(clean: Float64Array, level: number, refSd: number, key: number[]): Float64Array;
export function scoreMc(states: Float64Array, n: number): { sum: number; alpha: number; boundary: number; per: number[] };
export function scoreNarma(states: Float64Array, n: number): { nrmse: number; pred: Float64Array; truth: Float64Array };
export function matchedIdeal(tau: ArrayLike<number>): Float64Array;
export function gapStats(tau: ArrayLike<number>): { real_span: number; max_gap_ratio: number; gap_lo: number; gap_hi: number };
export const cvToSigma: (cv: number) => number;
export function runSeed(span: number, G: number, layout: string, cv: number, noise: number, variant: string, seed: number, opts?: object): { real: { mc: number }; ideal: { mc: number } };
