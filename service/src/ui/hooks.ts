import { useEffect, useMemo, useState } from 'react';
import { useApp, loadTraceCached, traceCache } from '../store/app';
import type { ArraySummary, MeasurementJob, RawTrace, Run } from '../domain/types';
import { summarize } from '../core/analysis';
import { recipeColor } from './format';
import type { StripGap, StripPoint } from './charts/charts';

export function useExperiment() {
  const exps = useApp(s => s.experiments), id = useApp(s => s.currentExpId);
  return exps.find(e => e.id === id) ?? null;
}
export function useRunsOf(expId: string | null | undefined) {
  const runs = useApp(s => s.runs);
  return useMemo(() => runs.filter(r => r.experimentId === expId).sort((a, b) => a.index - b.index), [runs, expId]);
}
export function useJobs(runId: string | null | undefined): MeasurementJob[] {
  const j = useApp(s => (runId ? s.jobsByRun[runId] : undefined));
  return j ?? EMPTY;
}
const EMPTY: MeasurementJob[] = [];

export function useSummary(run: Run | null, jobs: MeasurementJob[], arrayId: string | null): ArraySummary | null {
  return useMemo(() => run && arrayId && run.snapshot.arrays.some(a => a.id === arrayId) ? summarize(run, jobs, arrayId) : null, [run, jobs, arrayId]);
}

// 선택 소자의 반복 파형 (캐시 → IndexedDB)
export function useTraces(jobIds: string[]): Record<string, RawTrace> {
  const ver = useApp(s => s.traceVersion);
  const [, force] = useState(0);
  const key = jobIds.join(',');
  useEffect(() => {
    let alive = true;
    Promise.all(jobIds.filter(id => !traceCache.has(id)).map(loadTraceCached)).then(() => alive && force(x => x + 1));
    return () => { alive = false; };
  }, [key]);
  return useMemo(() => Object.fromEntries(jobIds.map(id => [id, traceCache.get(id)]).filter(([, t]) => t)) as Record<string, RawTrace>, [key, ver]);
}

// 분포 그림 데이터: 한 행 = (run, 어레이) 하나. 서로 다른 어레이를 한 행에 합치지 않는다.
export function stripData(items: { run: Run; summary: ArraySummary; label: string }[]) {
  const recipeIds = [...new Set(items.flatMap(it => it.run.snapshot.recipes.map(r => r.id)))];
  const names = new Map(items.flatMap(it => it.run.snapshot.recipes.map(r => [r.id, `${r.id} ${r.name}`] as const)));
  const points: StripPoint[] = [], gaps: StripGap[] = [];
  items.forEach((it, row) => {
    for (const d of it.summary.devices) if (d.state === 'valid')
      points.push({ row, tauS: d.tauS!, deviceId: d.deviceId, group: d.recipeId, color: recipeColor(recipeIds, d.recipeId), extra: `유효 반복 ${d.nValid}/${d.nRepeats}` });
    const g = it.summary.gap;
    if (g.computable && g.lo && g.hi) gaps.push({ row, loS: g.lo.tauS, hiS: g.hi.tauS, ratio: g.ratio!, loId: g.lo.deviceId, hiId: g.hi.deviceId });
  });
  const used = new Set(points.map(p => p.group));
  const groups = recipeIds.filter(id => used.has(id)).map(id => ({ id, label: names.get(id) ?? id, color: recipeColor(recipeIds, id) }));
  return { rows: items.map(it => it.label), points, gaps, groups };
}
