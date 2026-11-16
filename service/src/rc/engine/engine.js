// OECT Array Lab: oect-sim의 엔진을 그대로 가져왔다. 바꾼 점은 export 추가와 matchedIdeal의 N 일반화뿐이다.
// OECT 리저버 시뮬레이션 엔진 (브라우저용). backend/oect_engine.py를 한 줄씩 옮겼다.
// 소자 모델: 공핍형 (Landry et al. 2024의 식·파라미터, V_p = +0.6 V, 겹치지 않는 영역 판정).
// 난수는 numpy와 같은 PCG64·SeedSequence·지구라트를 써서, 같은 조건·같은 시드면 노트북과 같은 숫자가 나온다.
import { BIN, NARMA_U, NARMA_Y, ALPHAS, T975 } from './constants.js';
import { Generator } from './rng.js';

export const N = 30;
export const MAX_DELAY = 20;
export const TAU0 = 2.7e4 * 8.98e-7;
const INTERNAL_DT = 2e-4, STEPS = 25, N_LAYOUT = 10;
const VBIAS = -0.5, W_CH = 101e-6, L_CH = 200e-6;
export const KP0 = 0.582e-3, VP0 = 0.6;
const EQ_MARGIN = 0.02, WASH = 100, MAXD = 20;
const KPVP_VARIANTS = ['tau', 'kp5', 'kp10', 'kp20', 'vp5', 'vp10', 'vp20', 'both5', 'both10', 'both20'];
const BETA_OF = { 'beta-1': -1.0, 'beta-0.5': -0.5, 'beta+0.5': 0.5, 'beta+1': 1.0 };
export const ALL_VARIANTS = [...KPVP_VARIANTS, ...Object.keys(BETA_OF)];
export const LAYOUTS = ['log', 'unequal', 'random'];

// ── 수치 도구 (numpy와 같은 덧셈 순서) ──
function psum(a, off = 0, n = a.length - off) {           // numpy 1차원 pairwise 합
  if (n < 8) { let r = 0; for (let i = 0; i < n; i++) r += a[off + i]; return r; }
  if (n <= 128) {
    const r = [a[off], a[off + 1], a[off + 2], a[off + 3], a[off + 4], a[off + 5], a[off + 6], a[off + 7]];
    let i = 8;
    for (; i < n - (n % 8); i += 8) for (let j = 0; j < 8; j++) r[j] += a[off + i + j];
    let res = ((r[0] + r[1]) + (r[2] + r[3])) + ((r[4] + r[5]) + (r[6] + r[7]));
    for (; i < n; i++) res += a[off + i];
    return res;
  }
  let n2 = Math.floor(n / 2); n2 -= n2 % 8;
  return psum(a, off, n2) + psum(a, off + n2, n - n2);
}
const mean1 = a => psum(a) / a.length;
function std1(a, ddof = 0) {
  const m = mean1(a); const d = new Float64Array(a.length);
  for (let i = 0; i < a.length; i++) { const t = a[i] - m; d[i] = t * t; }
  return Math.sqrt(psum(d) / (a.length - ddof));
}
function linspace(lo, hi, n) {
  const y = new Float64Array(n); const step = (hi - lo) / (n - 1);
  for (let i = 0; i < n; i++) y[i] = i * step + lo;
  if (n > 1) y[n - 1] = hi;
  return y;
}

// ════════ 1단계. 소자 집단 설계 ════════
const UNEQUAL_PATTERNS = [['geom', .5], ['geom', .6], ['geom', .7], ['geom', .8], ['geom', 1.25],
  ['geom', 1.5], ['geom', 1.75], ['geom', 2.0], ['alt', [1, 3]], ['alt', [3, 1]]];

