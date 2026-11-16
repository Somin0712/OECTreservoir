// numpy.random.default_rng(seed)와 같은 난수열을 만드는 JavaScript 구현.
// SeedSequence(엔트로피 섞기) → PCG64(128비트 LCG, XSL-RR 출력) → 지구라트 정규분포.
// numpy 소스(bit_generator.pyx, pcg64.h, distributions.c)의 계산 순서를 그대로 따른다.
import { KI, WI, FI } from './constants.js';

// ── SeedSequence ──
const INIT_A = 0x43b0d7e5, MULT_A = 0x931e8875, INIT_B = 0x8b51f9dd, MULT_B = 0x58f38ded;
const MIX_MULT_L = 0xca01f9dd, MIX_MULT_R = 0x4973f715;
const u32 = x => x >>> 0;
const mul32 = (a, b) => Math.imul(a, b) >>> 0;

function toUint32Words(seed) {
  // 정수 하나 또는 정수 목록 → uint32 단어 (낮은 비트부터)
  const items = Array.isArray(seed) ? seed : [seed];
  const out = [];
  for (const v of items) {
    let n = BigInt(v);
    if (n < 0n) throw new Error('음수 시드는 쓸 수 없다');
    if (n === 0n) { out.push(0); continue; }
    while (n > 0n) { out.push(Number(n & 0xffffffffn)); n >>= 32n; }
  }
  return out;
}

function seedPool(seed) {
  const ent = toUint32Words(seed);
  const pool = new Array(4);
  let hc = INIT_A;
  const hashmix = v => {
    v = u32(v ^ hc); hc = mul32(hc, MULT_A); v = mul32(v, hc); return u32(v ^ (v >>> 16));
  };
  const mix = (x, y) => { let r = u32(mul32(MIX_MULT_L, x) - mul32(MIX_MULT_R, y)); return u32(r ^ (r >>> 16)); };
  for (let i = 0; i < 4; i++) pool[i] = hashmix(i < ent.length ? ent[i] : 0);
  for (let s = 0; s < 4; s++) for (let d = 0; d < 4; d++) if (s !== d) pool[d] = mix(pool[d], hashmix(pool[s]));
  for (let s = 4; s < ent.length; s++) for (let d = 0; d < 4; d++) pool[d] = mix(pool[d], hashmix(ent[s]));
  return pool;
}

function generateState64(pool, nWords) {
  // generate_state(nWords, uint64): uint32 2·nWords개를 만든 뒤 (낮은, 높은) 쌍으로 묶는다
  let hc = INIT_B; const w = [];
  for (let i = 0; i < 2 * nWords; i++) {
    let v = pool[i % 4];
    v = u32(v ^ hc); hc = mul32(hc, MULT_B); v = mul32(v, hc); v = u32(v ^ (v >>> 16));
    w.push(v);
  }
  const out = [];
  for (let i = 0; i < nWords; i++) out.push((BigInt(w[2 * i + 1]) << 32n) | BigInt(w[2 * i]));
  return out;
}

// ── PCG64 ──
const M128 = (1n << 128n) - 1n, M64 = (1n << 64n) - 1n;
const MULT = (2549297995355413924n << 64n) | 4865540595714422341n;

export class Generator {
  constructor(seed) {
    const [s0, s1, i0, i1] = generateState64(seedPool(seed), 4);
    const initstate = (s0 << 64n) | s1, initseq = (i0 << 64n) | i1;
    this.inc = ((initseq << 1n) | 1n) & M128;
    this.state = 0n;
    this.state = (this.state * MULT + this.inc) & M128;
    this.state = (this.state + initstate) & M128;
    this.state = (this.state * MULT + this.inc) & M128;
    this.hi = 0; this.lo = 0;
  }
  // 64비트 출력 하나를 만들어 (높은 32비트, 낮은 32비트)로 둔다
  _next() {
    const s = this.state = (this.state * MULT + this.inc) & M128;
    const x = ((s >> 64n) ^ s) & M64;
    const rot = Number(s >> 122n);
    const r = rot === 0 ? x : ((x >> BigInt(rot)) | (x << BigInt(64 - rot))) & M64;
    this.hi = Number(r >> 32n); this.lo = Number(r & 0xffffffffn);
  }
  rawBig() { this._next(); return (BigInt(this.hi) << 32n) | BigInt(this.lo); }
  nextDouble() {
    this._next();
    return (this.hi * 2097152 + (this.lo >>> 11)) * 1.1102230246251565e-16;   // (r >> 11) · 2⁻⁵³
  }
  standardNormal() {
    for (;;) {
      this._next();
      const lo = this.lo, hi = this.hi;
      const idx = lo & 0xff;
      const sign = (lo >>> 8) & 1;
      const rabs = (hi & 0x1fffffff) * 8388608 + (lo >>> 9);              // (r >> 9) & (2⁵² − 1)
      let x = rabs * WI[idx];
      if (sign) x = -x;
      if (rabs < KI[idx]) return x;
      if (idx === 0) {
        const bit = (lo >>> 17) & 1;                                      // (rabs >> 8) & 1
        for (;;) {
          const xx = -0.27366123732975827203338247596 * Math.log1p(-this.nextDouble());
          const yy = -Math.log1p(-this.nextDouble());
          if (yy + yy > xx * xx) return bit ? -(3.6541528853610087963519472518 + xx) : 3.6541528853610087963519472518 + xx;
        }
      } else if ((FI[idx - 1] - FI[idx]) * this.nextDouble() + FI[idx] < Math.exp(-0.5 * x * x)) {
        return x;
      }
    }
  }
  normal(loc, scale, n) { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = loc + scale * this.standardNormal(); return o; }
  lognormal(mean, sigma, n) { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = Math.exp(mean + sigma * this.standardNormal()); return o; }
  uniform(lo, hi, n) { const o = new Float64Array(n); for (let i = 0; i < n; i++) o[i] = lo + (hi - lo) * this.nextDouble(); return o; }
}

export const defaultRng = seed => new Generator(seed);
