import { useMemo } from 'react';
import { EChart, AXIS, FONT, type EOption } from './EChart';
import type { FitResult } from '../../domain/types';
import { fitCurve } from '../../core/fit';

// ── 측정 파형 + 적합 곡선 ──
export interface TraceSeries { label: string; color: string; y: Float32Array; dtS: number; fit?: FitResult | null; revealS?: number }

// ampV가 있으면 출력 감소량(mV) 파형이고, 게이트 펄스를 오른쪽 축(V)에 함께 그린다. 없으면 예전 기록(정규화 응답).
export function TraceChart({ traces, pulseOnS, pulseOffS, ampV, height = 250, testId, xMaxS }: { traces: TraceSeries[]; pulseOnS: number; pulseOffS: number; ampV?: number | null; height?: number; testId?: string; xMaxS?: number }) {
  const option = useMemo<EOption>(() => {
    const series: any[] = [];
    traces.forEach((tr, k) => {
      const n = tr.revealS == null ? tr.y.length : Math.min(tr.y.length, Math.floor(tr.revealS / tr.dtS) + 1);
      const step = Math.max(1, Math.ceil(tr.y.length / 900));
      const data: [number, number][] = [];
      for (let i = 0; i < n; i += step) data.push([+(i * tr.dtS * 1e3).toFixed(4), tr.y[i]]);
      series.push({ name: tr.label, type: 'line', data, showSymbol: false, sampling: 'lttb', lineStyle: { width: 1.2, color: tr.color, opacity: 0.85 }, itemStyle: { color: tr.color },
        markArea: k === 0 ? { silent: true, itemStyle: { color: 'rgba(31,106,74,0.06)' }, label: { show: ampV == null, position: 'insideTop', color: '#1f6a4a', fontSize: 11, formatter: '입력 펄스' },
          data: [[{ xAxis: pulseOnS * 1e3 }, { xAxis: pulseOffS * 1e3 }]] } : undefined });
      if (tr.fit?.valid && tr.revealS == null) {
        const f = tr.fit, fd: [number, number][] = [];
        const t1 = (tr.y.length - 1) * tr.dtS;
        for (let i = 0; i <= 160; i++) { const t = f.t0S + (t1 - f.t0S) * i / 160; fd.push([+(t * 1e3).toFixed(4), fitCurve(f, t)!]); }
        series.push({ name: '적합 곡선', type: 'line', data: fd, showSymbol: false, lineStyle: { width: 2, type: 'dashed', color: '#161b1c' }, itemStyle: { color: '#161b1c' }, z: 5 });
      }
    });
    const endMs = xMaxS != null ? xMaxS * 1e3 : Math.max(0, ...traces.map(t => (t.y.length - 1) * t.dtS * 1e3));
    // 출력 0 mV와 게이트 0 V가 같은 높이에 오도록 두 축을 같은 비율로 잡는다
    let ymax = 0; for (const t of traces) for (let i = 0; i < t.y.length; i += 4) if (t.y[i] > ymax) ymax = t.y[i];
    for (const se of series) for (const d of (se.data as [number, number][]) ?? []) if (Array.isArray(d) && typeof d[1] === 'number' && d[1] > ymax) ymax = d[1];   // 적합 곡선도 축 안에
    ymax = ymax > 0 ? ymax * 1.08 : 1; const LOW = 0.15;
    const gmax = ampV != null ? ampV / 0.8 : 1;
    if (ampV != null) series.unshift({ name: `게이트 펄스 ${ampV} V`, type: 'line', yAxisIndex: 1, z: 1, showSymbol: false, silent: true, step: 'end',
      lineStyle: { width: 1.5, color: '#2f9e6b', type: [4, 3] }, itemStyle: { color: '#2f9e6b' }, areaStyle: { color: 'rgba(47,158,107,0.08)' },
      data: [[0, 0], [pulseOnS * 1e3, ampV], [pulseOffS * 1e3, 0], [endMs, 0]] });
    return {
      textStyle: FONT, animation: false,
      grid: { left: 56, right: ampV != null ? 48 : 16, top: 30, bottom: 44 },
      legend: { top: 0, right: 0, textStyle: { fontSize: 11 }, itemWidth: 16, itemHeight: 8, data: [...new Set(series.map(x => x.name as string))] },
      tooltip: { trigger: 'axis', valueFormatter: (v: number) => (typeof v === 'number' ? v.toFixed(3) : v) },
      xAxis: { type: 'value', name: '시간 (ms)', nameLocation: 'middle', nameGap: 26, ...AXIS, min: 0, max: ampV != null ? +endMs.toFixed(1) : xMaxS != null ? xMaxS * 1e3 : undefined },
      yAxis: ampV != null ? [
        { type: 'value', name: '출력 감소 (mV)', nameLocation: 'middle', nameGap: 40, ...AXIS, min: -ymax * LOW, max: ymax, axisLabel: { ...AXIS.axisLabel, showMinLabel: false, showMaxLabel: false, formatter: (v: number) => +v.toPrecision(2) + '' } },
        { type: 'value', name: '게이트 (V)', nameLocation: 'middle', nameGap: 36, ...AXIS, min: -gmax * LOW, max: gmax, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, color: '#2f9e6b', formatter: (v: number) => v < 0 ? '' : +v.toPrecision(2) + '' } },
      ] : { type: 'value', name: '정규화 응답 (단위 없음)', nameLocation: 'middle', nameGap: 40, ...AXIS, min: -0.2, max: 1.2 },
      series,
    };
  }, [traces, pulseOnS, pulseOffS, xMaxS, ampV]);
  return <EChart option={option} height={height} testId={testId} />;
}