function makeCenters(span, G, layout = 'log', layoutId = 0) {
  const lo = Math.log(TAU0 / Math.sqrt(span)), hi = Math.log(TAU0 * Math.sqrt(span));
  if (G === 1) return Float64Array.of(TAU0);
  if (layout === 'log' || G <= 2 || G === N) return linspace(lo, hi, G).map(Math.exp);
  if (layout === 'unequal') {
    const [kind, par] = UNEQUAL_PATTERNS[layoutId % UNEQUAL_PATTERNS.length];
    const w = new Float64Array(G - 1);
    for (let k = 0; k < G - 1; k++) w[k] = kind === 'geom' ? Math.pow(par, k) : par[k % 2];
    const tot = psum(w); const x = new Float64Array(G); let c = 0;
    for (let k = 0; k < G - 1; k++) { c += w[k]; x[k + 1] = c; }
    return x.map(v => Math.exp(lo + (hi - lo) * (v / tot)));
  }
  if (layout === 'random') {
    const rng = new Generator([5000, span, G, layoutId, 77]);
    const dmin = 0.25 * (hi - lo) / (G - 1);
    for (let it = 0; it < 10000; it++) {
      const x = Float64Array.from([lo, hi, ...rng.uniform(lo, hi, G - 2)]).sort();
      let mn = Infinity; for (let i = 1; i < G; i++) mn = Math.min(mn, x[i] - x[i - 1]);
      if (mn >= dmin) return x.map(Math.exp);
    }
  }
  throw new Error('알 수 없는 배치: ' + layout);
}

function designTau(span, G, layout, layoutId) {
  const centers = makeCenters(span, G, layout, layoutId);
  const labels = new Int32Array(N); let p = 0;
  for (let g = 0; g < G; g++) { const c = Math.floor(N / G) + (g < N % G ? 1 : 0); for (let k = 0; k < c; k++) labels[p++] = g; }
  return { tauDesign: Float64Array.from(labels, l => centers[l]), labels, centers };
}

// ════════ 2단계. 자연 편차 추가 ════════
export const cvToSigma = cv => Math.sqrt(Math.log1p(cv * cv));

function applyD2d(tauDesign, cv, rng) {
  if (cv === 0) return Float64Array.from(tauDesign);
  const s = cvToSigma(cv); const m = rng.lognormal(-0.5 * s * s, s, tauDesign.length);
  return tauDesign.map((t, i) => t * m[i]);
}

function deviceParams(variant, rng) {
  let kp = new Float64Array(N).fill(KP0), vp = new Float64Array(N).fill(VP0);
  if (variant === 'tau' || variant in BETA_OF) return { kp, vp };
  const level = parseInt(variant.replace(/\D/g, ''), 10) / 100;
  if (variant.startsWith('kp') || variant.startsWith('both')) {
    const s = cvToSigma(level); const m = rng.lognormal(-0.5 * s * s, s, N); kp = m.map(v => KP0 * v);
  }
  if (variant.startsWith('vp') || variant.startsWith('both')) {
    const z = rng.normal(0, level * Math.abs(VP0), N); vp = z.map(v => VP0 + v);
  }
  return { kp, vp };
}

const coupledKp = (variant, tau, kp) => (variant in BETA_OF) ? Float64Array.from(tau, t => KP0 * Math.pow(t / TAU0, BETA_OF[variant])) : kp;

