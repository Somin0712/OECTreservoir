// τ 측정 조건 그림: 게이트에 주는 사각 펄스(시작 지연 → 펄스 → 완화 기록)와 일정한 드레인 전압.
// 입력한 값이 그림에 바로 반영돼서, 장비에 어떤 신호가 걸리는지 한눈에 보인다.
import type { PulseSettings } from '../../domain/types';

const msTxt = (s: number) => `${+(s * 1e3).toPrecision(4)} ms`;

export function PulseDiagram({ p }: { p: PulseSettings }) {
  const W = 300, x0 = 30, x1 = W - 6;
  const pre = Math.max(0, p.preS), wid = Math.max(0, p.widthS), rel = Math.max(0, p.relaxS), tot = pre + wid + rel || 1;
  // 구간이 너무 짧아도 글자가 들어가게 최소 폭을 준다
  const raw = [pre, wid, rel].map(v => v / tot), minF = 0.27;
  const adj = raw.map(f => Math.max(minF, f)), sum = adj.reduce((a, b) => a + b, 0), f = adj.map(v => v / sum);
  const xs = [x0, x0 + (x1 - x0) * f[0], x0 + (x1 - x0) * (f[0] + f[1]), x1];
  const yHi = 24, yLo = 54, yD = 104, amp = p.ampV ?? 0.2, vd = p.vdV ?? -0.5;
  const seg = (i: number, label: string, val: string) => (
    <g key={i}>
      <line x1={xs[i] + 1} x2={xs[i + 1] - 1} y1={64} y2={64} stroke="#94a3b8" strokeWidth={1} markerStart="url(#pd-a)" markerEnd="url(#pd-a)" />
      <text x={(xs[i] + xs[i + 1]) / 2} y={77} fontSize="11" textAnchor="middle" fill="#475569">{label}</text>
      <text x={(xs[i] + xs[i + 1]) / 2} y={90} fontSize="11.5" textAnchor="middle" fill="#0f172a" fontWeight={700}>{val}</text>
    </g>);
  return (
    <figure className="rounded-md border border-ink-200 bg-white p-2" data-testid="pulse-diagram">
      <svg viewBox={`0 0 ${W} 124`} className="h-auto w-full" role="img" aria-label="측정 신호: 게이트 사각 펄스와 일정한 드레인 전압">
        <defs><marker id="pd-a" viewBox="0 0 6 6" refX="3" refY="3" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L6 3L0 6z" fill="#94a3b8" /></marker></defs>
        <text x={2} y={yHi + 4} fontSize="11" fill="#15803d" fontWeight={700}>V_G</text>
        <polyline points={`${x0},${yLo} ${xs[1]},${yLo} ${xs[1]},${yHi} ${xs[2]},${yHi} ${xs[2]},${yLo} ${x1},${yLo}`} fill="none" stroke="#16a34a" strokeWidth={2} />
        <rect x={xs[1]} y={yHi} width={xs[2] - xs[1]} height={yLo - yHi} fill="rgba(22,163,74,0.08)" />
        <text x={(xs[1] + xs[2]) / 2} y={yHi - 5} fontSize="12" textAnchor="middle" fill="#15803d" fontWeight={700}>{amp} V</text>
        <text x={x0 + 2} y={yLo - 3} fontSize="10" fill="#64748b">0 V</text>
        <rect x={xs[2]} y={yHi - 2} width={x1 - xs[2]} height={yLo - yHi + 4} fill="rgba(37,99,235,0.06)" />
        <text x={(xs[2] + x1) / 2} y={yHi + 12} fontSize="10.5" textAnchor="middle" fill="#1d4ed8">τ 적합 구간</text>
        {seg(0, '시작 지연', msTxt(pre))}{seg(1, '펄스 길이', msTxt(wid))}{seg(2, '완화 기록', msTxt(rel))}
        <text x={2} y={yD + 4} fontSize="11" fill="#b45309" fontWeight={700}>V_D</text>
        <line x1={x0} x2={x1} y1={yD} y2={yD} stroke="#d97706" strokeWidth={2} />
        <text x={(x0 + x1) / 2} y={yD + 15} fontSize="11.5" textAnchor="middle" fill="#b45309" fontWeight={600}>{vd} V · 측정 내내 일정</text>
      </svg>
    </figure>);
}