// ── 로그 τ 축 분포 (행마다 소자 점, 최대 공백 강조) ──
export interface StripPoint { row: number; tauS: number; deviceId: string; group: string; color: string; extra?: string }
export interface StripGap { row: number; loS: number; hiS: number; ratio: number; loId: string; hiId: string }

const jitter = (id: string) => { let h = 0; for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0; return ((h >>> 0) % 1000) / 1000 - 0.5; };

export function TauStrip({ rows, points, gaps, groups, height, testId, onPick }:
  { rows: string[]; points: StripPoint[]; gaps: StripGap[]; groups: { id: string; label: string; color: string }[]; height?: number; testId?: string; onPick?: (deviceId: string, row: number) => void }) {
  const option = useMemo<EOption>(() => {
    const xs = points.map(p => p.tauS * 1e3);
    const series: any[] = groups.map(g => ({
      name: g.label, type: 'scatter', symbolSize: 9, itemStyle: { color: g.color, borderColor: '#fff', borderWidth: 0.6 },
      data: points.filter(p => p.group === g.id).map(p => ({ value: [L10(p.tauS * 1e3), p.row + jitter(p.deviceId) * 0.5], deviceId: p.deviceId, row: p.row, extra: p.extra })),
    }));
    series.push({
      name: '최대 빈틈', type: 'scatter', data: [], itemStyle: { color: 'rgba(226,116,29,0.35)' },
      markArea: { silent: true, itemStyle: { color: 'rgba(226,116,29,0.16)', borderColor: '#e2741d', borderWidth: 1.2, borderType: 'dashed' },
        label: { show: true, position: 'insideTop', color: '#a24f0c', fontWeight: 'bold', fontSize: 11 },
        data: gaps.map(g => [{ xAxis: L10(g.loS * 1e3), yAxis: g.row - 0.46, name: `최대 빈틈 ${g.ratio.toFixed(2)}배` }, { xAxis: L10(g.hiS * 1e3), yAxis: g.row + 0.46 }]) },
    });
    return {
      textStyle: FONT, animation: false,
      grid: { left: rows.length > 1 ? 120 : 30, right: 20, top: 34, bottom: 46 },
      legend: { top: 0, left: 0, textStyle: { fontSize: 11 }, itemWidth: 10, itemHeight: 10 },
      tooltip: { trigger: 'item', formatter: (p: any) => p.seriesName === '최대 빈틈' ? '' :
        `${p.data.deviceId}<br/>${p.seriesName}<br/>τ = ${(10 ** p.data.value[0]).toPrecision(3)} ms${p.data.extra ? '<br/>' + p.data.extra : ''}` },
      xAxis: { name: 'τ 추정값 (ms, 로그 축)', nameLocation: 'middle', nameGap: 28, ...AXIS, ...logAxis(xs, 1.15) },
      yAxis: { type: 'value', min: -0.5, max: rows.length - 0.5, interval: 1, inverse: true, ...AXIS, splitLine: { show: false },
        axisLabel: { ...AXIS.axisLabel, show: rows.length > 1, formatter: (v: number) => rows[Math.round(v)] ?? '', width: 110, overflow: 'truncate' } },
      series,
    };
  }, [rows, points, gaps, groups]);
  const onClick = useMemo(() => onPick ? (p: any) => { if (p.data?.deviceId) onPick(p.data.deviceId, p.data.row); } : undefined, [onPick]);
  return <EChart option={option} height={height ?? Math.max(170, 90 + rows.length * 70)} testId={testId} onClick={onClick} />;
}