// ════════ 3단계. 신호 입력, 반응 계산 (공핍형) ════════
// 출력: T×n 행렬 (행 우선). count가 있으면 [포화, 차단, 선형] 횟수를 센다.
function simulate(symbols, tau, kp, vp, gateScale, steps, count = null) {
  const n = tau.length, T = symbols.length;
  const v1 = new Float64Array(n), vd = new Float64Array(n), out = new Float64Array(T * n);
  const R = 500., Rg = 2.7e4, a = R / (2 * Rg);
  for (let t = 0; t < T; t++) {
    const vg = gateScale * symbols[t];
    for (let s = 0; s < steps; s++) {
      for (let i = 0; i < n; i++) {
        const b = kp[i] * W_CH * R / L_CH, Vp = vp[i];
        v1[i] += INTERNAL_DT * (vg - v1[i]) / tau[i];
        const base = VBIAS + a * (vg - v1[i]);
        const x = v1[i] - Vp;
        if (x >= 0) { vd[i] = base; if (count) count[1]++; }                       // 차단
        else {
          const sat = base + (b / 2) * x * x;
          if (sat <= x) { vd[i] = sat; if (count) count[0]++; }                    // 포화
          else {                                                                    // 선형
            const u = b * x - 1; let delta = 2 * b * base + u * u; if (delta < 0) delta = 0;
            vd[i] = -1 / b + x + Math.sqrt(delta) / b; if (count) count[2]++;
          }
        }
      }
    }
    for (let i = 0; i < n; i++) out[t * n + i] = vd[i];
  }
  return out;
}
export const runOect = (sym, tau, kp, vp, g) => simulate(sym, tau, kp ?? new Float64Array(tau.length).fill(KP0), vp ?? new Float64Array(tau.length).fill(VP0), g, STEPS);
const restOutput = (kp, vp) => simulate(Float64Array.of(0), Float64Array.of(1e-9), Float64Array.of(kp), Float64Array.of(vp), 0, 1)[0];

// ════════ 4단계. 측정 노이즈 추가 ════════
const tail = (a, k) => a.subarray(k);
export const REF_SD_BIN = std1(tail(runOect(BIN, Float64Array.of(TAU0), null, null, 0.2), 100));
export const REF_SD_NARMA = std1(tail(runOect(NARMA_U, Float64Array.of(TAU0), null, null, 0.4), 200));

const noiseCache = new Map();          // 실제·비교 집단은 같은 노이즈 키를 쓰므로 한 번만 뽑는다
function noiseDraw(key, size) {
  const k = key.join(',') + '|' + size;
  if (!noiseCache.has(k)) { if (noiseCache.size > 64) noiseCache.clear(); noiseCache.set(k, new Generator(key).normal(0, 1, size)); }
  return noiseCache.get(k);
}
export function addNoise(clean, level, refSd, key) {
  if (level === 0) return clean;
  const z = noiseDraw(key, clean.length); const o = new Float64Array(clean.length);
  for (let i = 0; i < clean.length; i++) o[i] = clean[i] + z[i] * level * refSd;
  return o;
}

// ════════ 5단계. 성능 채점 (ridge 회귀) ════════
// 행렬은 {r: 행 수, c: 열 수, d: Float64Array(행 우선)}
const rows = (M, a, b) => ({ r: b - a, c: M.c, d: M.d.subarray(a * M.c, b * M.c) });

function solve(A, B, n, k) {      // 부분 피벗 가우스 소거 (A: n×n, B: n×k, 둘 다 복사본을 바꿈)
  for (let col = 0; col < n; col++) {
    let p = col, mx = Math.abs(A[col * n + col]);
    for (let r = col + 1; r < n; r++) { const v = Math.abs(A[r * n + col]); if (v > mx) { mx = v; p = r; } }
    if (p !== col) {
      for (let j = 0; j < n; j++) { const t = A[col * n + j]; A[col * n + j] = A[p * n + j]; A[p * n + j] = t; }
      for (let j = 0; j < k; j++) { const t = B[col * k + j]; B[col * k + j] = B[p * k + j]; B[p * k + j] = t; }
    }
    const piv = A[col * n + col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r * n + col] / piv; if (f === 0) continue;
      for (let j = col; j < n; j++) A[r * n + j] -= f * A[col * n + j];
      for (let j = 0; j < k; j++) B[r * k + j] -= f * B[col * k + j];
    }
  }
  for (let col = n - 1; col >= 0; col--) {
    for (let j = 0; j < k; j++) {
      let s = B[col * k + j];
      for (let c = col + 1; c < n; c++) s -= A[col * n + c] * B[c * k + j];
      B[col * k + j] = s / A[col * n + col];
    }
  }
  return B;
}

