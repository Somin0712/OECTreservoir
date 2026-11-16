export class Generator {
  constructor(seed: number | number[]);
  normal(loc: number, scale: number, size: number): Float64Array;
  lognormal(mean: number, sigma: number, size: number): Float64Array;
  uniform(lo: number, hi: number, size: number): Float64Array;
}
