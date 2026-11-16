import type { JobStatus, RunStatus } from '../domain/types';

export const fmtMs = (s: number | null | undefined, d = 3) => s == null || !isFinite(s) ? '—' : `${(s * 1e3).toPrecision(d)} ms`;
export const fmtX = (r: number | null | undefined) => r == null || !isFinite(r) ? '—' : `${r.toFixed(2)}배`;
export const fmtPct = (x: number | null | undefined, d = 1) => x == null || !isFinite(x) ? '—' : `${(x * 100).toFixed(d)}%`;
export const fmtTime = (t: number | null | undefined) => t ? new Date(t).toLocaleString('ko-KR', { hour12: false }) : '—';
export const fmtClock = (t: number) => new Date(t).toLocaleTimeString('ko-KR', { hour12: false });

export const JOB_LABEL: Record<JobStatus, string> = { pending: '대기', running: '측정 중', done: '완료', failed: '실패', aborted: '중단' };
export const RUN_LABEL: Record<RunStatus, string> = { ready: '준비', running: '측정 중', paused: '일시정지', completed: '완료', aborted: '중단', interrupted: '복구 대기' };
export const RUN_TONE: Record<RunStatus, string> = {
  ready: 'bg-ink-100 text-ink-700', running: 'bg-amber-100 text-amber-800', paused: 'bg-blue-100 text-blue-800',
  completed: 'bg-lab-100 text-lab-800', aborted: 'bg-red-100 text-red-800', interrupted: 'bg-orange-100 text-orange-800',
};
// 레시피 색 (색만으로 구분하지 않도록 범례·표에 ID를 함께 쓴다)
export const RECIPE_COLORS = ['#2563c9', '#2f8f5b', '#e2741d', '#7c4dbd', '#0f8b8d', '#c8372d', '#8a6d1d', '#d0469a'];
export const REPEAT_COLORS = ['#2563c9', '#e2741d', '#2f8f5b', '#7c4dbd', '#0f8b8d', '#c8372d'];
export const recipeColor = (ids: string[], id: string) => RECIPE_COLORS[Math.max(0, ids.indexOf(id)) % RECIPE_COLORS.length];