function ridgeFitPredict(Xtr, Ytr, Xev, alpha) {
  const n = Xtr.r, d = Xtr.c, k = Ytr.c, D = d + 1;
  const m = new Float64Array(d), s = new Float64Array(d);
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) m[j] += Xtr.d[i * d + j];
  for (let j = 0; j < d; j++) m[j] /= n;
  for (let i = 0; i < n; i++) for (let j = 0; j < d; j++) { const t = Xtr.d[i * d + j] - m[j]; s[j] += t * t; }
  for (let j = 0; j < d; j++) { s[j] = Math.sqrt(s[j] / n); if (s[j] < 1e-12) s[j] = 1; }
  const M = new Float64Array(D * D), Bv = new Float64Array(D * k), z = new Float64Array(D);
  for (let i = 0; i < n; i++) {
    z[0] = 1; for (let j = 0; j < d; j++) z[j + 1] = (Xtr.d[i * d + j] - m[j]) / s[j];
    for (let p = 0; p < D; p++) {
      const zp = z[p]; for (let q = p; q < D; q++) M[p * D + q] += zp * z[q];
      for (let q = 0; q < k; q++) Bv[p * k + q] += zp * Ytr.d[i * k + q];
    }
  }
  for (let p = 0; p < D; p++) for (let q = 0; q < p; q++) M[p * D + q] = M[q * D + p];
  for (let j = 1; j < D; j++) M[j * D + j] += alpha;
  const beta = solve(M, Bv, D, k);
  const out = new Float64Array(Xev.r * k);
  for (let i = 0; i < Xev.r; i++) {
    z[0] = 1; for (let j = 0; j < d; j++) z[j + 1] = (Xev.d[i * d + j] - m[j]) / s[j];
    for (let q = 0; q < k; q++) { let v = 0; for (let p = 0; p < D; p++) v += z[p] * beta[p * k + q]; out[i * k + q] = v; }
  }
  return { r: Xev.r, c: k, d: out };
}

const col = (M, j) => Float64Array.from({ length: M.r }, (_, i) => M.d[i * M.c + j]);
function r2(y, p) {
  const e = new Float64Array(y.length), v = new Float64Array(y.length), m = mean1(y);
  for (let i = 0; i < y.length; i++) { e[i] = (y[i] - p[i]) ** 2; v[i] = (y[i] - m) ** 2; }
  return 1 - psum(e) / psum(v);
}
const split3 = n => { const a1 = Math.floor(0.5 * n); return [a1, a1 + Math.floor(0.2 * n)]; };

function capacity(X, Y) {
  const [a1, a2] = split3(X.r);
  const val = ALPHAS.map(a => {
    const p = ridgeFitPredict(rows(X, 0, a1), rows(Y, 0, a1), rows(X, a1, a2), a);
    const yv = rows(Y, a1, a2);
    return mean1(Float64Array.from({ length: Y.c }, (_, j) => r2(col(yv, j), col(p, j))));
  });
  let k = 0; for (let i = 1; i < val.length; i++) if (val[i] > val[k]) k = i;
  const best = ALPHAS[k];
  const p = ridgeFitPredict(rows(X, 0, a2), rows(Y, 0, a2), rows(X, a2, X.r), best);
  const yt = rows(Y, a2, Y.r);
  const per = Array.from({ length: Y.c }, (_, j) => Math.max(0, r2(col(yt, j), col(p, j))));
  return { sum: per.reduce((s, v) => s + v, 0), alpha: best, boundary: (k === 0 || k === ALPHAS.length - 1) ? 1 : 0, per };
}

export function scoreMc(states, n) {
  const T = states.length / n, i0 = WASH + MAXD, R = T - i0;
  const X = { r: R, c: n, d: states.subarray(i0 * n) };
  const Y = { r: R, c: MAXD, d: new Float64Array(R * MAXD) };
  for (let i = 0; i < R; i++) for (let d = 1; d <= MAXD; d++) Y.d[i * MAXD + d - 1] = BIN[i0 + i - d];
  return capacity(X, Y);
}