// ── 반복 측정 변동: 소자별 반복 τ(작은 점)와 대표값 중앙값(마름모) ──
// 로그 축: 값은 log10으로 바꿔 그리고, 눈금은 데이터 범위에 맞는 둥근 값(20, 22, 25 …)으로 직접 고른다.
// ECharts의 로그 축은 범위가 좁으면 양 끝에만 숫자가 붙어서 차이가 안 보인다.
const L10 = Math.log10;
export function niceLogTicks(lo: number, hi: number): number[] {
  const r = hi / lo, mant = r > 300 ? [1] : r > 20 ? [1, 2, 5] : r > 4 ? [1, 1.5, 2, 3, 5, 7] : [1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.8, 2, 2.2, 2.5, 2.8, 3, 3.5, 4, 4.5, 5, 6, 7, 8, 9];
  const out: number[] = [];
  for (let k = Math.floor(L10(lo)) - 1; k <= Math.ceil(L10(hi)); k++) for (const m of mant) { const v = +(m * 10 ** k).toPrecision(3); if (v >= lo && v <= hi) out.push(v); }
  if (out.length <= 7) return out;
  const pick: number[] = [], want = 6;               // 로그 간격이 고르게 6개 남긴다
  for (let i = 0; i < want; i++) { const t = L10(lo) + (L10(hi) - L10(lo)) * (i + 0.5) / want; pick.push(out.reduce((b, v) => Math.abs(L10(v) - t) < Math.abs(L10(b) - t) ? v : b)); }
  return [...new Set(pick)];
}
export function logAxis(values: number[], padMin = 1.08) {
  const x = values.filter(t => t > 0 && isFinite(t));
  const lo0 = x.length ? Math.min(...x) : 1, hi0 = x.length ? Math.max(...x) : 100, pad = Math.max(padMin, Math.pow(hi0 / lo0, 0.1));
  const lo = lo0 / pad, hi = hi0 * pad, ticks = niceLogTicks(lo, hi).map(L10);
  return { type: 'value' as const, min: L10(lo), max: L10(hi), axisTick: { customValues: ticks }, splitLine: { show: true, lineStyle: { color: '#eef1f1' } },
    axisLabel: { ...AXIS.axisLabel, customValues: ticks, formatter: (v: number) => String(+(10 ** v).toPrecision(3)) } };
}

export function RepeatChart({ devices, height = 240, testId }: { devices: { id: string; color: string; repeats: number[]; median: number | null }[]; height?: number; testId?: string }) {
  const option = useMemo<EOption>(() => ({
    textStyle: FONT, animation: false,
    grid: { left: 66, right: 16, top: 30, bottom: 70 },
    legend: { top: 0, right: 0, data: ['반복 측정값', '소자 τ (중앙값)'], textStyle: { fontSize: 11 } },
    tooltip: { trigger: 'item', formatter: (p: any) => { const v = p.data.value ?? p.data; return `${devices[v[0]]?.id}<br/>${p.seriesName}: ${(10 ** v[1]).toPrecision(3)} ms`; } },
    xAxis: { type: 'category', data: devices.map(d => d.id), name: '소자', nameLocation: 'middle', nameGap: 52, ...AXIS, axisLabel: { ...AXIS.axisLabel, interval: 0, fontSize: 10, rotate: devices.length > 12 ? 90 : 0 } },
    yAxis: { name: 'τ (ms, 로그 축)', nameLocation: 'middle', nameGap: 48, ...AXIS, ...logAxis(devices.flatMap(d => [...d.repeats, ...(d.median != null ? [d.median] : [])]).map(t => t * 1e3)) },
    series: [
      { name: '반복 측정값', type: 'scatter', symbolSize: 6, itemStyle: { color: '#949ea1' }, data: devices.flatMap((d, i) => d.repeats.map(t => [i, L10(t * 1e3)])) },
      { name: '소자 τ (중앙값)', type: 'scatter', symbol: 'diamond', symbolSize: 11, data: devices.flatMap((d, i) => d.median == null ? [] : [{ value: [i, L10(d.median * 1e3)], itemStyle: { color: d.color } }]) },
    ],
  }), [devices]);
  return <EChart option={option} height={height} testId={testId} />;
}

