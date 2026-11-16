// 재현 가능한 난수. 난수열은 "키"(시드·어레이·소자·반복 번호·용도)에서만 정해지므로,
// 화면 갱신 횟수·재생 속도·일시정지·측정 순서와 상관없이 같은 키면 같은 값이 나온다.

// 문자열 → 128비트 상태 (cyrb128)
function cyrb128(str: string): [number, number, number, number] {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4; h2 ^= h1; h3 ^= h1; h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0];
}

export class Rng {
  private a: number; private b: number; private c: number; private d: number;
  private spare: number | null = null;
  constructor(key: (string | number)[]) {
    [this.a, this.b, this.c, this.d] = cyrb128(key.map(String).join('\u001f'));
    for (let i = 0; i < 12; i++) this.next();       // 초기 상태 섞기
  }
  // sfc32: [0, 1) 균등 난수
  next(): number {
    let t = (this.a + this.b) | 0;
    this.a = this.b ^ (this.b >>> 9);
    this.b = (this.c + (this.c << 3)) | 0;
    this.c = (this.c << 21) | (this.c >>> 11);
    this.d = (this.d + 1) | 0;
    t = (t + this.d) | 0;
    this.c = (this.c + t) | 0;
    return (t >>> 0) / 4294967296;
  }
  // 표준 정규분포 (Box–Muller, 두 번째 값은 다음 호출에 사용)
  normal(): number {
    if (this.spare !== null) { const s = this.spare; this.spare = null; return s; }
    let u = 0; while (u === 0) u = this.next();
    const v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }
}

// 평균 배율이 1인 로그정규 분포의 σ (변동계수 CV에서 변환): CV² = exp(σ²) − 1
export const cvToSigma = (cv: number): number => Math.sqrt(Math.log1p(cv * cv));

// 평균 1, 변동계수 cv인 로그정규 배율 하나
export function lognormalMultiplier(rng: Rng, cv: number): number {
  if (cv <= 0) return 1;
  const s = cvToSigma(cv);
  return Math.exp(-0.5 * s * s + s * rng.normal());
}