export function scoreNarma(states, n) {
  const T = states.length / n, R = T - 200;
  const X = { r: R, c: n, d: states.subarray(200 * n) };
  const Y = { r: R, c: 1, d: NARMA_Y.subarray(200, T) };
  const [a1, a2] = split3(R);
  const rmse = (y, p) => { const e = new Float64Array(y.length); for (let i = 0; i < y.length; i++) e[i] = (y[i] - p[i]) ** 2; return Math.sqrt(mean1(e)); };
  const val = ALPHAS.map(a => rmse(Y.d.subarray(a1, a2), ridgeFitPredict(rows(X, 0, a1), rows(Y, 0, a1), rows(X, a1, a2), a).d));
  let k = 0; for (let i = 1; i < val.length; i++) if (val[i] < val[k]) k = i;
  const p = ridgeFitPredict(rows(X, 0, a2), rows(Y, 0, a2), rows(X, a2, R), ALPHAS[k]).d;
  const yt = Y.d.subarray(a2, R);
  return { nrmse: rmse(yt, p) / std1(yt), pred: p, truth: yt };
}

const NL2_Y = (() => {
  const T = NARMA_U.length, Z = NARMA_U.map(u => 4 * u - 1), roll = (d, t) => Z[((t - d) % T + T) % T];
  const Y = new Float64Array(T * 6);
  for (let t = 0; t < T; t++) {
    [1, 2, 3].forEach((d, j) => { const v = roll(d, t); Y[t * 6 + j] = 1.5 * (v * v) - 0.5; });
    [[1, 2], [1, 3], [2, 3]].forEach(([i, j], q) => { Y[t * 6 + 3 + q] = roll(i, t) * roll(j, t); });
  }
  return Y;
})();
function scoreNl2(states, n) {
  const T = states.length / n, R = T - 200;
  return capacity({ r: R, c: n, d: states.subarray(200 * n) }, { r: R, c: 6, d: NL2_Y.subarray(200 * 6, T * 6) }).sum;
}

// ════════ 6단계. 공정한 비교 ════════
export function matchedIdeal(tau) {          // 같은 소자 수·같은 범위의 로그 등간격 집단 (OECT Array Lab: N을 tau.length로 일반화)
  let lo = Infinity, hi = -Infinity; for (const t of tau) { lo = Math.min(lo, t); hi = Math.max(hi, t); }
  return linspace(Math.log(lo), Math.log(hi), tau.length).map(Math.exp);
}
export function gapStats(tau) {
  const lt = Float64Array.from(tau, Math.log).sort();
  let gi = 0, gm = -Infinity;
  for (let i = 0; i < lt.length - 1; i++) { const g = lt[i + 1] - lt[i]; if (g > gm) { gm = g; gi = i; } }
  return { real_span: Math.exp(lt[lt.length - 1] - lt[0]), max_gap_ratio: Math.exp(gm), gap_lo: Math.exp(lt[gi]), gap_hi: Math.exp(lt[gi + 1]) };
}

// ════════ 조건 하나를 시드 하나로 계산 ════════
function population(span, G, layout, cv, variant, seed) {
  const lid = layout === 'log' ? 0 : seed % N_LAYOUT;
  const { tauDesign, labels, centers } = designTau(span, G, layout, lid);
  const key = [seed, span, G, LAYOUTS.indexOf(layout), Math.round(cv * 1e4), ALL_VARIANTS.indexOf(variant)];
  const tau = applyD2d(tauDesign, cv, new Generator([...key, 11]));
  const { kp, vp } = deviceParams(variant, new Generator([...key, 23]));
  return { tau, labels, centers, kp, vp, key, layout_id: lid };
}