// ── 평균선 + 95% 신뢰구간 띠 (범주형 x축). 설계 탐색용 ──
export interface CiSeries { name: string; color: string; mean: (number | null)[]; ci: (number | null)[]; dashed?: boolean }
export function CiLine({ x, xName, yName, series, refLine, height = 240, testId, highlight }:
  { x: string[]; xName: string; yName: string; series: CiSeries[]; refLine?: { value: number; label: string }; height?: number; testId?: string; highlight?: number }) {
  const option = useMemo<EOption>(() => ({
    textStyle: FONT, animation: false,
    grid: { left: 54, right: 18, top: 34, bottom: 46 },
    legend: { top: 0, right: 0, textStyle: { fontSize: 11 }, data: series.map(s => s.name) },
    tooltip: { trigger: 'axis', formatter: (ps: any[]) => {
      const i = ps[0]?.dataIndex; return `${xName} ${x[i]}<br/>` + series.map(s => s.mean[i] == null ? '' : `${s.name}: ${s.mean[i]!.toFixed(3)}${s.ci[i] != null ? ` ± ${s.ci[i]!.toFixed(3)}` : ''}`).filter(Boolean).join('<br/>');
    } },
    xAxis: { type: 'category', data: x, name: xName, nameLocation: 'middle', nameGap: 28, boundaryGap: false, ...AXIS },
    yAxis: { type: 'value', name: yName, nameLocation: 'middle', nameGap: 40, scale: true, ...AXIS },
    series: series.flatMap((s, k) => [
      { name: s.name + '_lo', type: 'line', stack: 'ci' + k, symbol: 'none', lineStyle: { opacity: 0 }, silent: true, tooltip: { show: false },
        data: s.mean.map((m, i) => m == null || s.ci[i] == null ? m : m - s.ci[i]!) },
      { name: s.name + '_band', type: 'line', stack: 'ci' + k, symbol: 'none', lineStyle: { opacity: 0 }, silent: true, tooltip: { show: false },
        areaStyle: { color: s.color, opacity: 0.14 }, data: s.mean.map((m, i) => m == null || s.ci[i] == null ? 0 : 2 * s.ci[i]!) },
      { name: s.name, type: 'line', data: s.mean, symbolSize: 7, itemStyle: { color: s.color }, lineStyle: { color: s.color, width: 2, type: s.dashed ? 'dashed' : 'solid' },
        markLine: k === 0 && refLine ? { symbol: 'none', silent: true, lineStyle: { color: '#c8372d', type: 'dotted' }, label: { formatter: refLine.label, color: '#c8372d', fontSize: 10, position: 'insideEndTop' }, data: [{ yAxis: refLine.value }] } : undefined,
        markArea: k === 0 && highlight != null ? { silent: true, itemStyle: { color: 'rgba(22,90,62,0.07)' }, data: [[{ xAxis: x[highlight] }, { xAxis: x[highlight] }]] } : undefined },
    ]),
  }), [x, series, refLine, highlight]);
  return <EChart option={option} height={height} testId={testId} />;
}

// ── 측정 어레이별 MC 막대 + 같은 범위 이상 집단 MC 점 ──
export function McBars({ labels, mc, ci, ideal, height = 220, testId }: { labels: string[]; mc: number[]; ci: (number | null)[]; ideal: number[]; height?: number; testId?: string }) {
  const option = useMemo<EOption>(() => ({
    textStyle: FONT, animation: false, grid: { left: 50, right: 14, top: 30, bottom: 40 },
    legend: { top: 0, right: 0, textStyle: { fontSize: 11 }, data: ['MC (측정 τ)', '같은 범위 로그 등간격 MC'] },
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', data: labels, ...AXIS, axisLabel: { ...AXIS.axisLabel, interval: 0 } },
    yAxis: { type: 'value', name: 'MC', nameLocation: 'middle', nameGap: 36, ...AXIS },
    series: [
      { name: 'MC (측정 τ)', type: 'bar', barMaxWidth: 46, itemStyle: { color: '#2563c9' }, data: mc.map(v => +v.toFixed(3)),
        label: { show: true, position: 'top', fontSize: 10, formatter: (p: any) => ci[p.dataIndex] != null ? `±${ci[p.dataIndex]!.toFixed(2)}` : '' } },
      { name: '같은 범위 로그 등간격 MC', type: 'scatter', symbol: 'diamond', symbolSize: 12, itemStyle: { color: '#e2741d' }, data: ideal.map(v => +v.toFixed(3)) },
    ],
  }), [labels, mc, ci, ideal]);
  return <EChart option={option} height={height} testId={testId} />;
}