export function runSeed(span, G, layout, cv, noise, variant, seed, { mcOnly = false, realOnly = false, keep = false } = {}) {
  const pop = population(span, G, layout, cv, variant, seed);
  const nk = [...pop.key, Math.round(noise * 1e4)];
  const groups = [['real', pop.tau]];
  if (!realOnly) groups.push(['ideal', matchedIdeal(pop.tau)]);
  const res = { pop, gap: gapStats(pop.tau) };
  for (const [kind, t] of groups) {
    const kpg = coupledKp(variant, t, pop.kp);
    const sb = runOect(BIN, t, kpg, pop.vp, 0.2);
    const nb = addNoise(sb, noise, REF_SD_BIN, [...nk, 1]);
    const m = scoreMc(nb, N);
    const g = { tau: t, kp: kpg, mc: m.sum, mc_per: m.per, alpha: m.alpha, boundary: m.boundary };
    if (!mcOnly) {
      const sn = runOect(NARMA_U, t, kpg, pop.vp, 0.4);
      const xn = addNoise(sn, noise, REF_SD_NARMA, [...nk, 2]);
      const r = scoreNarma(xn, N); g.narma = r.nrmse; g.narma_pred = r.pred; g.narma_true = r.truth;
      g.nl2 = scoreNl2(xn, N);
    }
    if (keep && kind === 'real') { res.sb = sb; res.nb = nb; }
    res[kind] = g;
  }
  return res;
}

// ── 요약 통계 ──
const meanArr = a => mean1(Float64Array.from(a));
function ci95(x) {
  if (x.length < 2) return null;
  const df = x.length - 1; return T975[df - 1] * std1(Float64Array.from(x), 1) / Math.sqrt(x.length);
}
function verdict(ratios, deltas) {
  const m = meanArr(ratios), c = ci95(ratios);
  if (c === null) return ['single', '반복 1회 (판정은 2회 이상)'];
  const lo = m - c, hi = m + c;
  if (hi < 1 - EQ_MARGIN) return ['ideal', '이상적이 우세'];
  if (lo >= 1 - EQ_MARGIN && hi <= 1 + EQ_MARGIN) return ['equal', '동등 (±2%)'];
  if (meanArr(deltas) - ci95(deltas) > 0) return ['real', '실제 집단이 우세'];
  return ['unsure', '불확실 / 작은 손해'];
}

// ════════ 1–6단계 요약 (화면용) ════════
export function runSummary(cfg, onProgress = () => {}) {
  const { span, G, layout, cv, noise, variant } = cfg;
  const seeds = Array.from({ length: cfg.seeds }, (_, i) => cfg.seed_offset + i);
  const per = seeds.map((s, i) => { onProgress(i / seeds.length); return runSeed(span, G, layout, cv, noise, variant, s, { keep: i === 0 }); });
  const p0 = per[0];
  const ratios = per.map(r => r.real.mc / r.ideal.mc), deltas = per.map(r => r.real.mc - r.ideal.mc);
  const [vkey, vtext] = verdict(ratios, deltas);
  const agg = k => ({ real: meanArr(per.map(r => r.real[k])), ideal: meanArr(per.map(r => r.ideal[k])),
    real_ci: ci95(per.map(r => r.real[k])), ideal_ci: ci95(per.map(r => r.ideal[k])) });
  const cnt = [0, 0, 0];
  simulate(BIN, p0.pop.tau, p0.real.kp, p0.pop.vp, 0.2, STEPS, cnt);
  // 그림 2 형식: 가장 빠른·가운데·가장 느린 소자의 0.2 ms 응답 (MC 입력, 1,500–1,700 ms)
  const tau0 = p0.pop.tau, order = Array.from(tau0.keys()).sort((a, b) => tau0[a] - tau0[b]);
  const pick = [order[0], order[N >> 1], order[N - 1]];
  const W0 = 300, W1 = 340;
  const kpP = Float64Array.from(pick, i => p0.real.kp[i]), vpP = Float64Array.from(pick, i => p0.pop.vp[i]);
  const fineSym = new Float64Array(W1 * STEPS); for (let t = 0; t < W1; t++) fineSym.fill(BIN[t], t * STEPS, (t + 1) * STEPS);
  const fine = simulate(fineSym, Float64Array.from(pick, i => tau0[i]), kpP, vpP, 0.2, 1);
  const traces = pick.map((i, k) => {
    const base = restOutput(kpP[k], vpP[k]);
    const line = []; for (let t = W0 * STEPS; t < W1 * STEPS; t++) line.push([(t + 1) * 0.2, (fine[t * 3 + k] - base) * 1e3]);
    const rec = [], noisy = [];
    for (let t = W0; t < W1; t++) { rec.push([(t + 1) * 5, (p0.sb[t * N + i] - base) * 1e3]); noisy.push([(t + 1) * 5, (p0.nb[t * N + i] - base) * 1e3]); }
    return { tau_ms: tau0[i] * 1e3, line, rec, noisy };
  });
  const vg = []; for (let t = W0; t < W1; t++) for (const d of [0, 5]) vg.push([t * 5 + d, 0.2 * BIN[t]]);
  const avgVec = key => Array.from({ length: MAXD }, (_, j) => meanArr(per.map(r => r[key].mc_per[j])));
  onProgress(1);
  return {
    config: cfg, seeds,
    mc: agg('mc'), narma: agg('narma'), nl2: agg('nl2'),
    ratio: meanArr(ratios), ratio_ci: ci95(ratios), ratios,
    verdict: { key: vkey, text: vtext },
    mc_per: { real: avgVec('real'), ideal: avgVec('ideal') },
    alpha_boundary: meanArr(per.map(r => r.real.boundary)),
    max_gap: meanArr(per.map(r => r.gap.max_gap_ratio)),
    real_span: meanArr(per.map(r => r.gap.real_span)),
    r: G > 1 ? cvToSigma(cv) / (Math.log(span) / (G - 1)) : null,
    regime: { saturation: cnt[0], cutoff: cnt[1], linear: cnt[2] },
    noise_sd_mv: noise * REF_SD_BIN * 1e3,
    vis: { tau: Array.from(tau0), centers: Array.from(p0.pop.centers), gap: p0.gap,
      ideal_tau: Array.from(p0.ideal.tau), ideal_gap: gapStats(p0.ideal.tau), layout_id: p0.pop.layout_id,
      traces, vg, narma_pred: Array.from(p0.real.narma_pred.subarray(0, 150)), narma_true: Array.from(p0.real.narma_true.subarray(0, 150)) },
  };
}

// ════════ 7단계: G95 ════════
export function g95Sweep(cfg, onProgress = () => {}) {
  const { span, layout, cv, noise, variant } = cfg;
  const seeds = Array.from({ length: cfg.seeds }, (_, i) => cfg.seed_offset + i);
  const total = seeds.length * 5; let done = 0;
  const tick = () => onProgress(++done / total);
  const ideal = seeds.map(s => { const v = runSeed(span, N, 'log', 0.0, noise, variant, s, { mcOnly: true, realOnly: true }).real.mc; tick(); return v; });
  const ref = meanArr(ideal);
  const rowsOut = [1, 3, 5, 10].map(G => {
    const rs = seeds.map(s => { const r = runSeed(span, G, layout, cv, noise, variant, s, { mcOnly: true, realOnly: G === 1 }); tick(); return r; });
    const mc = rs.map(r => r.real.mc);
    return { G, mc: meanArr(mc), mc_ci: ci95(mc),
      matched: G > 1 ? meanArr(rs.map(r => r.ideal.mc)) : null,
      ratio: G > 1 ? meanArr(rs.map(r => r.real.mc / r.ideal.mc)) : null };
  });
  const nominal = rowsOut.find(r => r.mc >= 0.95 * ref)?.G ?? null;
  const matched = rowsOut.find(r => r.G > 1 && r.ratio >= 0.95)?.G ?? null;
  return { config: cfg, ref, ref_ci: ci95(ideal), rows: rowsOut, nominal, matched };
}
